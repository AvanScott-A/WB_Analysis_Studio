"""Open a locally generated expression data table in GraphPad Prism on Windows."""

from datetime import datetime, timezone
import ctypes
from ctypes import wintypes
import json
from pathlib import Path
import os
import re
import subprocess
import sys
from time import monotonic, sleep
from uuid import uuid4
from xml.etree.ElementTree import Element, ParseError, SubElement, fromstring, indent, parse, register_namespace, tostring


PRISM_NAME = re.compile(r"prism(?:\d+)?(?:_CN|_EN)?\.exe", re.I)
PRISM_NS = "http://graphpad.com/prism/Prism.htm"
PRISM_XML = f"{{{PRISM_NS}}}"
DATATYPES_NS = "urn:schemas-microsoft-com:datatypes"
NATIVE_SEEDS = Path(__file__).resolve().parent / "models" / "prism-10-empty-tables.xml"
register_namespace("", PRISM_NS)
register_namespace("dt", DATATYPES_NS)

class PrismInstallationError(ValueError):
    pass


def current_desktop():
    user = ctypes.WinDLL("user32", use_last_error=True)
    user.GetThreadDesktop.restype = wintypes.HANDLE
    user.GetUserObjectInformationW.argtypes = (
        wintypes.HANDLE, ctypes.c_int, wintypes.LPVOID, wintypes.DWORD, ctypes.POINTER(wintypes.DWORD),
    )
    desktop = user.GetThreadDesktop(ctypes.WinDLL("kernel32").GetCurrentThreadId())
    name = ctypes.create_unicode_buffer(256)
    needed = wintypes.DWORD()
    if not user.GetUserObjectInformationW(desktop, 2, name, ctypes.sizeof(name), ctypes.byref(needed)):
        raise ctypes.WinError(ctypes.get_last_error())
    return name.value


def start_on_default_desktop(arguments, directory):
    class StartupInfo(ctypes.Structure):
        _fields_ = [
            ("cb", wintypes.DWORD), ("lpReserved", wintypes.LPWSTR), ("lpDesktop", wintypes.LPWSTR),
            ("lpTitle", wintypes.LPWSTR), ("dwX", wintypes.DWORD), ("dwY", wintypes.DWORD),
            ("dwXSize", wintypes.DWORD), ("dwYSize", wintypes.DWORD), ("dwXCountChars", wintypes.DWORD),
            ("dwYCountChars", wintypes.DWORD), ("dwFillAttribute", wintypes.DWORD), ("dwFlags", wintypes.DWORD),
            ("wShowWindow", wintypes.WORD), ("cbReserved2", wintypes.WORD), ("lpReserved2", wintypes.LPVOID),
            ("hStdInput", wintypes.HANDLE), ("hStdOutput", wintypes.HANDLE), ("hStdError", wintypes.HANDLE),
        ]

    class ProcessInfo(ctypes.Structure):
        _fields_ = [("hProcess", wintypes.HANDLE), ("hThread", wintypes.HANDLE),
                    ("dwProcessId", wintypes.DWORD), ("dwThreadId", wintypes.DWORD)]

    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.CreateProcessW.argtypes = (
        wintypes.LPCWSTR, wintypes.LPWSTR, wintypes.LPVOID, wintypes.LPVOID, wintypes.BOOL,
        wintypes.DWORD, wintypes.LPVOID, wintypes.LPCWSTR, ctypes.POINTER(StartupInfo), ctypes.POINTER(ProcessInfo),
    )
    kernel.CloseHandle.argtypes = (wintypes.HANDLE,)
    command = ctypes.create_unicode_buffer(subprocess.list2cmdline(arguments))
    startup = StartupInfo(cb=ctypes.sizeof(StartupInfo), lpDesktop=r"WinSta0\Default")
    process = ProcessInfo()
    if not kernel.CreateProcessW(arguments[0], command, None, None, False, subprocess.CREATE_NO_WINDOW,
                                 None, str(directory), ctypes.byref(startup), ctypes.byref(process)):
        raise ctypes.WinError(ctypes.get_last_error())
    kernel.CloseHandle(process.hThread)
    kernel.CloseHandle(process.hProcess)


