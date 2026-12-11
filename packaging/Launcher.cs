using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: AssemblyTitle("WB Analysis Studio")]
[assembly: AssemblyProduct("WB Analysis Studio")]

internal static class Program
{
    internal const string Title = "WB Analysis Studio";
    internal static Icon AppIcon { get; private set; }

    [STAThread]
    private static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try
        {
            string executable = Assembly.GetExecutingAssembly().Location;
            AppIcon = Icon.ExtractAssociatedIcon(executable) ?? SystemIcons.Application;
            var payload = new Payload(executable);
            string key = "window-" + payload.Id.Substring(0, 24);
            using (var reopen = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\WBStudioOpen-" + key))
            using (var mutex = new Mutex(false, @"Local\WBStudioInstance-" + key))
            {
                bool acquired;
                try { acquired = mutex.WaitOne(0); }
                catch (AbandonedMutexException) { acquired = true; }
                if (!acquired)
                {
                    reopen.Set();
                    return;
                }
                try
                {
                    using (var studio = new TrayStudio(payload, reopen))
                        Application.Run(studio);
                }
                finally { mutex.ReleaseMutex(); }
            }
        }
        catch (Exception error)
        {
            MessageBox.Show(error.Message, Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }
}

internal sealed class WebViewRuntimeRequiredException : InvalidOperationException
{
    internal WebViewRuntimeRequiredException(Exception error)
        : base("此电脑缺少 Microsoft Edge WebView2 Runtime。", error) { }
}

internal sealed class TrayStudio : ApplicationContext
{
    private readonly NotifyIcon icon;
    private readonly ContextMenuStrip menu;
    private readonly ToolStripMenuItem open;
    private readonly ToolStripMenuItem quit;
    private readonly System.Windows.Forms.Timer timer;
    private readonly EventWaitHandle reopen;
    private readonly Task<string> startup;
    private Process server;
    private string url;
    private string windowProfile;
    private string runtimeFolder;
    private string webViewLibraries;
    private StudioWindow workspace;
    private bool opening;
    private bool disposed;

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool SetDllDirectory(string directory);

    internal TrayStudio(Payload payload, EventWaitHandle reopen)
    {
        this.reopen = reopen;
        menu = new ContextMenuStrip();
        open = new ToolStripMenuItem("正在启动工作台…") { Enabled = false };
        open.Click += delegate { OpenWorkspace(); };
        menu.Items.Add(open);
        quit = new ToolStripMenuItem("退出 Studio") { Enabled = false };
        quit.Click += delegate
        {
            var result = MessageBox.Show("退出 Studio？请先保存正在编辑的项目。",
                Program.Title, MessageBoxButtons.OKCancel, MessageBoxIcon.Question);
            if (result == DialogResult.OK && workspace != null)
                workspace.Close();
        };
        menu.Items.Add(quit);
        icon = new NotifyIcon { Icon = Program.AppIcon, Text = Program.Title, ContextMenuStrip = menu, Visible = true };
        icon.DoubleClick += delegate { OpenWorkspace(); };
        startup = Task.Run(() => StartServer(payload));
        timer = new System.Windows.Forms.Timer { Interval = 200 };
        timer.Tick += Update;
        timer.Start();
    }

    private string StartServer(Payload payload)
    {
        string cached = payload.Extract();
        windowProfile = Path.Combine(Path.GetDirectoryName(cached), "WindowProfile");
        runtimeFolder = Path.Combine(cached, "webview-runtime");
        if (!Directory.Exists(runtimeFolder)) runtimeFolder = null;
        webViewLibraries = Path.Combine(cached, "webview-sdk");
        if (!SetDllDirectory(webViewLibraries))
            throw new Win32Exception(Marshal.GetLastWin32Error());
        AppDomain.CurrentDomain.AssemblyResolve += ResolveWebViewAssembly;
        if (runtimeFolder == null) StudioWindow.CheckRuntime();
        string app = Path.Combine(cached, "studio", "app.py");
        var start = new ProcessStartInfo
        {
            FileName = Path.Combine(cached, "runtime", "python.exe"),
            Arguments = "-B \"" + app + "\" --port 0",
            WorkingDirectory = Path.GetDirectoryName(app),
            CreateNoWindow = true,
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        };
        start.EnvironmentVariables["MPLBACKEND"] = "Agg";
        var ready = new TaskCompletionSource<string>();
        var errors = new StringBuilder();
        server = new Process { StartInfo = start, EnableRaisingEvents = true };
        server.OutputDataReceived += delegate(object sender, DataReceivedEventArgs args)
        {
            if (args.Data != null && Regex.IsMatch(args.Data, @"^http://127\.0\.0\.1:[0-9]{1,5}/$"))
                ready.TrySetResult(args.Data);
        };
        server.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs args)
        {
            if (args.Data == null) return;
            lock (errors)
            {
                if (errors.Length < 3000)
                    errors.AppendLine(args.Data);
            }
        };
        server.Exited += delegate { ready.TrySetResult(null); };
        server.Start();
        server.BeginOutputReadLine();
        server.BeginErrorReadLine();
        if (!ready.Task.Wait(TimeSpan.FromSeconds(60)))
            throw new InvalidOperationException("Studio 启动超时。");
        if (ready.Task.Result == null)
        {
            server.WaitForExit();
            lock (errors)
                throw new InvalidOperationException("Studio 未能启动。\r\n" + errors);
        }
        return ready.Task.Result;
    }

    private void Update(object sender, EventArgs args)
    {
        if (url == null)
        {
            if (!startup.IsCompleted)
                return;
            if (startup.IsFaulted)
            {
                timer.Stop();
                ShowStartupError(startup.Exception.InnerException);
                ExitThread();
                return;
            }
            url = startup.Result;
            open.Text = "打开工作台";
            open.Enabled = true;
            reopen.WaitOne(0);
            OpenWorkspace();
        }
        else if (reopen.WaitOne(0))
            OpenWorkspace();
        if (server != null && server.HasExited)
            ExitThread();
    }

    private Assembly ResolveWebViewAssembly(object sender, ResolveEventArgs args)
    {
        string name = new AssemblyName(args.Name).Name;
        if (name != "Microsoft.Web.WebView2.Core" && name != "Microsoft.Web.WebView2.WinForms")
            return null;
        return Assembly.LoadFrom(Path.Combine(webViewLibraries, name + ".dll"));
    }

    private async void OpenWorkspace()
    {
        if (url == null || opening) return;
        if (workspace != null)
        {
            if (workspace.WindowState == FormWindowState.Minimized) workspace.WindowState = FormWindowState.Normal;
            workspace.Activate();
            return;
        }
        opening = true;
        try
        {
            workspace = new StudioWindow(new Uri(url), false);
            MainForm = workspace;
            workspace.Show();
            await workspace.Open(runtimeFolder, windowProfile);
            if (!disposed && !workspace.IsDisposed) quit.Enabled = true;
        }
        catch (Exception error)
        {
            if (disposed || (workspace != null && workspace.IsDisposed)) return;
            ShowStartupError(error);
            if (workspace != null) workspace.Close();
            ExitThread();
        }
        finally { opening = false; }
    }

    private static void ShowStartupError(Exception error)
    {
        if (error is WebViewRuntimeRequiredException)
        {
            const string url = "https://developer.microsoft.com/microsoft-edge/webview2/#download-section";
            var choice = MessageBox.Show(error.Message + "\r\n\r\n是否打开微软官方下载页？请选择 Evergreen Runtime。安装完成后重新打开 Studio，也可使用内置运行时的完整版。",
                Program.Title, MessageBoxButtons.YesNo, MessageBoxIcon.Information);
            if (choice == DialogResult.Yes)
            {
                try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
                catch (Win32Exception) { MessageBox.Show(url, Program.Title); }
            }
            return;
        }
        MessageBox.Show("Studio 未能启动。\r\n" + error.Message,
            Program.Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
    }

    protected override void Dispose(bool disposing)
    {
        if (!disposing || disposed) return;
        disposed = true;
        timer.Stop();
        timer.Dispose();
        icon.Visible = false;
        icon.ContextMenuStrip = null;
        icon.Dispose();
        menu.Dispose();
        AppDomain.CurrentDomain.AssemblyResolve -= ResolveWebViewAssembly;
        try { base.Dispose(disposing); }
        finally
        {
            if (server != null)
            {
                try
                {
                    if (!server.HasExited)
                    {
                        server.Kill();
                        server.WaitForExit(3000);
                    }
                }
                catch (InvalidOperationException) { }
                finally { server.Dispose(); }
            }
        }
    }
}

internal sealed class Payload
{
    private const int FooterSize = 48;
    private readonly string executable;
    private readonly long offset;
    private readonly long length;
    private readonly byte[] digest;
    internal string Id { get; private set; }

    internal Payload(string executable)
    {
        this.executable = executable;
        using (var file = File.OpenRead(executable))
        using (var footer = new BinaryReader(file))
        {
            long boundary = PayloadBoundary(footer);
            long footerPosition = FindFooter(footer, boundary);
            file.Position = footerPosition;
            offset = footer.ReadInt64();
            digest = footer.ReadBytes(32);
            if (offset <= 0 || offset >= footerPosition)
                throw new InvalidDataException("EXE 文件不完整。");
            length = footerPosition - offset;
        }
        Id = BitConverter.ToString(digest).Replace("-", "").ToLowerInvariant();
    }

    private static long PayloadBoundary(BinaryReader reader)
    {
        // Authenticode appends a certificate table beyond the application payload.
        Stream stream = reader.BaseStream;
        stream.Position = 0x3c;
        uint pe = reader.ReadUInt32();
        if (pe > stream.Length - 176) return stream.Length;
        stream.Position = pe;
        if (reader.ReadUInt32() != 0x00004550) return stream.Length;
        stream.Position = pe + 24;
        if (reader.ReadUInt16() != 0x20b) return stream.Length;
        stream.Position = pe + 24 + 112 + 4 * 8;
        uint certificateOffset = reader.ReadUInt32();
        uint certificateSize = reader.ReadUInt32();
        return certificateSize > 0 && certificateOffset > pe
            && (long)certificateOffset + certificateSize <= stream.Length ? certificateOffset : stream.Length;
    }

    private static long FindFooter(BinaryReader reader, long boundary)
    {
        Stream stream = reader.BaseStream;
        for (int padding = 0; padding < 8 && boundary - FooterSize - padding >= 0; padding++)
        {
            stream.Position = boundary - 8 - padding;
            if (Encoding.ASCII.GetString(reader.ReadBytes(8)) == "WBSTEXE1")
                return boundary - FooterSize - padding;
            stream.Position = boundary - padding - 1;
            if (reader.ReadByte() != 0) break;
        }
        throw new InvalidDataException("EXE 文件不完整。");
    }

    internal string Extract()
    {
        string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        string release = Id.Substring(0, 20);
        try { return ExtractInto(Path.Combine(local, Program.Title, "Standalone", release)); }
        catch (UnauthorizedAccessException)
        {
            return ExtractInto(Path.Combine(Path.GetTempPath(), "WB-Studio-Standalone", release));
        }
    }

    private string ExtractInto(string cache)
    {
        string marker = Path.Combine(cache, ".complete");
        if (File.Exists(marker) && File.ReadAllText(marker) == Id &&
            File.Exists(Path.Combine(cache, "runtime", "python.exe")) &&
            File.Exists(Path.Combine(cache, "webview-sdk", "WebView2Loader.dll")) &&
            File.Exists(Path.Combine(cache, "studio", "app.py")))
            return cache;
        string stage = Path.Combine(Path.GetDirectoryName(cache), ".stage-" + Guid.NewGuid().ToString("N").Substring(0, 12));
        Directory.CreateDirectory(stage);
        try
        {
            string prefix = Path.GetFullPath(stage) + Path.DirectorySeparatorChar;
            using (var content = new PayloadStream(File.OpenRead(executable), offset, length))
            {
                using (var hash = SHA256.Create())
                    if (BitConverter.ToString(hash.ComputeHash(content)) != BitConverter.ToString(digest))
                        throw new InvalidDataException("EXE 中的运行文件校验失败。");
                content.Position = 0;
                using (var archive = new ZipArchive(content, ZipArchiveMode.Read))
                    foreach (var entry in archive.Entries)
                    {
                        string path = Path.GetFullPath(Path.Combine(stage, entry.FullName));
                        if (!path.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) || entry.Name.Length == 0)
                            throw new InvalidDataException("EXE 中的运行文件路径无效。");
                        Directory.CreateDirectory(Path.GetDirectoryName(path));
                        using (var input = entry.Open())
                        using (var output = new FileStream(path, FileMode.CreateNew))
                            input.CopyTo(output);
                    }
            }
            string fixedRuntime = Path.Combine(stage, "webview-runtime");
            if (Directory.Exists(fixedRuntime)) GrantRuntimeReadAccess(fixedRuntime);
            File.WriteAllText(Path.Combine(stage, ".complete"), Id);
            if (Directory.Exists(cache))
                throw new IOException("Studio 的运行缓存不完整。可移开此缓存目录后重新启动：\r\n" + cache);
            Directory.Move(stage, cache);
            return cache;
        }
        finally
        {
            if (Directory.Exists(stage))
                Directory.Delete(stage, true);
        }
    }

    private static void GrantRuntimeReadAccess(string folder)
    {
        var permissions = Directory.GetAccessControl(folder);
        foreach (string sid in new[] { "S-1-15-2-1", "S-1-15-2-2" })
            permissions.AddAccessRule(new FileSystemAccessRule(new SecurityIdentifier(sid), FileSystemRights.ReadAndExecute,
                InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None,
                AccessControlType.Allow));
        Directory.SetAccessControl(folder, permissions);
    }
}

internal sealed class PayloadStream : Stream
{
    private readonly FileStream file;
    private readonly long start;
    private readonly long size;

