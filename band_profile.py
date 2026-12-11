"""Propose rectangular ROIs from an intensity profile across a single band row."""

import numpy as np
from scipy.ndimage import gaussian_filter1d
from scipy.signal import find_peaks, peak_widths


def single_row_bounds(signal):
    """Locate a dominant row within the supplied rectangle using vertical contrast."""
    height, width = signal.shape
    if height < 48 or width < 16:
        return 0, height
    columns = signal[:, ::max(1, (width + 511) // 512)]
    centered = columns - np.median(columns, axis=0)
    profile = gaussian_filter1d(np.percentile(centered, 80, axis=1), 2)
    contrast = profile - gaussian_filter1d(profile, min(48, max(12, height / 9)))
    noise = 1.4826 * np.median(np.abs(contrast - np.median(contrast)))
    peaks, properties = find_peaks(contrast, prominence=max(3 * noise, 0.5))
    if not peaks.size:
        return 0, height
    strengths = properties["prominences"]
    strongest = strengths.max()
    plausible = np.flatnonzero(strengths >= 0.8 * strongest)
    index = min(plausible, key=lambda i: (abs(peaks[i] - (height - 1) / 2), -strengths[i]))
    _, _, starts, ends = peak_widths(contrast, peaks[index:index+1], rel_height=0.85)
    thickness = ends[0] - starts[0]
    margin = max(12, round(thickness * 0.5))
    top = max(0, int(np.floor(starts[0])) - margin)
    bottom = min(height, int(np.ceil(ends[0])) + margin + 1)
    if bottom - top < height - 12:
        return top, bottom
    return 0, height


def band_rectangles(signal, minimum):
    height, width = signal.shape
    if height < 14 or width < 16:
        raise ValueError("单排补检需要完整条带及上下各一段背景，请适当加高或加宽检测框。")
    edge = max(3, round(height * 0.10))
    reference = np.vstack((signal[:edge], signal[-edge:]))
    background = gaussian_filter1d(np.median(reference, axis=0), 2.5)
    residual = signal - background
    edge_residual = np.vstack((residual[:edge], residual[-edge:]))
    center = np.median(edge_residual)
    noise = float(1.4826 * np.median(np.abs(edge_residual - center)))
    profile = gaussian_filter1d(np.maximum(residual - noise, 0).sum(axis=0), 2.5)
    span = float(np.percentile(profile, 95) - np.percentile(profile, 10))
    prominence = max(0.07 * span, noise * np.sqrt(height) * 2.5, 1.0)
    peaks, properties = find_peaks(profile, prominence=prominence)
    if not peaks.size:
        return []
    widths = peak_widths(profile, peaks, rel_height=0.5, prominence_data=(
        properties["prominences"], properties["left_bases"], properties["right_bases"]))[0]
    # Asymmetric adjacent bands can peak near their facing edges.
    distance = max(8, round(0.60 * float(np.median(widths))))
    peaks, props = find_peaks(profile, distance=distance, prominence=prominence)
    if not peaks.size:
        return []
    _, _, left, right = peak_widths(profile, peaks, rel_height=0.82, prominence_data=(
        props["prominences"], props["left_bases"], props["right_bases"]))
    boundaries = [int(a + np.argmin(profile[a:b + 1])) for a, b in zip(peaks[:-1], peaks[1:])]
    bands = []
    for i in range(len(peaks)):
        x = max(boundaries[i-1]+1 if i else 0, int(np.floor(left[i])))
        end = min(boundaries[i]+1 if i < len(boundaries) else width, int(np.ceil(right[i]))+1)
        if end - x < 5:
            continue
        candidate = residual[:, x:end]
        vertical = gaussian_filter1d(candidate.mean(axis=1), 1.5)
        y_peak = int(np.argmax(vertical))
        crest = float(vertical[y_peak])
        if not edge <= y_peak < height-edge or crest <= max(2*noise, 0):
            continue
        limit = max(crest * 0.18, noise * 1.2)
        y, bottom = y_peak, y_peak+1
        while y > 0 and vertical[y-1] >= limit:
            y -= 1
        while bottom < height and vertical[bottom] >= limit:
            bottom += 1
        supported = int(np.count_nonzero(candidate[y:bottom] >= max(limit, 2.5*noise)))
        band_height = bottom - y
        band_width = end - x

        # Strong vertical streaks can create horizontal-profile peaks without a band.
        if band_height < 3 or supported < minimum or band_height > 1.6 * band_width:
            continue
        bands.append(dict(x=x, y=y, width=end-x, height=bottom-y, source="Profile",
                          supporting_pixels=supported))
    return bands


def row_rectangles(signal, minimum):
    """Use a second vertical crop to reduce sensitivity to the box margins."""
    bands = band_rectangles(signal, minimum)
    height = signal.shape[0]
    margin = round(height*0.12)
    if not bands or height-2*margin < 14:
        return bands
    extra = band_rectangles(signal[margin:height-margin], minimum)
    typical_width = float(np.median([b["width"] for b in bands]))
    for band in extra:
        band["y"] += margin
        center = band["x"] + band["width"]/2
        if all(abs(center-(b["x"]+b["width"]/2)) >= 0.8*typical_width
               and (band["x"] >= b["x"]+b["width"] or b["x"] >= band["x"]+band["width"])
               for b in bands):
            bands.append(band)
    return sorted(bands,key=lambda band: band["x"])


def model_supports_fragment(labels, model, fragment):
    x, y, width, height = (fragment[key] for key in ("x", "y", "width", "height"))
    mask = labels[y:y+height, x:x+width] == model["mask_label"]
    return (mask.any(axis=0).sum() >= .55 * width
            and mask.sum() >= .38 * width * min(height, model["height"]))


def join_profile_fragments(profile_bands, model_bands, labels):
    """Join two adjacent peaks only when one model label strongly supports both."""
    bands = sorted(profile_bands, key=lambda band: band["x"])
    for model in model_bands:
        supported = [i for i, band in enumerate(bands)
                     if band["x"] < model["x"] + model["width"]
                     and model["x"] < band["x"] + band["width"]
                     and model_supports_fragment(labels, model, band)]
        if len(supported) != 2 or supported[1] != supported[0] + 1:
            continue
        index = supported[0]
        left, right = bands[index:index+2]
        end = left["x"] + left["width"]
        gap = right["x"] - end
        top = min(left["y"], right["y"])
        bottom = max(left["y"] + left["height"], right["y"] + right["height"])
        vertical_overlap = min(left["y"] + left["height"], right["y"] + right["height"]) - max(left["y"], right["y"])
        if not 0 <= gap <= max(3, round(.15 * model["width"])) or vertical_overlap < .6 * min(left["height"], right["height"]):
            continue
        width = right["x"] + right["width"] - left["x"]
        peers = [other["width"] for other in model_bands if other is not model
                 and other["y"] < bottom and top < other["y"] + other["height"]]
        if len(peers) >= 2 and max(width, model["width"]) > 1.35 * np.median(peers):
            continue
        if any(other is not model and (model_supports_fragment(labels, other, left)
                                      or model_supports_fragment(labels, other, right)) for other in model_bands):
            continue
        bridge = labels[top:bottom, end-1:right["x"]+1] == model["mask_label"]
        if bridge.sum(axis=0).min() < max(2, .35 * model["height"]):
            continue
        joined = dict(left, y=top, width=width, height=bottom-top)
        if "supporting_pixels" in left and "supporting_pixels" in right:
            joined["supporting_pixels"] = left["supporting_pixels"] + right["supporting_pixels"]
        bands[index:index+2] = [joined]
    return bands


def hybrid_row(profile_bands, model_bands, labels=None):
    """Use profile envelopes and retain distinct, row-aligned model-only candidates."""
    if not profile_bands:
        if not model_bands:
            return []
        y_center = np.array([b["y"] + b["height"]/2 for b in model_bands])
        tolerance = max(4, float(np.median([b["height"] for b in model_bands])))
        densest = int(np.argmax((np.abs(y_center[:, None]-y_center) <= tolerance).sum(axis=1)))
        return sorted([band for band, y in zip(model_bands, y_center)
                       if abs(y-y_center[densest]) <= tolerance], key=lambda band: band["x"])

    if labels is not None and len(profile_bands) >= 2 and model_bands:
        profile_bands = join_profile_fragments(profile_bands, model_bands, labels)
    result = [band.copy() for band in profile_bands]
    x_centers = [band["x"]+band["width"]/2 for band in profile_bands]
    y_centers = [band["y"]+band["height"]/2 for band in profile_bands]
    tolerance = max(4, float(np.median([band["height"] for band in profile_bands]))*0.8)
    match_scores = [0.0]*len(result)

    for model in model_bands:
        x = model["x"] + model["width"]/2
        y = model["y"] + model["height"]/2
        if abs(y-np.interp(x,x_centers,y_centers)) > tolerance:
            continue
        overlaps = [max(0,min(p["x"]+p["width"],model["x"]+model["width"])-max(p["x"],model["x"]))
                    for p in profile_bands]
        if max(overlaps):
            index = int(np.argmax(overlaps))
            profile = profile_bands[index]
            common_height = min(profile["y"]+profile["height"], model["y"]+model["height"])-max(profile["y"], model["y"])
            score = overlaps[index]*max(0,common_height)
            model_area = model["width"]*model["height"]
            if score >= 0.25*model_area and score > match_scores[index]:
                picked = result[index]
                left = min(picked["x"],model["x"])
                right = max(picked["x"]+picked["width"],model["x"]+model["width"])
                if not any(i != index and p["x"] < right and p["x"]+p["width"] > left
                           for i,p in enumerate(result)):
                    picked.update(x=left,width=right-left)
                picked.update(mask_label=model["mask_label"], source="Hybrid")
                match_scores[index] = score
            continue
        separation = max(3,round(model["width"]*0.2))
        if all(model["x"] >= p["x"]+p["width"]+separation or
               p["x"] >= model["x"]+model["width"]+separation for p in result):
            result.append(model)
    return sorted(result,key=lambda band: band["x"])


def tighten_vertical_bounds(signal, bands, labels=None):
    """Trim low-signal vertical margins after detection and matching are complete."""
    for band in bands:
        x, y, width, height = (band[key] for key in ("x", "y", "width", "height"))
        if height < 9:
            continue
        bottom = y + height
        context = max(5, height // 3)
        start = max(0, y - context)
        patch = signal[start:bottom + context, x:x + width]
        background = np.percentile(patch, 15, axis=0)
        residual = np.maximum(patch - background, 0).mean(axis=1)
        profile = gaussian_filter1d(residual[y - start:bottom - start], 0.8)
        peak = profile.max()
        differences = np.diff(profile)
        noise = 1.4826 * np.median(np.abs(differences - np.median(differences)))
        if peak <= max(1, 4 * noise):
            continue
        core = np.flatnonzero(profile >= 0.30 * peak)
        trim = min(6, max(1, round(0.12 * height)))
        first = min(trim, max(0, int(core[0]) - 1))
        last = max(height - trim, min(height, int(core[-1]) + 2))
        if labels is not None and "mask_label" in band:
            counts = (labels[y:bottom, x:x + width] == band["mask_label"]).sum(axis=1)
            # Keep at least 99% of the mask pixels already inside this rectangle.
            tail = counts.sum() // 200
            first = min(first, int(np.searchsorted(np.cumsum(counts), tail, side="right")))
            last = max(last, height - int(np.searchsorted(np.cumsum(counts[::-1]), tail, side="right")))
        band.update(y=y + first, height=last - first)