def desktop_job(directory, action, **payload):
    if current_desktop().casefold() == "default":
        return run_desktop_job(directory, action, payload)
    request = directory / "desktop-request.json"
    response = directory / "desktop-response.json"
    request.write_text(json.dumps(dict(action=action, **payload)), encoding="utf-8")
    start_on_default_desktop([sys.executable, "-B", str(Path(__file__).resolve()), "--desktop-job", str(request)], directory)
    deadline = monotonic() + {"browse": 125, "blot-powerpoint": 60}.get(action, 28)
    while monotonic() < deadline:
        try:
            result = json.loads(response.read_text(encoding="utf-8"))
        except FileNotFoundError:
            sleep(.12)
            continue
        if "error" in result:
            raise ValueError(result["error"])
        return result["result"]
    if action == "blot-powerpoint":
        raise ValueError("Windows 桌面未确认 PowerPoint 导出完成，请检查 PowerPoint 是否有待处理的弹窗。")
    raise ValueError("Windows 桌面未确认操作完成，请检查 Prism 是否有待处理的弹窗。")


def run_desktop_job(directory, action, payload):
    if action == "blot-powerpoint":
        from blot_powerpoint import run_powerpoint
        return run_powerpoint(directory, payload["copy"])
    if action == "browse":
        return choose_directory(payload["initial"])
    if action in ("prism", "prism-direct"):
        program = Path(payload["program"])
        document = directory / payload["document"]
        if action == "prism-direct":
            subprocess.Popen([str(program), str(document)], executable=str(program), cwd=program.parent)
            return show_prism_window(document.name)
        script = directory / "open.pzc"
        # Prism expects the @ prefix outside the quoted path on Windows.
        command = subprocess.list2cmdline([str(program)]) + f' @"{script}"'
        subprocess.Popen(command, executable=str(program), cwd=program.parent)
        deadline = monotonic() + 12
        while monotonic() < deadline:
            try:
                saved = document.read_bytes()
            except (FileNotFoundError, PermissionError):
                saved = b""
            if saved.rstrip().endswith(b"</GraphPadPrismFile>"):
                break
            sleep(.15)
        else:
            raise ValueError("Prism 没有生成可打开的项目。请检查 Prism 弹窗或尝试普通数据表。")
        # A cold Prism process invoked as @script exits after the script finishes.
        # Launch the saved native project normally so its window stays open.
        subprocess.Popen([str(program), str(document)], executable=str(program), cwd=program.parent)
        return show_prism_window(document.name)
    raise ValueError("不支持这项桌面操作。")


def run_worker(request):
    response = request.with_name("desktop-response.json")
    try:
        if current_desktop().casefold() != "default":
            raise ValueError("无法连接到当前 Windows 桌面。")
        job = json.loads(request.read_text(encoding="utf-8"))
        result = {"result": run_desktop_job(request.parent, job.pop("action"), job)}
    except (OSError, ValueError) as error:
        result = {"error": str(error)}
    pending = response.with_suffix(".tmp")
    pending.write_text(json.dumps(result), encoding="utf-8")
    pending.replace(response)


def preference_path():
    return Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "WB Analysis Studio" / "prism.txt"


def saved_installation():
    try:
        return preference_path().read_text(encoding="utf-8").strip()
    except (OSError, UnicodeError):
        return ""


def suggested_installation():
    if os.name != "nt":
        return ""
    import winreg

    registry_path = r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"
    for hive in (winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER):
        for view in (winreg.KEY_WOW64_64KEY, winreg.KEY_WOW64_32KEY):
            try:
                with winreg.OpenKey(hive, registry_path, 0, winreg.KEY_READ | view) as key:
                    for index in range(winreg.QueryInfoKey(key)[0]):
                        try:
                            with winreg.OpenKey(key, winreg.EnumKey(key, index)) as entry:
                                name = winreg.QueryValueEx(entry, "DisplayName")[0]
                                if str(name).lower().startswith("graphpad prism"):
                                    location = winreg.QueryValueEx(entry, "InstallLocation")[0]
                                    if location and Path(location).is_dir():
                                        return str(location)
                        except OSError:
                            continue
            except OSError:
                continue
    return ""


def windows_powershell(script, *, timeout, env=None):
    powershell = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
    return subprocess.run(
        [str(powershell), "-NoProfile", "-NonInteractive", "-STA", "-Command",
         "[Console]::OutputEncoding=[Text.Encoding]::UTF8; " + script],
        env=env, capture_output=True, encoding="utf-8", errors="replace", timeout=timeout,
        creationflags=subprocess.CREATE_NO_WINDOW, check=True,
    ).stdout.strip()


