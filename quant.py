"""Band measurements and normalization in original-pixel coordinates."""

from collections import defaultdict
from math import sqrt
import re
from statistics import mean, stdev

import numpy as np

from imaging import DEFAULT_BACKGROUND_RADIUS, channel, channel_max, estimate, read_image, signal
from mask_adjustment import adjusted_region, mask_bounds


def bounds(roi, width, height):
    x, y, w, h = (roi[key] for key in ("x", "y", "width", "height"))
    if any(type(value) is not int for value in (x, y, w, h)):
        raise ValueError("ROI 坐标需要是整数像素。")
    if min(x, y) < 0 or min(w, h) < 1 or x + w > width or y + h > height:
        raise ValueError("ROI 超出图像边界。")
    return x, y, x + w, y + h


def left_to_right(rect):
    return 2*rect["x"]+rect["width"], 2*rect["y"]+rect["height"]


def band_rows(bands):
    groups = defaultdict(list)
    for band in bands:
        groups[band.get("manual_row_id") or ""].append(band)
    rows = [sorted(members, key=left_to_right) for members in groups.values()]
    return sorted(rows, key=lambda row: (min(left_to_right(band)[1] for band in row), left_to_right(row[0])))


def lane_layout(doc):
    """Describe every physical lane, including lanes without a measured band."""
    declared = defaultdict(list)
    for band in doc["bands"]:
        declared[band["parent_lane_id"]].append(band)
    slots = []
    for lane in sorted(doc["lanes"],key=left_to_right):
        values = []
        for key in ("group_name","sample_name"):
            names = {band.get(key,"").strip() for band in [lane,*declared[lane["lane_id"]]]} - {""}
            values.append(names)
        slots.append(values)
    return slots


def position_conflict(target, reference):
    if not target or len(target)!=len(reference):
        return "目标图和内参图的泳道数不同"
    for number, (a,b) in enumerate(zip(target,reference),1):
        for label,first,second in zip(("组别不一致","显式样品 ID 不一致"),a,b):
            if len(first)>1 or len(second)>1 or first and second and first!=second:
                return f"两图第 {number} 条泳道的{label}"
    return None


def validate(doc, width, height):
    lanes = {}
    bands = set()
    for lane in doc["lanes"]:
        lid = lane["lane_id"]
        if not lid.strip() or lid in lanes:
            raise ValueError("泳道 ID 必须非空且唯一。")
        lanes[lid] = bounds(lane, width, height)
    for band in doc["bands"]:
        bid, lid = band["band_id"], band["parent_lane_id"]
        if not bid.strip() or bid in bands or lid not in lanes:
            raise ValueError("条带 ID 必须唯一并关联现有泳道。")
        bands.add(bid)
        x, y, x2, y2 = bounds(band, width, height)
        a, b, c, d = lanes[lid]
        if doc.get("constrain", True) and not (a <= x < x2 <= c and b <= y < y2 <= d):
            raise ValueError(f"{bid} 超出父泳道。")


def local_means(intensities, bands, radius):
    if not 1 <= radius <= 150:
        raise ValueError("背景半径应为 1–150 像素。")
    h, w = intensities.shape
    occupied = np.zeros(intensities.shape, dtype=bool)
    for band in bands:
        x, y, x2, y2 = bounds(band, w, h)
        occupied[y:y2, x:x2] = True
    means = {}
    for band in bands:
        x,y,x2,y2 = bounds(band,w,h)
        ring = np.s_[max(0,y-radius):min(h,y2+radius), max(0,x-radius):min(w,x2+radius)]
        vicinity = intensities[ring][~occupied[ring]]
        if not vicinity.size:
            raise ValueError(f'{band["band_id"]} 周围没有可用背景像素。')
        means[band["band_id"]] = float(vicinity.mean())
    return means


