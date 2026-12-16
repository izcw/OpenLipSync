"""Calibrate photos or a decoded action clip for an SDK host, without the workbench."""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np

from .tracking import actor_region, detector, find_actor_region, measure, track


def portrait(model, image, *, nose=False):
    """Only the face crop is resized by MediaPipe. Map anchors back to the full asset."""
    h, w = image.shape[:2]
    regions = [(0, 0, 1, 1), (0, 0, 1, .5), (.22, 0, .78, .36)]
    if h > 1.6 * w:
        regions.insert(0, (.22, 0, .78, .36))
    for region in dict.fromkeys(regions):
        view = actor_region(image, region)
        frame = measure(model, view, include_nose=nose)
        if frame:
            x, y = frame["origin"]
            vh, vw = view.shape[:2]
            frame["origin"] = [(int(region[0]*w) + x*vw)/w, (int(region[1]*h) + y*vh)/h]
            frame["scale"] *= vw/w
            return frame
    raise ValueError("未能识别人物正脸")


def photos(paths, *, material):
    samples = []
    with detector() as model:
        for path in paths:
            image = cv2.imdecode(np.fromfile(str(path), np.uint8), cv2.IMREAD_COLOR)
            if image is None:
                raise ValueError("无法解码图片")
            h, w = image.shape[:2]
            frame = portrait(model, image, nose=material and not samples)
            samples.append(dict(file=path.name, width=w, height=h, **frame))
    return samples


def action(path):
    region = find_actor_region(path)
    motion = track(path, region)
    cap = cv2.VideoCapture(str(path))
    try:
        motion["height"] = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    finally:
        cap.release()
    if motion["coverage"] < .8:
        raise ValueError("可见的正脸帧不足")
    return motion


def normalize(source, destination):
    """Strip metadata and orientation, cap the decoded area before processing."""
    from PIL import Image, ImageOps

    with Image.open(source) as photo:
        if photo.format not in ("PNG", "JPEG", "WEBP") or photo.width * photo.height > 18_000_000:
            raise ValueError("图片必须为 1800 万像素以内的 PNG、JPEG 或 WebP")
        if getattr(photo, "is_animated", False):
            raise ValueError("请使用单张静态照片")
        image = ImageOps.exif_transpose(photo).convert("RGBA")
        image.thumbnail((1536, 1536), Image.Resampling.LANCZOS)
        image.info.clear()
        image.save(destination, format="PNG")
    return {"width": image.width, "height": image.height}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("action", "portrait", "profile", "normalize"))
    parser.add_argument("files", nargs="+", type=Path)
    args = parser.parse_args()
    if args.mode == "normalize":
        result = normalize(*args.files)
    elif args.mode == "action":
        result = action(args.files[0])
    else:
        result = photos(args.files, material=args.mode == "profile")
    print(json.dumps(result, separators=(",", ":"), allow_nan=False))


if __name__ == "__main__":
    main()
