import argparse
import csv
from datetime import datetime, timezone
from functools import lru_cache
from io import BytesIO, StringIO
import json
from pathlib import Path
import re
import shutil
import sys
from tempfile import TemporaryDirectory
from urllib.request import ProxyHandler, build_opener
from uuid import uuid4
import webbrowser
from zipfile import BadZipFile, ZIP_DEFLATED, ZipFile

from flask import Flask, jsonify, request, send_file
import numpy as np
from PIL import Image
import tifffile
from werkzeug.serving import make_server

from band_profile import (band_rectangles, band_signal_center, hybrid_row, row_rectangles, single_row_bounds,
                          standardize_band_rectangles, tighten_vertical_bounds)
from blot_powerpoint import export_powerpoint
from expression_tests import inference
from exports import PLOT_COLORS, QUANTIFICATION_FIELDS, charts, field_guide, quantification_rows, workbook
from gelgenie import MODEL, MODEL_SHA, group_lanes, rectangles, segment
from imaging import DEFAULT_BACKGROUND_RADIUS, channel, estimate, preview_png, read_image, signal, suggest_polarity
from mask_adjustment import adjusted_region, mask_bounds
from prism_bridge import PrismInstallationError, desktop_job, open_prism, saved_installation, suggested_installation
from quant import bounds, is_reference_name, lane_layout, local_means, measure, normalize, validate


app = Flask(__name__, static_url_path="/static")
app.config.update(MAX_CONTENT_LENGTH=360_000_000, TRUSTED_HOSTS=["127.0.0.1", "localhost"])
storage = TemporaryDirectory(prefix="wb-studio-")
root = Path(storage.name)
key_pattern = re.compile(r"[0-9a-f]{32}")


def path_for(key, extension):
    if not isinstance(key, str) or not key_pattern.fullmatch(key):
        raise ValueError("资产 ID 无效。")
    return root / (key + extension)


def asset(key, extension):
    path = path_for(key, extension)
    if not path.is_file():
        raise ValueError("找不到项目图像或 Mask。请重新打开项目。")
    return path


def metadata(key, name):
    path = asset(key, ".image")
    pixels, props = read_image(path)
    first = pixels[..., 0] if pixels.ndim == 3 else pixels
    return dict(id=key, name=name, **props, polarity=suggest_polarity(first, props["photometric"]))


def attachment(data, name, media):
    return send_file(BytesIO(data), download_name=name, as_attachment=True, mimetype=media)


@lru_cache(maxsize=2)
def load_mask(key):
    return np.load(asset(key, ".npy"), allow_pickle=False)


@lru_cache(maxsize=24)
def measure_cached(specification):
    doc = json.loads(specification)
    return measure(asset(doc["id"], ".image"), doc, load_mask)


def measure_image(doc):
    keys = ("id", "name", "settings", "lanes", "bands", "constrain", "confirmed")
    specification = {key: doc[key] for key in keys if key in doc}
    return measure_cached(json.dumps(specification, separators=(",", ":")))