def measure(path, doc, mask_loader):
    _, meta = read_image(path)
    w, h = meta["width"], meta["height"]
    validate(doc, w, h)
    if not doc.get("confirmed"):
        raise ValueError("请先确认 ROI。")
    cfg = doc["settings"]
    raw = channel(path, cfg["channel"])
    ceiling = cfg.get("ceiling") or 2**meta["bits"] - 1
    if type(ceiling) is not int or not 0 < ceiling <= 2**meta["bits"] - 1 or channel_max(path, cfg["channel"]) > ceiling:
        raise ValueError("强度上限须覆盖所有原始像素，且不能超出图像位深。")
    polarity = cfg["polarity"]
    radius = int(cfg.get("radius", DEFAULT_BACKGROUND_RADIUS))
    if not 1 <= radius <= 150:
        raise ValueError("背景半径应为 1–150 像素。")
    field = estimate(path, cfg["channel"], cfg["polarity"], radius, cfg["algorithm"], ceiling)
    use_local = cfg["correction"] == "local"
    if cfg["correction"] not in ("local", "global"):
        raise ValueError("背景校正策略无效。")
    measurement_boxes = {}
    for band in doc["bands"]:
        rect = bounds(band, w, h)
        if band.get("quantification_method") == "mask":
            rect = mask_bounds(band.get("mask_radius",0),rect,w,h)
        measurement_boxes[band["band_id"]] = rect
    if use_local:
        regions = []
        for band in doc["bands"]:
            x,y,right,bottom = measurement_boxes[band["band_id"]]
            regions.append(dict(band_id=band["band_id"],x=x,y=y,width=right-x,height=bottom-y))
        backgrounds = local_means(signal(raw, ceiling, polarity), regions, radius)
    else:
        backgrounds = {}
    rows = []
    lanes = {lane["lane_id"]: (index, lane)
             for index, lane in enumerate(sorted(doc["lanes"],key=left_to_right),1)}
    ordered_rows = band_rows(doc["bands"])
    ordered_bands = ((index, order, band) for index, members in enumerate(ordered_rows, 1)
                     for order, band in enumerate(members, 1))
    for index, order, band in ordered_bands:
        lane_order, lane = lanes[band["parent_lane_id"]]
        x, y, x2, y2 = measurement_boxes[band["band_id"]]
        region = np.s_[y:y2, x:x2]
        method = band.get("quantification_method", "rectangle")
        if method == "mask":
            chosen = adjusted_region(mask_loader(band["mask_id"]),band["mask_label"],band.get("mask_radius",0),(x,y,x2,y2))
            if not chosen.any():
                raise ValueError(f'{band["band_id"]} 的有效 AI Mask 为空，请减小收缩量或检查矩形位置。')
        elif method == "rectangle":
            chosen = np.s_[:, :]
        else:
            raise ValueError("ROI 定量方式无效。")
        original = raw[region][chosen]
        values = signal(original, ceiling, polarity)
        baseline = field[region][chosen]
        integrated = float(values.sum())
        background = backgrounds[band["band_id"]] if use_local else float(baseline.mean())
        saturation = int(np.count_nonzero(original == (0 if cfg["polarity"] == "dark" else ceiling)))
        pixel_corrected = float((values - baseline).sum())
        ctcf = integrated - values.size * background
        corrected_integrated = ctcf if use_local else pixel_corrected
        group = band.get("group_name","").strip() or lane.get("group_name","").strip()
        sample = band.get("sample_name","").strip() or lane.get("sample_name","").strip()
        inferred = not sample
        if inferred:
            sample = str(lane_order)
        rows.append({"lane_label":f"Lane {lane_order}", "lane_index":lane_order, "band_label":f"Band {order}",
                     "row_index":index, "row_label":f"Row {index}" if len(ordered_rows)>1 else "",
                     "lane_name":lane.get("roi_name",""), "band_name":band.get("roi_name",""),
                     **band, "area": band["width"]*band["height"], "measured_area": int(values.size),
                     "sample_name":sample, "group_name":group, "sample_inferred":inferred,
                     "image": doc["name"], "image_id": doc["id"], "channel": cfg["channel"],
                     "polarity": cfg["polarity"], "ceiling": ceiling, "background_strategy": cfg["correction"],
                     "background_algorithm": cfg["algorithm"], "radius": radius,
                     "mean_gray_value": float(original.mean()), "integrated_density": float(original.sum()),
                     "signal_integrated_density": integrated, "background_mean": background,
                     "raw_background_mean": ceiling-background if cfg["polarity"]=="dark" else background, "ctcf": ctcf,
                     "pixel_corrected_integrated_density": pixel_corrected,
                     "corrected_integrated_density": corrected_integrated,
                     "corrected_mean_signal": corrected_integrated / values.size,
                     "saturated_pixel_count": saturation, "saturation_percentage": 100*saturation/values.size})
    return rows


