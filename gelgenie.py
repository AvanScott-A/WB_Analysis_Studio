"""Adapter for the official GelGenie Universal two-class ONNX export."""

from functools import lru_cache
from hashlib import sha256
from pathlib import Path

import numpy as np
from scipy.ndimage import find_objects, label

MODEL = Path(__file__).parent / "models" / "unet_dec_21_epoch_579.onnx"
MODEL_SHA = "10ea972a40625f03b5a2987e1a98b532c6d4ded1daae32f1eb91aa24db8d9c48"


@lru_cache(maxsize=1)
def session():
    if not MODEL.exists():
        raise ValueError("缺少官方 GelGenie 权重。请运行 install_model.py，或使用手动标注。")
    with MODEL.open("rb") as file:
        from hashlib import file_digest
        if file_digest(file, sha256).hexdigest() != MODEL_SHA:
            raise ValueError("GelGenie 权重校验失败。")
    import onnxruntime as ort
    options = ort.SessionOptions()
    options.intra_op_num_threads = 4
    return ort.InferenceSession(str(MODEL), sess_options=options, providers=["CPUExecutionProvider"])


def segment(signal):
    engine = session()
    model_input = engine.get_inputs()[0]
    lo, hi = np.percentile(signal, [0.2, 99.8])
    if hi <= lo:
        lo, hi = signal.min(), signal.max()
    if hi <= lo:
        return np.zeros(signal.shape, dtype=bool)
    values = np.clip((signal-lo)/(hi-lo), 0, 1).astype(np.float32)
    result = np.zeros(signal.shape, dtype=bool)
    for top in range(0, signal.shape[0], 768):
        for left in range(0, signal.shape[1], 768):
            bottom, right = min(top+768, signal.shape[0]), min(left+768, signal.shape[1])
            ya, xa = max(0, top-64), max(0, left-64)
            patch = values[ya:bottom+64, xa:right+64]
            h, w = patch.shape
            # Keep the model stride and provide context around tile boundaries.
            padded = np.pad(patch, ((64, 64+(-h)%32), (64, 64+(-w)%32)))
            inferred = engine.run(None, {model_input.name: padded[None, None]})[0]
            if inferred.shape != (1, 2, *padded.shape):
                raise ValueError("GelGenie 输出尺寸或类别异常。")
            y, x = 64+top-ya, 64+left-xa
            result[top:bottom, left:right] = inferred[0, 1, y:y+bottom-top, x:x+right-left] > inferred[0, 0, y:y+bottom-top, x:x+right-left]
    return result


def rectangles(mask, minimum=8):
    labels, _ = label(mask, structure=np.ones((3, 3)))
    counts = np.bincount(labels.ravel())
    bands = []
    for number, box in enumerate(find_objects(labels), 1):
        if counts[number] < minimum:
            continue
        y, x = box
        bands.append(dict(x=x.start, y=y.start, width=x.stop-x.start, height=y.stop-y.start,
                          source="AI", mask_label=number))
    return labels, bands


def group_lanes(bands, width, height):
    clusters = []
    for band in sorted(bands, key=lambda b: (b["x"]+b["width"]/2, b["y"])):
        center = band["x"]+band["width"]/2
        candidates = []
        for index, group in enumerate(clusters):
            center_ref = float(np.median([b["x"]+b["width"]/2 for b in group]))
            scale = min(band["width"], float(np.median([b["width"] for b in group])))
            if abs(center-center_ref) <= max(2, 0.55*scale):
                candidates.append((abs(center-center_ref), index))
        if candidates:
            clusters[min(candidates)[1]].append(band)
        else:
            clusters.append([band])
    lanes = []
    for group in clusters:
        x, y = min(b["x"] for b in group), min(b["y"] for b in group)
        right = max(b["x"]+b["width"] for b in group)
        bottom = max(b["y"]+b["height"] for b in group)
        lanes.append(dict(x=max(0,x-2), y=max(0,y-3), width=min(width,right+2)-max(0,x-2),
                          height=min(height,bottom+3)-max(0,y-3),
                          source="AI", bands=sorted(group, key=lambda b: b["y"])))
    return lanes