def calculate(data):
    rows = []
    pending = []
    errors = []
    layouts = {}
    for doc in data["images"]:
        if not doc.get("confirmed"):
            if doc.get("bands"):
                pending.append(doc["name"])
            continue
        try:
            measured = measure_image(doc)
            layouts[doc["id"]] = lane_layout(doc)
            rows.extend(measured)
        except ValueError as error:
            errors.append(f'{doc["name"]}：{error}')
    settings = data.get("normalization",{})
    group_order = [*(data.get("groups") or [])]
    for doc in data["images"]:
        for record in [*doc["lanes"], *doc["bands"]]:
            name = str(record.get("group_name") or "").strip()
            if name:
                group_order.append(name)
    proteins = {}
    for row in rows:
        name = row.get("protein_name", "").strip()
        if name:
            proteins.setdefault(name.casefold(), name)
    requested_mode = settings.get("plot_mode", "single")
    automatic = requested_mode == "auto"
    manual_reference = (settings.get("reference") or "").strip().casefold()
    targets = {key:name for key,name in proteins.items() if key != manual_reference and not is_reference_name(name)}
    effective_mode = ("multiple" if len(targets)>1 else "single") if automatic else requested_mode
    config = settings
    if automatic and targets:
        first_target = min(targets.values(), key=str.casefold)
        config = {**settings, "target":first_target if effective_mode=="multiple" else settings.get("target") or first_target}
    automatic_targets = list(targets.values()) if automatic else None
    expression = normalize(rows, config, layouts, group_order, automatic_targets=automatic_targets)
    expression["significance"] = inference(expression,settings)
    expression["plot_mode"] = effective_mode
    reference = expression.get("reference") or settings.get("reference", "")
    targets.pop(reference.casefold(), None)
    chosen = targets
    if effective_mode == "multiple":
        requested = None if automatic else settings.get("targets")
        if isinstance(requested,list):
            keys = {name.casefold() for name in requested if isinstance(name,str)} - {reference.casefold()}
            chosen = {key:name for key,name in proteins.items() if key in keys}
        def make_panels(ratio_only=False):
            panels = []
            for target in chosen.values():
                panel_config = {**settings, "target": target, "reference": reference}
                panel = normalize(rows, panel_config, layouts, group_order, ratio_only=ratio_only,
                                  automatic_targets=automatic_targets)
                panel.setdefault("target", target)
                panel["significance"] = inference(panel, panel_config)
                panels.append(panel)
            return panels

        panels = make_panels()
        if len({panel["fold"] for panel in panels if panel["samples"]}) > 1:
            panels = make_panels(ratio_only=True)
            for panel in panels:
                if panel["samples"]:
                    panel["notes"].append("部分蛋白缺少有效对照，合图统一使用目标／内参比值。")
        expression["panels"] = panels
        expression["group_order"] = group_order
    expression["available_targets"] = list({**targets, **chosen}.values())
    expression["selected_targets"] = list(chosen.values())
    return dict(rows=rows,stats=expression,pending=pending,errors=errors)


@app.before_request
def local_request():
    if request.method == "POST" and request.headers.get("X-WB-Studio") != "1":
        return jsonify(error="需要在本地工作台中发起此操作。"), 403


@app.after_request
def response_headers(response):
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    return response


@app.errorhandler(ValueError)
@app.errorhandler(KeyError)
@app.errorhandler(TypeError)
@app.errorhandler(OSError)
@app.errorhandler(BadZipFile)
def invalid(error):
    return jsonify(error=str(error)), 400


@app.get("/")
def home():
    return app.send_static_file("index.html")


@app.get("/blot-layout")
def blot_layout():
    return app.send_static_file("blot-layout.html")


@app.post("/api/blot-powerpoint/<action>")
def blot_powerpoint(action):
    if action not in {"copy", "download"}:
        return jsonify(error="PowerPoint 操作无效。"), 404
    data = export_powerpoint(request.form["layout"], request.files, copy=action == "copy")
    if action == "copy":
        return jsonify(copied=True)
    return attachment(data, "WB-blot-layout.pptx",
                      "application/vnd.openxmlformats-officedocument.presentationml.presentation")


@app.get("/api/status")
def status():
    return jsonify(model=MODEL.exists(), detection="region", auto_quantification=True, row_profile=True, auto_row=True,
                   blot_frame_width=True, blot_centered_bands=True, blot_layout_history=True, blot_condition_fonts=True,
                   blot_condition_row_styles=True, blot_strip_spacing_and_scale=True, blot_editable_powerpoint=True,
                   blot_powerpoint_background_copy=True, blot_inline_fonts_and_full_picture=True, blot_shared_group_controls=True,
                   blot_persistent_selection=True, blot_resizable_workspace=True, pairing_preview_and_navigation=True,
                   blot_grouped_powerpoint=True,
                   image_management=True, positional_numbering=True, mask_adjustment=True, lane_groups=True, row_annotation=True,
                   automatic_expression=True, expression_styles=True, plot_colors=PLOT_COLORS, position_pairing=True,
                   expression_tests=True, batch_manual_rois=True, default_background_radius=DEFAULT_BACKGROUND_RADIUS,
                   nested_manual_rois=True, roi_box_selection=True, live_quantification=True, adaptive_row_detection=True, profile_artifact_filter=True, curated_table_exports=True, exact_gray_channel=True, batch_mask_adjustment=True, hybrid_fragment_join=True, membrane_polarity=True, prism_plot_data=True, manual_grouped_plot=True, prism_integration=True, unified_band_rois=True, tighter_band_bounds=True, prism_window_and_templates=True, prism_interactive_desktop=True, balanced_sample_groups=True, prism_native_project_launch=True, prism_direct_data_launch=True, sample_group_deletion=True, blot_layout=True, blot_layout_editing=True, blot_layout_lane_alignment=True, blot_frame_multiselect=True, blot_full_workspace=True, blot_rotation=True, blot_compact_controls=True)