def protein_key(row):
    return row.get("protein_name","").strip().casefold()


def band_location(row):
    return " / ".join(filter(None, (row["image"], row.get("lane_label", row["parent_lane_id"]),
                                   row.get("row_label"), row.get("band_label", row["band_id"]))))

def pairing_record(band, status=""):
    return dict(target=band_location(band), reference="", sample=band.get("sample_name","").strip(),
                group=band.get("group_name","").strip(), method="", status=status)


REFERENCE_ALIAS = (r"(?:(?:alpha|beta|[αβab])?(?:tubulin|tubilin|tubu)|tub[ab]|(?:beta|β|b)?actin|actb?|"
                   r"gapdh|vinculin|hsp90|total[\s_-]*protein|总蛋白|(?<!非)内参|loading[\s_-]*control)\d*(?:kda)?")
REFERENCE_TOKEN = re.compile(r"(?<![a-z0-9])" + REFERENCE_ALIAS + r"(?![a-z0-9])")


def is_reference_name(name):
    stem = re.sub(r"\.(?:tiff?|png|jpe?g)$", "", name.strip().casefold())
    return bool(REFERENCE_TOKEN.search(stem))


def best_same_lane_reference(rows, candidates, targets):
    """Prefer the known reference with the most unambiguous pairs on the same image."""
    target_keys = {name.casefold() for name in targets}
    locations = {(row["image_id"], row["parent_lane_id"]) for row in rows if protein_key(row) in target_keys}
    counts = defaultdict(lambda: defaultdict(int))
    for row in rows:
        location = row["image_id"], row["parent_lane_id"]
        if location in locations:
            counts[protein_key(row)][location] += 1
    scores = {name: sum(count==1 for count in counts[name.casefold()].values()) for name in candidates}
    maximum = max(scores.values(), default=0)
    return [name for name, score in scores.items() if score==maximum]


def resolve_proteins(rows, settings, *, automatic_targets=None):
    proteins = {protein_key(row):row["protein_name"].strip() for row in rows if protein_key(row)}
    target = settings.get("target","").strip()
    reference = settings.get("reference","").strip()
    if not proteins:
        return target, reference, "尚无已定量的蛋白标注。请在左侧填写对应排的蛋白名。"
    if target and target.casefold() not in proteins:
        return target, reference, f"没有已定量的「{target}」条带。请先在条带上填写蛋白名，或将目标设为自动。"
    if reference and reference.casefold() not in proteins:
        return target, reference, f"没有已定量的「{reference}」条带。请核对左侧标注，或将内参设为自动。"
    if not reference:
        remaining = [name for key,name in proteins.items() if key!=target.casefold()]
        legacy_fallback = automatic_targets is None and target and len(remaining)==1
        candidates = remaining if legacy_fallback else [name for name in remaining if is_reference_name(name)]
        if len(candidates)>1:
            possible_targets = [name for name in remaining if not is_reference_name(name)]
            comparison_targets = (automatic_targets if automatic_targets is not None
                                  else [target or min(possible_targets, key=str.casefold, default="")])
            candidates = best_same_lane_reference(rows, candidates, comparison_targets)
            if automatic_targets is not None:
                candidates = sorted(candidates, key=str.casefold)[:1]
        if len(candidates)!=1:
            if len(proteins)<2:
                return target, reference, "目前只识别到一个已标注蛋白。请标注另一排目标或内参条带。"
            return target, reference, "请在表达图中从已标注蛋白中选择内参。"
        reference = candidates[0]
    if not target:
        candidates = [name for key,name in proteins.items() if key!=reference.casefold()]
        if automatic_targets is not None:
            candidates = [name for name in candidates if not is_reference_name(name)]
        if not candidates:
            return target, reference, f"目前只标注了内参「{reference}」。请填写目标条带所在排的蛋白名。"
        target = min([name for name in candidates if not is_reference_name(name)] or candidates,key=str.casefold)
    if target.casefold()==reference.casefold():
        return target, reference, "当前目标蛋白和内参指向同一蛋白，请在左侧调整。"
    return proteins[target.casefold()],proteins[reference.casefold()],None