def choose_directory(initial):
    if os.name != "nt":
        raise PrismInstallationError("连接本机 Prism 需要在 Windows 上运行 Studio。")
    script = """
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object Windows.Forms.Form
$owner.TopMost = $true
$owner.StartPosition = 'CenterScreen'
$owner.Opacity = 0
$owner.ShowInTaskbar = $false
$owner.Show()
$picker = New-Object Windows.Forms.FolderBrowserDialog
$picker.ShowNewFolderButton = $false
$picker.SelectedPath = $env:WB_PRISM_DIRECTORY
$picker.Description = 'Select the GraphPad Prism installation folder'
try {
    if ($picker.ShowDialog($owner) -eq 'OK') { [Console]::WriteLine($picker.SelectedPath) }
} finally { $picker.Dispose(); $owner.Dispose() }
"""
    try:
        return windows_powershell(script, timeout=120, env={**os.environ, "WB_PRISM_DIRECTORY": initial})
    except subprocess.SubprocessError:
        raise ValueError("无法打开 Windows 文件夹选择器，请直接填写 Prism 安装目录。") from None


def prism_executable(directory):
    if os.name != "nt":
        raise PrismInstallationError("连接本机 Prism 需要在 Windows 上运行 Studio。")
    folder = Path(directory.strip().strip('"'))
    if not folder.is_absolute() or not re.fullmatch(r"[A-Za-z]:", folder.drive):
        raise PrismInstallationError("请选择本机磁盘上的 Prism 安装目录。")
    if not folder.is_dir():
        raise PrismInstallationError("找不到这个目录，请重新选择 Prism 安装目录。")
    folder = folder.resolve(strict=True)
    candidates = sorted(folder.iterdir(), key=lambda path: ("_EN" in path.stem.upper(), path.name.lower()))
    for item in candidates:
        if not PRISM_NAME.fullmatch(item.name) or not item.is_file() or item.resolve().parent != folder:
            continue
        try:
            metadata = windows_powershell(
                "$vi=[Diagnostics.FileVersionInfo]::GetVersionInfo($env:WB_PRISM_EXE); "
                "[Console]::WriteLine($vi.ProductName); [Console]::WriteLine($vi.CompanyName); "
                "[Console]::WriteLine($vi.FileMajorPart)",
                timeout=5, env={**os.environ, "WB_PRISM_EXE": str(item)},
            ).splitlines()
        except subprocess.SubprocessError:
            continue
        if (len(metadata) == 3 and re.match(r"^(?:GraphPad\s+)?Prism\b", metadata[0], re.I)
                and metadata[1].casefold().startswith("graphpad software")):
            return item, metadata[2]
    raise PrismInstallationError("此目录中没有找到 GraphPad Prism 主程序。请选择包含 Prism.exe 或 Prism10_CN.exe 的目录。")


def native_table_seed(version, grouped):
    # These payloads come from empty projects saved by Prism 10. No samples or analyses are packaged.
    if version != "10":
        return None
    try:
        seeds = parse(NATIVE_SEEDS).getroot()
    except (OSError, ParseError):
        return None
    if seeds.get("PrismMajorVersion") != version:
        return None
    return seeds.findtext("Table[@type='grouped']" if grouped else "Table[@type='column']")