@app.get("/api/prism/status")
def prism_status():
    directory = saved_installation()
    return jsonify(linked=bool(directory), directory=directory or suggested_installation())


@app.post("/api/prism/browse")
def prism_browse():
    if not sys.platform.startswith("win"):
        raise ValueError("连接本机 Prism 需要在 Windows 上运行 Studio。")
    directory = root / uuid4().hex
    directory.mkdir()
    return jsonify(directory=desktop_job(directory, "browse", initial=saved_installation() or suggested_installation()))


@app.post("/api/prism/open")
def prism_open():
    template = None
    if request.mimetype == "multipart/form-data":
        data = json.loads(request.form["payload"])
        file = request.files["template"]
        if not (file.filename or "").lower().endswith(".pzfx"):
            raise ValueError("请选择 Prism 的 .pzfx 项目文件。")
        template = file.stream.read(32_000_001)
    else:
        data = request.get_json()
    directory = data.get("directory") or saved_installation()
    if not isinstance(directory, str) or not directory:
        raise ValueError("请先选择 Prism 安装目录。")
    result = calculate(data["project"])
    if result["errors"]:
        raise ValueError("请先修正定量错误。")
    stats = result["stats"]
    grouped = data.get("grouped") is True
    index = data.get("index", 0)
    if not grouped and (type(index) is not int or not 0 <= index < len(stats.get("panels", [stats]))):
        raise ValueError("选定的目标蛋白不存在。")
    try:
        window = open_prism(directory, stats, grouped, index, root, remember=bool(data.get("directory")),
                            template=template)
    except PrismInstallationError as error:
        return jsonify(error=str(error), code="prism_installation"), 400
    return jsonify(opened=True, window=window)


@app.post("/api/import")
def import_image():
    file = request.files["file"]
    key = uuid4().hex
    path = path_for(key, ".image")
    file.save(path)
    try:
        return jsonify(metadata(key, Path(file.filename or "Image").name))
    except Exception:
        path.unlink(missing_ok=True)
        raise


@app.post("/api/demo")
def demo():
    key = uuid4().hex
    y, x = np.mgrid[:260, :550]
    generator = np.random.default_rng(52)
    image = 60200 + x*1.6 + y*2 + generator.normal(0, 360, x.shape)
    for i, cx in enumerate([76, 173, 272, 374, 474]):
        for j, cy in enumerate([66, 125, 200]):
            strength = (27000 + 3700*((i+j)%4)) * (1 if (i, j) != (2, 1) else 0.4)
            shape = np.exp(-((x-cx)/22)**4/2 - ((y-cy-(x-cx)*0.045)/4.5)**2/2)
            image -= strength * shape
    tifffile.imwrite(path_for(key, ".image"), image.clip(0,65535).astype("uint16"))
    return jsonify(metadata(key, "模拟示例 · synthetic_demo.tif"))


@app.get("/api/image/<key>")
def image(key):
    path = asset(key, ".image")
    raw, meta = read_image(path)
    args = request.args
    ch = args.get("channel", meta["channels"][0])
    view = args.get("view", "original")
    values = raw if ch == "Composite" and view == "original" else channel(path, ch)
    photometric = meta["photometric"]
    if view in ("background", "corrected"):
        ceiling = int(args.get("ceiling") or 2**meta["bits"]-1)
        polarity = args.get("polarity", "light")
        source = signal(values, ceiling, polarity)
        field = estimate(path, ch, polarity, int(args.get("radius", DEFAULT_BACKGROUND_RADIUS)), args.get("algorithm","rolling"), ceiling)
        values = field if view == "background" else source-field
        photometric = "MINISBLACK"
    data = preview_png(values, float(args.get("low", 0)), float(args.get("high", 100)),
                       args.get("invert") == "true", photometric)
    return send_file(BytesIO(data), mimetype="image/png")


