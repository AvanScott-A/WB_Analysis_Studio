"""Build editable PowerPoint objects on the local Windows desktop."""

import json
import os
from pathlib import Path
from subprocess import SubprocessError
from tempfile import TemporaryDirectory
from threading import Lock

from PIL import Image

from prism_bridge import desktop_job, windows_powershell


SCRIPT = Path(__file__).with_name("blot_powerpoint.ps1")
POWERPOINT_LOCK = Lock()

def run_powerpoint(directory, copy):
    env = {**os.environ, "WB_PPTX_DIRECTORY": str(directory), "WB_PPTX_COPY": "1" if copy else "0"}
    try:
        windows_powershell(SCRIPT.read_text(encoding="utf-8"), timeout=55, env=env)
    except SubprocessError as error:
        detail = getattr(error, "stderr", "") or ""
        if "WB_CLIPBOARD" in detail:
            message = "PowerPoint 未能写入剪贴板。可下载 PPTX 后在 PowerPoint 中复制对象。"
        elif any(code in detail.lower() for code in ("80070005", "80070520", "80040154")):
            message = "Studio 无法连接当前 Windows 登录会话中的桌面版 PowerPoint。请通过 Studio 启动脚本打开网页版。"
        else:
            message = "PowerPoint 在生成对象时失败。请检查 PowerPoint 是否有待处理的弹窗。"
        raise ValueError(message) from error
    return True


def export_powerpoint(layout_json, files, copy):
    if os.name != "nt":
        raise ValueError("此功能需要 Windows 桌面版 PowerPoint。")
    layout = json.loads(layout_json)
    objects = layout["objects"]
    if not isinstance(objects, list) or not 1 <= len(objects) <= 2500:
        raise ValueError("排版对象数量超出 PowerPoint 导出范围。")
    if not all(type(layout[key]) in (int, float) and 0 < layout[key] <= 50000 for key in ("width", "height")):
        raise ValueError("排版尺寸无效。")
    with TemporaryDirectory(prefix="wb-pptx-") as directory:
        folder = Path(directory)
        for obj in objects:
            if obj["kind"] not in {"image", "line", "text", "border", "marker"}:
                raise ValueError("排版对象类型无效。")
            if obj["kind"] != "image":
                continue
            index = obj["index"]
            if type(index) is not int or not 0 <= index < 2500:
                raise ValueError("条带图片编号无效。")
            upload = files[f"strip{index}"]
            with Image.open(upload.stream, formats=["PNG"]) as image:
                if image.width * image.height > 32_000_000:
                    raise ValueError("条带图片过大。")
                image.verify()
            upload.stream.seek(0)
            upload.save(folder / f"strip{index}.png")
        (folder / "layout.json").write_text(layout_json, encoding="utf-8")
        try:
            with POWERPOINT_LOCK:
                desktop_job(folder, "blot-powerpoint", copy=copy)
        except OSError as error:
            raise ValueError("Studio 无法访问 Windows 桌面或完成 PowerPoint 导出。请通过 Studio 启动脚本打开网页版。") from error
        if not copy:
            return (folder / "layout.pptx").read_bytes()