def prism_project(stats, grouped, index, path, template=None, native_seed=None):
    if grouped:
        panels = [panel for panel in stats.get("panels", []) if panel["samples"]]
    else:
        panels = [stats.get("panels", [stats])[index]]
    if not panels or not panels[0]["samples"]:
        raise ValueError("当前没有可以发送到 Prism 的数据。")
    present = [group["group"] for panel in panels for group in panel["groups"]]
    groups = [group for group in dict.fromkeys([*stats.get("group_order", []), *present]) if group in present]
    rows = [
        {group: [sample["value"] for sample in panel["samples"] if sample["group"] == group]
         for group in groups}
        for panel in panels
    ]
    repeats = max(len(values) for row in rows for values in row.values()) if grouped else 1
    root = Element("GraphPadPrismFile", xmlns=PRISM_NS, PrismXMLVersion="5.00")
    created = SubElement(root, "Created")
    SubElement(created, "OriginalVersion", CreatedByProgram="WB Analysis Studio", CreatedByVersion="1.0",
               Login="", DateTime=datetime.now(timezone.utc).isoformat(timespec="seconds"))
    SubElement(root, "InfoSequence")
    sequence = SubElement(root, "TableSequence", Selected="1")
    SubElement(sequence, "Ref", ID="Table0", Selected="1")
    tag = "HugeTable" if len(groups) > 104 or repeats > 52 else "Table"
    table = SubElement(root, tag, ID="Table0", XFormat="none",
                       TableType="TwoWay" if grouped else "OneWay", EVFormat="AsteriskAfterNumber")
    if grouped:
        table.attrib.update(YFormat="replicates", Replicates=str(repeats))
    SubElement(table, "Title").text = "WB Expression" if grouped else panels[0]["target"]
    if grouped:
        labels = SubElement(SubElement(table, "RowTitlesColumn", Width="135"), "Subcolumn")
        for panel in panels:
            SubElement(labels, "d").text = panel["target"]
    for group in groups:
        column = SubElement(table, "YColumn", Width=str(100 * repeats), Decimals="8", Subcolumns=str(repeats))
        SubElement(column, "Title").text = group
        if grouped:
            for replicate in range(repeats):
                cells = SubElement(column, "Subcolumn")
                for row in rows:
                    values = row[group]
                    cell = SubElement(cells, "d")
                    if replicate < len(values):
                        cell.text = str(values[replicate])
        else:
            cells = SubElement(column, "Subcolumn")
            for value in rows[0][group]:
                SubElement(cells, "d").text = str(value)
    if template is not None:
        root = fill_template(template, table, grouped)
    else:
        if native_seed:
            SubElement(root, "Template", {f"{{{DATATYPES_NS}}}dt": "bin.base64"}).text = native_seed
        indent(root)
    path.write_bytes(b'<?xml version="1.0" encoding="UTF-8"?>\r\n' + tostring(root, encoding="utf-8") + b"\r\n")


def fill_template(template, table, grouped):
    if len(template) > 32_000_000:
        raise ValueError("Prism 模板超过 32 MB。")
    try:
        decoded = template.decode("utf-8-sig")
        if re.search(r"<!\s*(?:DOCTYPE|ENTITY)\b", decoded, re.I):
            raise ValueError("请选择直接从 Prism 另存为 .pzfx 的项目。")
        root = fromstring(decoded)
    except (ParseError, UnicodeError) as error:
        raise ValueError("Prism 模板无法读取。请在 Prism 中另存为 .pzfx。") from error
    tables = [node for node in root if node.tag in (PRISM_XML + "Table", PRISM_XML + "HugeTable")]
    if root.tag != PRISM_XML + "GraphPadPrismFile" or len(tables) != 1 or root.find(PRISM_XML + "Template") is None:
        raise ValueError("模板必须是包含一张数据表及其关联图表的 Prism .pzfx 项目。")
    target = tables[0]
    columns = target.findall(PRISM_XML + "YColumn")
    values = table.findall("YColumn")
    expected = "TwoWay" if grouped else "OneWay"
    if (target.get("TableType") != expected or target.get("ExtTableType") or target.get("XFormat") != "none"
            or (grouped and target.get("YFormat") != "replicates")):
        raise ValueError("模板的数据表类型不匹配。单蛋白使用 Column，多蛋白使用重复值 Grouped。")
    if (len(columns) != len(values) or any(
        column.get("Subcolumns") != data.get("Subcolumns") for column, data in zip(columns, values)
    )):
        raise ValueError("模板的组数或每组重复子列数与当前数据不一致。")
    for column, data in zip(columns, values):
        # Keep column IDs, widths and styles that Prism's analyses and graphs refer to.
        for node in list(column):
            if node.tag == PRISM_XML + "Subcolumn":
                column.remove(node)
        title = column.find(PRISM_XML + "Title")
        if title is None:
            title = Element(PRISM_XML + "Title")
            column.insert(0, title)
        title.clear()
        title.text = data.findtext("Title")
        column.extend(data.findall("Subcolumn"))
    old_labels = target.find(PRISM_XML + "RowTitlesColumn")
    if old_labels is not None:
        target.remove(old_labels)
    if grouped:
        target.insert(list(target).index(columns[0]), table.find("RowTitlesColumn"))
    return root