@app.post("/api/local-preview/<key>")
def local_preview(key):
    data = request.get_json()
    path = asset(key, ".image")
    cfg, display, bands = data["settings"], data["display"], data["bands"]
    ceiling = int(cfg.get("ceiling") or 2**read_image(path)[1]["bits"]-1)
    intensities = signal(channel(path, cfg["channel"]), ceiling, cfg["polarity"])
    means = local_means(intensities, bands, int(cfg.get("radius", DEFAULT_BACKGROUND_RADIUS)))
    background = np.zeros(intensities.shape, dtype=float)
    corrected = np.zeros(intensities.shape, dtype=float)
    height, width = intensities.shape
    for band in bands:
        x,y,x2,y2 = bounds(band,width,height)
        region = np.s_[y:y2,x:x2]
        background[region] = means[band["band_id"]]
        corrected[region] = intensities[region]-means[band["band_id"]]
    values = background if data["view"]=="background" else corrected
    content = preview_png(values,display["low"],display["high"],display["invert"])
    return send_file(BytesIO(content),mimetype="image/png")


@app.get("/api/mask/<key>")
def mask_overlay(key):
    labels = load_mask(key)
    targets = request.args.get("labels")
    overlay = np.zeros((*labels.shape, 4), dtype=np.uint8)
    fields = ("labels","radius","x","y","width","height")
    changes = request.args.getlist("adjust")
    if "radius" in request.args:
        changes = [",".join(request.args[key] for key in fields)]
    if len(changes) > 32:
        raise ValueError("每层预览最多支持 32 个 Mask。")
    if changes:
        h,w = labels.shape
        for entry in changes:
            parts = entry.split(",")
            if len(parts) != len(fields):
                raise ValueError("Mask 调整参数无效。")
            values = dict(zip(fields, map(int, parts)))
            rect = bounds(values,w,h)
            radius = values["radius"]
            x,y,right,bottom = mask_bounds(radius,rect,w,h)
            mask = adjusted_region(labels,values["labels"],radius,(x,y,right,bottom))
            overlay[y:bottom,x:right][mask] = [29,219,205,119]
    else:
        mask = np.isin(labels,[int(value) for value in targets.split(",")]) if targets else labels > 0
        overlay[mask] = [29,219,205,119]
    buffer = BytesIO()
    Image.fromarray(overlay).save(buffer, format="PNG")
    return send_file(BytesIO(buffer.getvalue()), mimetype="image/png")


