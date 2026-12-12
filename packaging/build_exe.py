"""Build the Windows x64 self-contained launcher from the existing portable runtime."""

import argparse
from hashlib import sha256
import os
from pathlib import Path
import shutil
import struct
import subprocess
from tempfile import TemporaryDirectory
from uuid import uuid4
from zipfile import ZIP_DEFLATED, ZipFile

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
APP_FILES = (
    "app.py", "band_profile.py", "blot_powerpoint.py", "blot_powerpoint.ps1",
    "exports.py", "expression_tests.py", "gelgenie.py",
    "imaging.py", "mask_adjustment.py", "prism_bridge.py", "quant.py", "README_CN.md",
    "LICENSE", "NOTICE", "vendor/GelGenie/LICENSE",
)


def files(directory):
    return (
        path for path in directory.rglob("*")
        if path.is_file() and "__pycache__" not in path.parts
    )


WEBVIEW_FILES = {
    "Microsoft.Web.WebView2.Core.dll": "lib/net462/Microsoft.Web.WebView2.Core.dll",
    "Microsoft.Web.WebView2.WinForms.dll": "lib/net462/Microsoft.Web.WebView2.WinForms.dll",
    "WebView2Loader.dll": "runtimes/win-x64/native/WebView2Loader.dll",
    "LICENSE.txt": "LICENSE.txt",
}

def draw_icon(path):
    image = Image.new("RGBA", (256, 256))
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((5, 5, 251, 251), radius=47, fill="#146b68")
    draw.rounded_rectangle((33, 47, 223, 209), radius=18, fill="#f4faf8")
    for top, widths in [(69, (30, 34, 26)), (115, (24, 31, 38)), (164, (35, 29, 32))]:
        draw.rounded_rectangle((48, top-3, 208, top+23), radius=8, fill="#dce9e6")
        for center, width in zip((77, 128, 179), widths):
            draw.rounded_rectangle((center-width//2, top+2, center+width//2, top+17),
                                   radius=7, fill="#172e2e")
    image.save(path, sizes=[(16,16), (24,24), (32,32), (48,48), (64,64), (128,128), (256,256)])


def build(runtime, webview_sdk, webview_runtime, output):
    if not (runtime / "python.exe").is_file() or not (runtime / "python313._pth").is_file():
        raise SystemExit("Pass the embedded Python 3.13 runtime directory from the portable Studio.")
    if output.exists():
        raise SystemExit(f"Output already exists: {output}")
    if webview_runtime is not None and not (webview_runtime / "msedgewebview2.exe").is_file():
        raise SystemExit("Pass the extracted Windows x64 WebView2 Fixed Version Runtime directory.")
    compiler = Path(os.environ["SystemRoot"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    with TemporaryDirectory(prefix="wb-exe-build-") as directory:
        directory = Path(directory)
        launcher = directory / "launcher.exe"
        icon = directory / "studio.ico"
        draw_icon(icon)
        payload = directory / "payload.zip"
        sdk = directory / "sdk"
        sdk.mkdir()
        with ZipFile(webview_sdk) as package:
            for name, member in WEBVIEW_FILES.items():
                (sdk / name).write_bytes(package.read(member))
        subprocess.run([
            str(compiler), "/nologo", "/target:winexe", "/platform:x64", "/optimize+", "/codepage:65001",
            "/reference:System.IO.Compression.dll", "/reference:System.Windows.Forms.dll",
            "/reference:System.Drawing.dll",
            f"/win32icon:{icon}", f"/win32manifest:{ROOT / 'packaging/Launcher.manifest'}",
            f"/reference:{sdk / 'Microsoft.Web.WebView2.Core.dll'}",
            f"/reference:{sdk / 'Microsoft.Web.WebView2.WinForms.dll'}",
            f"/out:{launcher}", str(ROOT / "packaging/Launcher.cs"), str(ROOT / "packaging/StudioWindow.cs"),
        ], check=True)
        with ZipFile(payload, "w", compression=ZIP_DEFLATED, compresslevel=5) as archive:
            for path in files(runtime):
                archive.write(path, "runtime/" + path.relative_to(runtime).as_posix())
            for path in files(sdk):
                archive.write(path, "webview-sdk/" + path.name)
            if webview_runtime is not None:
                for path in files(webview_runtime):
                    archive.write(path, "webview-runtime/" + path.relative_to(webview_runtime).as_posix())
            for name in APP_FILES:
                archive.write(ROOT / name, "studio/" + name)
            for name in ("models", "static"):
                for path in files(ROOT / name):
                    archive.write(path, "studio/" + path.relative_to(ROOT).as_posix())
        with ZipFile(payload) as archive:
            broken = archive.testzip()
            if broken:
                raise ValueError(f"ZIP integrity check failed: {broken}")
        print(f"Verified embedded archive: {payload.stat().st_size:,} bytes", flush=True)
        pending = output.with_name(output.name + ".building-" + uuid4().hex[:8])
        try:
            with pending.open("xb") as dest, launcher.open("rb") as stub, payload.open("rb") as source:
                shutil.copyfileobj(stub, dest)
                offset = dest.tell()
                digest = sha256()
                while chunk := source.read(1024 * 1024):
                    digest.update(chunk)
                    dest.write(chunk)
                dest.write(struct.pack("<Q32s8s", offset, digest.digest(), b"WBSTEXE1"))
            pending.rename(output)
        finally:
            pending.unlink(missing_ok=True)
    print(f"Created: {output} ({output.stat().st_size:,} bytes)")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runtime", type=Path, required=True)
    parser.add_argument("--webview-sdk", type=Path, required=True)
    parser.add_argument("--webview-runtime", type=Path,
                        help="Extracted fixed runtime. Omit to use the installed WebView2 Runtime.")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    fixed_runtime = args.webview_runtime.resolve() if args.webview_runtime else None
    build(args.runtime.resolve(), args.webview_sdk.resolve(), fixed_runtime, args.output.resolve())
