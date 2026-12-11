using System;
using System.Drawing;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed class StudioWindow : Form
{
    private readonly Uri origin;
    private readonly WebView2 browser;
    private CoreWebView2Environment environment;

    internal StudioWindow(Uri origin, bool layout)
    {
        this.origin = origin;
        Text = layout ? "条带排版 · " + Program.Title : Program.Title;
        StartPosition = FormStartPosition.CenterScreen;
        Size = new Size(1390, 900);
        MinimumSize = new Size(620, 460);
        Icon = Program.AppIcon;
        AutoScaleDimensions = new SizeF(96, 96);
        AutoScaleMode = AutoScaleMode.Dpi;
        browser = new WebView2 { Dock = DockStyle.Fill };
        Controls.Add(browser);
    }

    internal static void CheckRuntime()
    {
        try
        {
            CoreWebView2Environment.GetAvailableBrowserVersionString();
        }
        catch (WebView2RuntimeNotFoundException error)
        {
            throw new WebViewRuntimeRequiredException(error);
        }
    }

    internal async Task Open(string runtime, string profile)
    {
        try
        {
            environment = await CoreWebView2Environment.CreateAsync(runtime, profile);
        }
        catch (WebView2RuntimeNotFoundException error)
        {
            throw new WebViewRuntimeRequiredException(error);
        }
        if (IsDisposed) return;
        await Initialize(environment);
        if (!IsDisposed) browser.CoreWebView2.Navigate(origin.AbsoluteUri);
    }

    private async Task Initialize(CoreWebView2Environment sharedEnvironment)
    {
        environment = sharedEnvironment;
        await browser.EnsureCoreWebView2Async(environment);
        if (IsDisposed) return;
        var core = browser.CoreWebView2;
        core.Settings.AreDevToolsEnabled = false;
        core.Settings.AreDefaultContextMenusEnabled = false;
        core.NavigationStarting += delegate(object sender, CoreWebView2NavigationStartingEventArgs args)
        {
            args.Cancel = !IsStudioUri(args.Uri);
        };
        core.NewWindowRequested += OpenLayout;
        core.WindowCloseRequested += delegate { BeginInvoke((Action)Close); };
        core.DownloadStarting += ChooseSaveLocation;
    }

    private bool IsStudioUri(string url)
    {
        Uri address;
        return Uri.TryCreate(url, UriKind.Absolute, out address)
            && address.Scheme == origin.Scheme && address.Host == origin.Host && address.Port == origin.Port;
    }

    private async void OpenLayout(object sender, CoreWebView2NewWindowRequestedEventArgs args)
    {
        args.Handled = true;
        if (!IsStudioUri(args.Uri) || new Uri(args.Uri).AbsolutePath != "/blot-layout") return;
        var child = new StudioWindow(origin, true);
        using (args.GetDeferral())
        {
            try
            {
                child.Show(this);
                await child.Initialize(environment);
                if (!child.IsDisposed && !IsDisposed) args.NewWindow = child.browser.CoreWebView2;
            }
            catch (Exception error)
            {
                child.Dispose();
                if (!IsDisposed) MessageBox.Show(this, error.Message, Program.Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }
    }

    private void ChooseSaveLocation(object sender, CoreWebView2DownloadStartingEventArgs args)
    {
        args.Handled = true;
        var deferral = args.GetDeferral();
        BeginInvoke((Action)delegate
        {
            using (deferral)
            using (var dialog = new SaveFileDialog { FileName = Path.GetFileName(args.ResultFilePath), OverwritePrompt = true })
            {
                if (dialog.ShowDialog(this) == DialogResult.OK) args.ResultFilePath = dialog.FileName;
                else args.Cancel = true;
            }
        });
    }
}