@app.post("/api/detect")
def detect():
    data = request.get_json()
    path = asset(data["id"], ".image")
    cfg = data["settings"]
    raw = channel(path, cfg["channel"])
    ceiling = int(cfg.get("ceiling") or 2**read_image(path)[1]["bits"]-1)
    h, w = raw.shape
    region = data.get("region")
    if not region:
        raise ValueError("请先框选 AI 检测区域。")
    x, y, right, bottom = bounds(region, w, h)
    minimum = data.get("minimum", 150)
    if type(minimum) is not int or not 10 <= minimum <= 1000:
        raise ValueError("最小面积需为 10–1000 的整数。")
    method = data.get("method", "hybrid")
    if method not in ("hybrid", "profile", "gelgenie"):
        raise ValueError("检测方式无效。")
    region_signal = signal(raw[y:bottom, x:right], ceiling, cfg["polarity"])
    crop = region_signal
    if method != "gelgenie":
        top, end = single_row_bounds(crop)
        crop = crop[top:end]
    else:
        top, end = 0, bottom-y
    scan_top, scan_bottom = y+top, y+end
    scan_region = dict(x=x, y=scan_top, width=right-x, height=end-top)
    if method == "hybrid":
        profile_bands = row_rectangles(crop, minimum)
    elif method == "profile":
        profile_bands = band_rectangles(crop, minimum)
    else:
        profile_bands = []
    model_bands = []
    labeled = None
    notes = []
    key = None
    if method != "profile":
        try:
            labeled, model_bands = rectangles(segment(crop), minimum)
        except Exception as error:
            if not profile_bands:
                raise ValueError(f"GelGenie 推理失败，可继续手动标注。{error}") from error
            notes.append("GelGenie 暂不可用，本次使用原图强度候选。")
    bands = hybrid_row(profile_bands, model_bands, labeled) if method=="hybrid" else model_bands or profile_bands
    if not bands:
        raise ValueError("框内未找到符合面积条件的候选。请检查极性并留出上下背景，也可手动补框。")
    tighten_vertical_bounds(crop, bands, labeled)
    lanes = group_lanes(bands, right-x, scan_bottom-scan_top)
    for band in bands:
        center = band_signal_center(region_signal, {**band, "y": band["y"]+top})
        band["signal_center"] = {"x": center["x"], "y": center["y"]-top} if center else None
    row_count = standardize_band_rectangles(bands, right-x, bottom-y, single_row=method!="gelgenie", top=-top)
    mask_labels = [b["mask_label"] for b in bands if "mask_label" in b]
    if mask_labels:
        key = uuid4().hex
        full = np.zeros((h, w), np.int32)
        full[scan_top:scan_bottom, x:right] = np.where(np.isin(labeled,mask_labels), labeled, 0)
        np.save(path_for(key, ".npy"), full, allow_pickle=False)
    for lane in lanes:
        left = min(lane["x"], *(b["x"] for b in lane["bands"]))
        top = min(lane["y"], *(b["y"] for b in lane["bands"]))
        end = max(lane["x"]+lane["width"], *(b["x"]+b["width"] for b in lane["bands"]))
        bottom = max(lane["y"]+lane["height"], *(b["y"]+b["height"] for b in lane["bands"]))
        lane.update(x=left+x, y=top+scan_top, width=end-left, height=bottom-top)
    for band in bands:
        band["x"] += x
        band["y"] += scan_top
        band["detected_rect"]["x"] += x
        band["detected_rect"]["y"] += scan_top
        if center := band["signal_center"]:
            center["x"] += x
            center["y"] += scan_top
        if "mask_label" in band:
            band["mask_id"] = key
    return jsonify(lanes=lanes, bands=bands, region=region, scan_region=scan_region, minimum=minimum, mask_id=key,
                   method=method, row_count=row_count, notes=notes, model="GelGenie Universal Dec 2023" if key else None,
                   sha256=MODEL_SHA if key else None, settings=cfg, timestamp=datetime.now(timezone.utc).isoformat())


@app.post("/api/band-centers")
def band_centers():
    data = request.get_json()
    cfg = data["settings"]
    raw = channel(asset(data["id"], ".image"), cfg["channel"])
    polarity = cfg["polarity"]
    if polarity not in ("dark", "light"):
        raise ValueError("请选择亮条带或暗条带。")
    h, w = raw.shape
    centers = []
    for rect in data["rectangles"]:
        x, y, right, bottom = bounds(rect, w, h)
        centers.append(band_signal_center(raw, dict(x=x, y=y, width=right-x, height=bottom-y),
                                          dark=polarity=="dark"))
    return jsonify(centers=centers)


@app.post("/api/measure")
def measurements():
    return jsonify(calculate(request.get_json()))


@app.post("/api/measure/preview")
def measurement_preview():
    doc = request.get_json()
    rows = measure_image({**doc, "confirmed": True})
    return jsonify(rows=[{key: row[key] for key in (
        "band_id", "parent_lane_id", "band_label", "row_label", "measured_area", "corrected_integrated_density"
    )} for row in rows])


def csv_bytes(rows, columns):
    out = StringIO()
    writer = csv.DictWriter(out, fieldnames=columns)
    writer.writeheader()
    for row in rows:
        writer.writerow({key: "'" + value if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@")) else value
                         for key, value in row.items()})
    return out.getvalue().encode("utf-8-sig")