    internal PayloadStream(FileStream file, long start, long size)
    {
        this.file = file;
        this.start = start;
        this.size = size;
        Position = 0;
    }

    public override bool CanRead { get { return true; } }
    public override bool CanSeek { get { return true; } }
    public override bool CanWrite { get { return false; } }
    public override long Length { get { return size; } }
    public override long Position
    {
        get { return file.Position - start; }
        set
        {
            if (value < 0 || value > size)
                throw new IOException("Invalid payload position.");
            file.Position = start + value;
        }
    }
    public override int Read(byte[] buffer, int offset, int count)
    {
        return file.Read(buffer, offset, (int)Math.Min(count, size - Position));
    }
    public override long Seek(long offset, SeekOrigin origin)
    {
        switch (origin)
        {
            case SeekOrigin.Begin: Position = offset; break;
            case SeekOrigin.Current: Position += offset; break;
            case SeekOrigin.End: Position = size + offset; break;
            default: throw new ArgumentOutOfRangeException("origin");
        }
        return Position;
    }
    public override void Flush() { }
    public override void SetLength(long value) { throw new NotSupportedException(); }
    public override void Write(byte[] buffer, int offset, int count) { throw new NotSupportedException(); }
    protected override void Dispose(bool disposing)
    {
        if (disposing) file.Dispose();
        base.Dispose(disposing);
    }
}
