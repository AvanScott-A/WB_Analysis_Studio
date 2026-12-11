"""Original-pixel image loading, previews and independent background estimates."""

from functools import lru_cache
from io import BytesIO

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, grey_opening, label
from skimage.filters import threshold_otsu
from skimage.restoration import rolling_ball
import tifffile


DEFAULT_BACKGROUND_RADIUS = 50


@lru_cache(maxsize=4)
def read_image(path):
    with open(path, "rb") as stream:
        tiff = stream.read(4) in (b"II*\x00", b"MM\x00*", b"II+\x00", b"MM\x00+")
    if tiff:
        with tifffile.TiffFile(path) as source:
            if len(source.pages) != 1:
                raise ValueError("请选择单页 TIFF。")
            page = source.pages[0]
            if page.imagewidth * page.imagelength > 24_000_000:
                raise ValueError("图像超过 2400 万像素，请先导出需要分析的单张膜。")
            pixels = page.asarray()
            if page.axes == "SYX":
                pixels = np.moveaxis(pixels, 0, -1)
            if page.photometric.name not in ("MINISBLACK", "MINISWHITE", "RGB"):
                raise ValueError("TIFF 需要灰度或 RGB 像素。")
            orientation = page.tags.get("Orientation")
            if orientation and orientation.value != 1:
                raise ValueError("请先将 TIFF 导出为标准方向，避免坐标歧义。")
            bits = int(page.bitspersample)
            photometric = page.photometric.name
    else:
        with Image.open(path) as source:
            if source.format not in ("PNG", "JPEG") or getattr(source, "n_frames", 1) != 1:
                raise ValueError("请选择单张 TIFF、PNG 或 JPEG。")
            image_format = source.format
            if source.width * source.height > 24_000_000:
                raise ValueError("图像超过 2400 万像素。")
            if source.mode not in ("L", "I", "I;16", "RGB", "RGBA"):
                source = source.convert("RGB")
            pixels = np.asarray(source)
            bits = 16 if source.mode in ("I", "I;16") else 8
            photometric = "RGB" if pixels.ndim == 3 else "MINISBLACK"
    if pixels.ndim == 3 and pixels.shape[-1] in (3, 4):
        pixels = pixels[..., :3]
    elif pixels.ndim != 2:
        raise ValueError("不支持此图像的通道排列。")
    if not 1 <= bits <= 16 or pixels.dtype.kind not in "uib" or pixels.min() < 0 or pixels.max() >= 2**bits:
        raise ValueError("需要 8 或 16 位容器中的无符号强度。")
    channels = ["Gray"]
    if pixels.ndim == 3:
        channels = ["R", "G", "B"]
        if np.array_equal(pixels[..., 0], pixels[..., 1]) and np.array_equal(pixels[..., 0], pixels[..., 2]):
            channels.insert(0, "Gray")
    pixels.flags.writeable = False
    return pixels, dict(width=pixels.shape[1], height=pixels.shape[0], bits=bits,
                        channels=channels,
                        format="TIFF" if tiff else image_format,
                        photometric=photometric)


def channel(path, name):
    pixels, meta = read_image(path)
    if name not in meta["channels"]:
        raise ValueError("没有所选定量通道。")
    if pixels.ndim == 2:
        return pixels
    return pixels[..., {"Gray":0, "R":0, "G":1, "B":2}[name]]


@lru_cache(maxsize=24)
def channel_max(path, name):
    return int(channel(path, name).max())


def signal(raw, white, polarity):
    raw = raw.astype(np.float64)
    if polarity == "dark":
        return white - raw
    if polarity == "light":
        return raw
    raise ValueError("请选择亮条带或暗条带。")


def membrane_interior(raw):
    """Return a sampled membrane interior when a contrasting outer frame is evident."""
    sy, sx = (max(1, (size + 399) // 400) for size in raw.shape)
    sample = raw[::sy, ::sx].astype(float)
    if min(sample.shape) < 28 or sample.min() == sample.max():
        return None
    smooth = gaussian_filter(sample, 1)
    threshold = threshold_otsu(smooth)
    border = np.r_[smooth[0], smooth[-1], smooth[:, 0], smooth[:, -1]]
    inside = smooth > threshold if np.median(border) <= threshold else smooth < threshold
    edge = np.r_[inside[0], inside[-1], inside[:, 0], inside[:, -1]]
    if inside.mean() < .06 or edge.mean() > .25:
        return None
    labels, _ = label(inside)
    areas = np.bincount(labels.ravel())
    areas[0] = 0
    largest = areas.argmax()
    if not .06 <= areas[largest] / inside.size <= .85:
        return None
    ys, xs = np.nonzero(labels == largest)
    top, bottom, left, right = ys.min(), ys.max()+1, xs.min(), xs.max()+1
    height, width = bottom-top, right-left
    if min(height, width) < 24 or areas[largest] / (height * width) < .76:
        return None
    y_margin, x_margin = (max(4, round(size * .07)) for size in (height, width))
    return smooth[top+y_margin:bottom-y_margin, left+x_margin:right-x_margin]


def suggest_polarity(raw, photometric):
    membrane = membrane_interior(raw)
    if membrane is not None:
        # Suppress gradual illumination changes before comparing dark and bright signals.
        residual = membrane - gaussian_filter(membrane, (max(2, membrane.shape[0]/20), 1.2))
        lower, upper = np.percentile(residual, (1, 99))
        if -lower > 1.1 * upper:
            return "dark"
        if upper > 1.1 * -lower:
            return "light"
        raw = membrane
    low, middle, high = np.percentile(raw, [2, 50, 98])
    if middle - low == high - middle:
        return "light" if photometric == "MINISWHITE" else "dark"
    return "dark" if middle - low > high - middle else "light"


@lru_cache(maxsize=2)
def estimate(path, channel_name, polarity, radius, method, ceiling):
    if not 1 <= radius <= 150:
        raise ValueError("背景半径应为 1–150 像素。")
    original = signal(channel(path, channel_name), ceiling, polarity)
    if method == "rolling":
        background = rolling_ball(original, radius=radius)
    elif method == "paraboloid":
        coordinates = np.arange(-radius, radius + 1, dtype=float)
        curve = -coordinates**2 / (2 * radius)
        background = grey_opening(original, structure=curve[None, :], mode="reflect")
        background = grey_opening(background, structure=curve[:, None], mode="reflect")
    else:
        raise ValueError("背景算法无效。")
    return background


def preview_png(pixels, low=0, high=100, invert=False, photometric="MINISBLACK"):
    if not 0 <= low < high <= 100:
        raise ValueError("显示百分位必须递增。")
    lower, upper = np.percentile(pixels, [low, high])
    if upper == lower:
        preview = np.full(pixels.shape, 127, dtype=np.uint8)
    else:
        preview = np.clip((pixels.astype(float) - lower) * 255 / (upper - lower), 0, 255).astype(np.uint8)
    if invert != (photometric == "MINISWHITE"):
        preview = 255 - preview
    output = BytesIO()
    Image.fromarray(preview).save(output, format="PNG")
    return output.getvalue()
