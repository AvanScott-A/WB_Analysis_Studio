"""Non-destructive per-band adjustments in original image pixels."""

import numpy as np
from scipy.ndimage import distance_transform_edt

MAX_RADIUS = 20


def mask_bounds(radius, roi, width, height):
    if type(radius) is not int or not -MAX_RADIUS <= radius <= MAX_RADIUS:
        raise ValueError(f"Mask 调整须为 −{MAX_RADIUS} 到 +{MAX_RADIUS} 的整数像素。")
    x, y, right, bottom = roi
    grow = max(0, radius)
    return max(0,x-grow), max(0,y-grow), min(width,right+grow), min(height,bottom+grow)


def adjusted_region(labels, label, radius, roi):
    x,y,right,bottom = roi
    if not radius:
        return labels[y:bottom,x:right] == label
    pad = abs(radius)+1
    ax,ay = max(0,x-pad), max(0,y-pad)
    source = labels[ay:bottom+pad,ax:right+pad]
    foreground = source == label
    region = np.s_[y-ay:bottom-ay,x-ax:right-ax]
    if not foreground.any():
        return foreground[region]
    if radius > 0:
        eligible = (source == 0) | foreground
        return ((distance_transform_edt(~foreground) <= radius) & eligible)[region]
    distance = distance_transform_edt(np.pad(foreground,1))[1:-1,1:-1]
    return (distance > -radius)[region]