def show_prism_window(document, timeout=12):
    user = ctypes.WinDLL("user32")
    enum_callback = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    user.GetWindowTextW.argtypes = (wintypes.HWND, wintypes.LPWSTR, ctypes.c_int)
    user.ShowWindowAsync.argtypes = (wintypes.HWND, ctypes.c_int)
    user.IsIconic.argtypes = user.SetForegroundWindow.argtypes = user.BringWindowToTop.argtypes = (wintypes.HWND,)
    user.GetForegroundWindow.restype = wintypes.HWND
    user.IsWindow.argtypes = user.IsWindowVisible.argtypes = user.IsWindowEnabled.argtypes = (wintypes.HWND,)
    user.GetWindowThreadProcessId.argtypes = (wintypes.HWND, ctypes.POINTER(wintypes.DWORD))
    user.GetWindowThreadProcessId.restype = wintypes.DWORD
    user.AttachThreadInput.argtypes = (wintypes.DWORD, wintypes.DWORD, wintypes.BOOL)
    user.PeekMessageW.argtypes = (ctypes.POINTER(wintypes.MSG), wintypes.HWND, wintypes.UINT, wintypes.UINT, wintypes.UINT)
    user.FlashWindow.argtypes = (wintypes.HWND, wintypes.BOOL)
    user.SetWindowPos.argtypes = (wintypes.HWND, wintypes.HWND, ctypes.c_int, ctypes.c_int,
                                  ctypes.c_int, ctypes.c_int, wintypes.UINT)
    found = None

    @enum_callback
    def find_window(hwnd, _):
        nonlocal found
        title = ctypes.create_unicode_buffer(512)
        user.GetWindowTextW(hwnd, title, len(title))
        if document in title.value and "GraphPad Prism" in title.value:
            found = hwnd
            return False
        return True

    deadline = monotonic() + timeout
    while monotonic() < deadline:
        found = None
        user.EnumWindows(find_window, 0)
        if found:
            user.ShowWindowAsync(found, 9 if user.IsIconic(found) else 5)
            sleep(.65)
            if user.IsWindow(found) and user.IsWindowVisible(found) and user.IsWindowEnabled(found):
                break
        else:
            sleep(.15)
    else:
        raise ValueError("项目已生成，但 Prism 窗口未保持打开。请查看 Prism 的启动提示。")
    if user.IsIconic(found):
        user.ShowWindowAsync(found, 9)
    user.BringWindowToTop(found)
    user.SetForegroundWindow(found)
    foreground = user.GetForegroundWindow()
    if foreground and foreground != found:
        user.PeekMessageW(ctypes.byref(wintypes.MSG()), None, 0, 0, 0)
        current_thread = ctypes.WinDLL("kernel32").GetCurrentThreadId()
        foreground_thread = user.GetWindowThreadProcessId(foreground, None)
        if current_thread != foreground_thread and user.AttachThreadInput(current_thread, foreground_thread, True):
            try:
                user.BringWindowToTop(found)
                user.SetForegroundWindow(found)
            finally:
                user.AttachThreadInput(current_thread, foreground_thread, False)
    if user.GetForegroundWindow() == found:
        return "foreground"
    # Windows may forbid taking focus from the browser. Raise the window without keeping it pinned.
    flags = 0x0013
    user.SetWindowPos(found, wintypes.HWND(-1), 0, 0, 0, 0, flags)
    user.SetWindowPos(found, wintypes.HWND(-2), 0, 0, 0, 0, flags)
    user.FlashWindow(found, True)
    return "taskbar"


def open_prism(directory, stats, grouped, index, work_directory, remember=False, template=None):
    program, version = prism_executable(directory)
    project_dir = work_directory / uuid4().hex
    project_dir.mkdir()
    project = project_dir / f"WB Expression {project_dir.name[:8]}.pzfx"
    seed = native_table_seed(version, grouped) if template is None else None
    if seed:
        prism_project(stats, grouped, index, project, native_seed=seed)
        window = desktop_job(project_dir, "prism-direct", program=str(program), document=project.name)
    else:
        source = project_dir / "Studio Data.pzfx"
        prism_project(stats, grouped, index, source, template)
        script = project_dir / "open.pzc"
        sheet = "G" if template is not None else "D"
        script.write_bytes(f'Open "{source.name}"\r\nGoTo {sheet} 1\r\nSave "{project.name}"\r\n'.encode("ascii"))
        window = desktop_job(project_dir, "prism", program=str(program), document=project.name)
    if remember:
        pref = preference_path()
        pref.parent.mkdir(parents=True, exist_ok=True)
        pending = pref.with_name(uuid4().hex + ".tmp")
        pending.write_text(str(program.parent), encoding="utf-8")
        pending.replace(pref)
    return window


if __name__ == "__main__" and len(sys.argv) == 3 and sys.argv[1] == "--desktop-job":
    run_worker(Path(sys.argv[2]))