def normalize(rows, settings, layouts=None, group_order=(), *, ratio_only=False, automatic_targets=None):
    control = settings.get("control","").strip()
    experimental = settings.get("experimental", "").strip()
    if not rows:
        return dict(samples=[], groups=[], notes=["还没有可用于表达图的定量记录。请先完成条带定量。"], fold=False)
    target, reference, problem = resolve_proteins(rows, settings, automatic_targets=automatic_targets)
    if control and control == experimental:
        return dict(samples=[], groups=[], notes=["实验组与对照组必须不同。"], fold=False, target=target, reference=reference)
    if problem:
        pairs = [pairing_record(row, problem) for row in rows if target and protein_key(row)==target.casefold()]
        return dict(samples=[],groups=[],notes=[problem],pairings=pairs,fold=False,target=target,reference=reference)
    target_key, reference_key = target.casefold(), reference.casefold()
    cross_image = settings.get("cross_image",not (settings.get("target") and settings.get("reference")))
    positional = cross_image and settings.get("cross_image_position",True)
    layouts = layouts or {}
    def sample_group(row):
        return tuple(row.get(key,"").strip() for key in ("sample_name","group_name"))
    lanes = defaultdict(list)
    reference_by_sample = defaultdict(list)
    reference_by_position = defaultdict(list)
    reference_images = set()
    numbered_reference_images = set()
    for row in rows:
        lanes[row["image_id"], row["parent_lane_id"]].append(row)
        if protein_key(row)==reference_key:
            reference_images.add(row["image_id"])
            if row.get("sample_inferred"):
                reference_by_position[row.get("lane_index")].append(row)
                numbered_reference_images.add(row["image_id"])
            elif all(sample_group(row)):
                reference_by_sample[sample_group(row)].append(row)
    position_sources = {}
    ratios = defaultdict(list)
    sample_groups = defaultdict(set)
    sample_labels = {}
    sample_sources = defaultdict(list)
    notes = []
    pairings = []
    pairs_by_sample = defaultdict(list)
    for (image_id, lane), bands in lanes.items():
        by_id = {band["band_id"]: band for band in bands}
        choices = [band for band in bands if protein_key(band)==reference_key]
        for band in bands:
            if protein_key(band)!=target_key:
                continue
            label = band_location(band)
            given = band.get("reference_band_id")
            sample, group = sample_group(band)
            pair = pairing_record(band)
            pairings.append(pair)
            def exclude(reason):
                pair["status"] = reason
                notes.append(f"{label}：{reason}")

            if not sample or not group:
                missing = "、".join(name for value,name in [(sample,"生物学重复 ID"),(group,"组别")] if not value)
                exclude(f"请在泳道或条带中填写{missing}。")
                continue
            if experimental and group not in (experimental, control):
                exclude(f"组别「{group}」不在所选的对照／实验组中。")
                continue
            matched = by_id.get(given) if given else choices[0] if len(choices)==1 else None
            if not given and not choices and cross_image and not band.get("sample_inferred"):
                candidates = [reference_band for reference_band in reference_by_sample[sample,group]
                              if reference_band["image_id"]!=image_id]
                if len(candidates)>1:
                    exclude("其他图像中有多条同样本的内参，请核对重复 ID 和内参标注。")
                    continue
                matched = candidates[0] if candidates else None
            position_issue = None
            used_position = False
            if not given and not choices and positional and band.get("sample_inferred"):
                if image_id not in position_sources:
                    compatible, conflicts = [], []
                    for other_id in sorted(numbered_reference_images-{image_id}):
                        conflict = position_conflict(layouts.get(image_id,[]),layouts.get(other_id,[]))
                        if conflict:
                            conflicts.append(conflict)
                        else:
                            compatible.append(other_id)
                    position_sources[image_id] = compatible,conflicts
                compatible,conflicts = position_sources[image_id]
                if len(compatible)==1:
                    candidates = [other for other in reference_by_position[band.get("lane_index")]
                                  if other["image_id"]==compatible[0]]
                    if len(candidates)==1:
                        matched = candidates[0]
                        used_position = True
                    elif candidates:
                        position_issue = "内参图的同一泳道有多条内参，请核对或明确指定实际样品 ID。"
                    else:
                        position_issue = "内参图的同一泳道缺少使用自动编号的内参。"
                elif len(compatible)>1:
                    position_issue = "有多张泳道兼容的内参图，请标注实际样品 ID 以唯一配对。"
                elif conflicts:
                    position_issue = conflicts[0]+"，无法按自动编号配对。"
                elif reference_images-{image_id}:
                    position_issue = "其他图像的同一泳道没有采用自动编号的内参，请检查漏检或补充相同的显式样品 ID。"
            if not matched or matched is band:
                if len(choices)>1:
                    exclude(f"同泳道有多个「{reference}」，请手动指定内参。")
                elif position_issue:
                    exclude(position_issue)
                elif cross_image and band.get("sample_inferred"):
                    exclude("未找到可按自动编号配对的跨图像内参，请核对泳道及配对设置。")
                elif cross_image:
                    exclude(f"未找到同泳道或其他图像中具有相同重复 ID 与组别的「{reference}」。")
                else:
                    exclude(f"同泳道未找到「{reference}」。分开成像时，可在核对样本后启用跨图像配对。")
                continue
            pair["reference"] = band_location(matched)
            pair["method"] = ("手动指定" if given else "按泳道顺序" if used_position
                              else "按样品 ID" if matched["image_id"] != image_id else "同泳道")
            mismatch_sample = not (matched.get("sample_inferred") or band.get("sample_inferred")) and matched.get("sample_name","").strip() not in ("",sample)
            if mismatch_sample or matched.get("group_name","").strip() not in ("",group):
                exclude("目标与内参的样本或组别不一致。")
                continue
            numerator = band["corrected_integrated_density"]
            denominator = matched["corrected_integrated_density"]
            if denominator <= 0:
                exclude("内参校正积分必须大于零。")
                continue
            for role, row in (("目标",band),("内参",matched)):
                count = row["saturated_pixel_count"]
                if count:
                    endpoint = 0 if row["polarity"]=="dark" else row["ceiling"]
                    notes.append(f'{band_location(row)}（{role}）：{count} 个像素达到数字端点 {endpoint} '
                                 f'（{row["saturation_percentage"]:.1f}%），请核对原始曝光。')
            if used_position:
                notes.append(f'{band["image"]} ↔ {matched["image"]}：按泳道自动编号配对，要求两图的样品上样顺序一致。')
            identity = ("lane",image_id,lane) if band.get("sample_inferred") else ("sample",sample)
            pair["status"] = "纳入统计"
            pairs_by_sample[group,identity].append(pair)
            sample_groups[identity].add(group)
            sample_labels[identity]=f'{band["image"]} / Lane {sample}' if band.get("sample_inferred") else sample
            ratios[group,identity].append(numerator / denominator)
            sample_sources[group,identity].append(f"目标 {label} · 内参 {band_location(matched)}")
    samples = []
    for (group, identity), values in sorted(ratios.items(), key=lambda item:(item[0][0],sample_labels[item[0][1]])):
        sample=sample_labels[identity]
        if len(sample_groups[identity]) > 1:
            for pair in pairs_by_sample[group,identity]:
                pair["status"] = "同一生物学重复出现在多个组，已排除。"
            notes.append(f"{sample}：同一生物学重复出现在多个组，已排除。")
            continue
        samples.append(dict(group=group,sample=sample,ratio=mean(values),technical_count=len(values),
                            sources=list(dict.fromkeys(sample_sources[group,identity]))))
    controls = [sample["ratio"] for sample in samples if sample["group"] == control]
    baseline = mean(controls) if controls else 0
    fold = baseline > 0 and not ratio_only
    if control and baseline <= 0:
        notes.append("所选对照组缺少有效重复或均值非正，当前保留目标／内参比值。")
    grouped = defaultdict(list)
    for sample in samples:
        sample["fold_change"] = sample["ratio"] / baseline if fold else None
        sample["value"] = sample["fold_change"] if fold else sample["ratio"]
        grouped[sample["group"]].append(sample["value"])
    groups = []
    ordered_groups = dict.fromkeys([*group_order, *grouped])
    for group in ordered_groups:
        if group not in grouped:
            continue
        values = grouped[group]
        sd = stdev(values) if len(values) > 1 else None
        groups.append(dict(group=group, n=len(values), mean=mean(values), sd=sd,
                           sem=sd/sqrt(len(values)) if sd is not None else None))
    return dict(samples=samples, groups=groups, notes=list(dict.fromkeys(notes)), pairings=pairings, fold=fold,
                target=target,reference=reference)