@app.post("/api/export/<kind>")
def export(kind):
    language = request.args.get("lang")
    if kind == "fields":
        guide = field_guide(language)
        return attachment(csv_bytes(guide, tuple(guide[0])), "WB-fields.csv", "text/csv")
    data = request.get_json()
    results = calculate(data)
    if results["errors"]:
        raise ValueError("请先修正定量错误。"+" ".join(results["errors"]))
    stats = results["stats"]
    if kind == "csv":
        return attachment(csv_bytes(quantification_rows(results["rows"]), QUANTIFICATION_FIELDS),
                          "WB-quantification.csv", "text/csv")
    if kind == "xlsx":
        title = "Field guide" if language=="en" else "参数说明"
        data = workbook({"Quantification":quantification_rows(results["rows"]), title:field_guide(language)})
        return attachment(data, "WB-analysis.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    if kind in ("svg","png","pdf"):
        mime = {"svg":"image/svg+xml","png":"image/png","pdf":"application/pdf"}[kind]
        language = "zh-CN" if language=="zh-CN" else "en"
        return attachment(charts(stats, data.get("normalization",{}), kind, language), "WB-expression."+kind, mime)
    raise ValueError("不支持此导出格式。")


@app.post("/api/project/save")
def save():
    data = request.get_json()
    results = calculate(data)
    buffer = BytesIO()
    inventory = {}
    with ZipFile(buffer, "w", ZIP_DEFLATED) as archive:
        for doc in data["images"]:
            key = doc["id"]
            path = asset(key, ".image")
            _, meta = read_image(path)
            validate(doc, meta["width"], meta["height"])
            inventory[key] = path
            for mask_key in doc.get("mask_ids", []):
                inventory[mask_key] = asset(mask_key, ".npy")
        for key, path in inventory.items():
            archive.write(path, "assets/"+key+path.suffix)
        archive.writestr("project.json", json.dumps({"version":1,"state":data,"results":results}, ensure_ascii=False))
        archive.writestr("quantification.csv", csv_bytes(quantification_rows(results["rows"]), QUANTIFICATION_FIELDS))
        archive.writestr("fields.csv", csv_bytes(field_guide(), ("字段", "含义")))
    return attachment(buffer.getvalue(), "WB-Studio.wbproj", "application/zip")


@app.post("/api/project/open")
def load():
    with ZipFile(request.files["file"].stream) as archive:
        members = archive.infolist()
        if len(members) > 1000 or sum(item.file_size for item in members) > 750_000_000:
            raise ValueError("项目档案超出大小限制。")
        payload = json.loads(archive.read("project.json"))
        if payload["version"] != 1:
            raise ValueError("不支持此项目版本。")
        state = payload["state"]
        normalization = state.setdefault("normalization",{})
        if not normalization.get("automatic_roles") and not (normalization.get("target") and normalization.get("reference")):
            normalization["cross_image"] = True
        normalization.setdefault("automatic_roles",True)
        normalization.setdefault("cross_image",True)
        if not normalization.get("plot_mode") or normalization["plot_mode"]=="single" and not normalization.get("plot_mode_manual"):
            normalization["plot_mode"] = "auto"
        created = []
        mapped = {}
        def import_asset(key, ext):
            path_for(key, ext)
            if (key, ext) not in mapped:
                new = uuid4().hex
                target = path_for(new, ext)
                created.append(target)
                with archive.open("assets/"+key+ext) as source, target.open("wb") as dest:
                    shutil.copyfileobj(source, dest)
                mapped[key, ext] = new
            return mapped[key, ext]
        try:
            for doc in state["images"]:
                doc["id"] = import_asset(doc["id"], ".image")
                doc["mask_ids"] = [import_asset(key, ".npy") for key in doc.get("mask_ids", [])]
                def replace_mask_ids(value):
                    if isinstance(value, dict):
                        if value.get("mask_id"):
                            value["mask_id"] = mapped[value["mask_id"], ".npy"]
                        for item in value.values():
                            replace_mask_ids(item)
                    elif isinstance(value, list):
                        for item in value:
                            replace_mask_ids(item)
                for field in ("bands","undo","redo","history","ai"):
                    replace_mask_ids(doc.get(field))
                doc.setdefault("original_name",doc["name"])
                props = metadata(doc["id"], doc["original_name"])
                doc["meta"] = props
                for key in doc["mask_ids"]:
                    mask = load_mask(key)
                    if mask.shape != (props["height"], props["width"]) or mask.dtype != np.int32:
                        raise ValueError("Mask 尺寸或数据类型与图像不符。")
                validate(doc, props["width"], props["height"])
                repair_legacy_proteins(doc)
                restore_legacy_row_regions(doc)
            results = calculate(state)
        except Exception:
            for path in created:
                path.unlink(missing_ok=True)
            raise
    return jsonify(state=state, results=results)


def repair_legacy_proteins(doc):
    default = re.sub(r"\.(tiff?|png|jpe?g)$", "", doc["name"], flags=re.I).strip()
    if doc["name"].startswith("模拟示例"):
        default = ""
    pending = (doc.get("pending_row_protein") or "").strip()
    region = doc.get("detection_region") if not doc.get("detection_lane") else None
    bands = doc["bands"]
    named = [band for band in bands if band.get("protein_name")]

    def center(band):
        return band["y"] + band["height"] / 2

    def in_region(band):
        return region and (region["x"] <= band["x"] + band["width"] / 2 < region["x"] + region["width"]
                           and region["y"] <= center(band) < region["y"] + region["height"])

    row = [band for band in named if in_region(band)]
    marker = doc.get("detection_row_id") or next((band["manual_row_id"] for band in row if band.get("manual_row_id")), None)
    for band in bands:
        if band.get("source") != "Manual" or band.get("protein_name") or "protein_inherited" in band:
            continue
        same_row = in_region(band)
        aligned = [other for other in named
                   if abs(center(other) - center(band)) <= max(3, .75 * min(band["height"], other["height"]))]
        candidates = row if same_row and row else aligned
        names = {other["protein_name"] for other in candidates}
        if len(names) > 1 or not (same_row or candidates or pending):
            continue
        name = next(iter(names), pending or default)
        if not name:
            continue
        band.update(protein_name=name, protein_inherited=name == default)
        if same_row:
            marker = marker or uuid4().hex
            band["manual_row_id"] = marker
    if marker and region:
        for band in row:
            if not band.get("manual_row_id"):
                band["manual_row_id"] = marker
        doc["detection_row_id"] = marker


def restore_legacy_row_regions(doc):
    """Recover row crops from saved single-row detections without changing protein names."""
    if "row_regions" in doc:
        return
    regions = doc["row_regions"] = {}
    for run in reversed(doc.get("ai", [])):
        if run.get("parent_lane_id") or run.get("method") not in ("profile", "hybrid"):
            continue
        crop = run.get("region")
        scan = run.get("scan_region") or crop
        if not crop or not scan:
            continue
        members = [band for band in doc["bands"]
                   if scan["x"] <= band["x"] + band["width"]/2 < scan["x"] + scan["width"]
                   and scan["y"] <= band["y"] + band["height"]/2 < scan["y"] + scan["height"]]
        identifiers = {band["manual_row_id"] for band in members if band.get("manual_row_id")}
        if not members or len(identifiers)>1:
            continue
        row_id = next(iter(identifiers), None) or uuid4().hex
        regions.setdefault(row_id, crop)
        for band in members:
            if not band.get("manual_row_id"):
                band["manual_row_id"] = row_id


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="WB Analysis Studio")
    parser.add_argument("--port", type=int, default=8823)
    parser.add_argument("--open", action="store_true")
    args = parser.parse_args()
    if args.open and args.port:
        url = f"http://127.0.0.1:{args.port}/"
        try:
            opener = build_opener(ProxyHandler({}))
            with opener.open(url+"api/status", timeout=1) as response:
                running = json.load(response).get("blot_grouped_powerpoint") is True
        except (OSError, ValueError):
            running = False
        if running:
            webbrowser.open(url)
            raise SystemExit(0)
    server = make_server("127.0.0.1", args.port, app, threaded=True)
    url = f"http://127.0.0.1:{server.server_port}/"
    print(url, flush=True)
    if args.open:
        webbrowser.open(url)
    server.serve_forever()
