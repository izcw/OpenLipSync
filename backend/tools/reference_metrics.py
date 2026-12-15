"""Measure tracked reference videos frame by frame. No face pixels are exported.

Example: python -m backend.tools.reference_metrics path/to/take ... --output metrics.json
Each take must contain clip.mp4 and its matching track.json.
"""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np


def span(points):
    return np.linalg.norm(points[10] - points[0])


def measure(image, frame, neutral_width):
    h, w = image.shape[:2]
    r = np.array(frame['r']).reshape(3, 3)
    p = np.asarray(frame['p'])
    pixels = (p @ r.T)[:, :2] * frame['scale'] * w + np.array(frame['origin']) * [w, h]
    upper, lower = pixels[23:28], pixels[37:32:-1]
    width = span(pixels)
    opening = np.linalg.norm(lower[2] - upper[2])
    # Use head-local coordinates for motion; use image coordinates only to
    # measure the visibility of the two light bands inside the tracked lips.
    result = {
        "yaw": float(np.degrees(np.arctan2(r[0, 2], r[2, 2]))),
        "pitch": float(np.degrees(np.arctan2(r[1, 2], r[2, 2]))),
        "gap": float(max(0, p[35, 1] - p[25, 1]) / neutral_width),
        "width": float(span(p) / neutral_width),
        "lift": float((p[25, 1] + p[35, 1] - p[0, 1] - p[10, 1]) / (2 * neutral_width)),
        "openingPixels": float(opening),
    }
    if width < 16 or opening < 4:
        return result
    vertical = np.array([pixels[0, 1] - pixels[10, 1],
                         pixels[10, 0] - pixels[0, 0]]) / width
    skin = pixels[3:8] - vertical * max(2, .08 * width)
    depth = (np.arange(24) + .5)[:, None, None] / 24
    xy = np.vstack((skin[None], upper + depth * (lower - upper))).astype('float32')
    if xy.min() < 0 or xy[:, :, 0].max() >= w-1 or xy[:, :, 1].max() >= h-1:
        return result
    # This is a brightness/chroma proxy, not ground truth enamel segmentation.
    # Reject lip/tongue red and isolated highlights with a five-column median.
    b, g, red = cv2.remap(image, xy, None, cv2.INTER_LINEAR).astype(float).transpose(2, 0, 1)
    light = .22 * red + .70 * g + .08 * b
    surround = np.median(light[0])
    if surround < 20:
        return result
    pallor = np.clip((.40 - (red - g) / np.maximum(32, red)) / .22, 0, 1)
    evidence = np.clip((light / surround - .42) / .36, 0, 1) * pallor
    strength = np.median(evidence[1:], axis=1)
    result.update(upper=float(strength[:12].sum() / 24),
                  lower=float(strength[12:].sum() / 24),
                  middle=float(np.mean(strength[10:14])))
    return result


def evaluate(folder):
    track = json.loads((folder / 'track.json').read_bytes())
    neutral_width = span(np.asarray(track['neutral']))
    cap = cv2.VideoCapture(str(folder / 'clip.mp4'))
    rows = []
    try:
        for t, frame in zip(track['times'], track['frames'], strict=True):
            ok, image = cap.read()
            if not ok:
                raise ValueError(f"Missing video frame {len(rows)} in {folder.name}")
            row = measure(image, frame, neutral_width) if frame else {}
            rows.append(dict(ms=t, **{k: round(v, 5) for k, v in row.items()}))
        if cap.read()[0]:
            raise ValueError(f"Video is longer than its track in {folder.name}")
    finally:
        cap.release()
    return rows


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('takes', nargs='+', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    results = {take.name: evaluate(take) for take in args.takes}
    for key, rows in results.items():
        print(key, 'frames', len(rows), 'tracked', sum('gap' in r for r in rows),
              'measurable', sum('upper' in r for r in rows),
              'frontal', sum(abs(r.get('yaw', 90)) <= 12 and 'upper' in r for r in rows))
    args.output.parent.mkdir(exist_ok=True, parents=True)
    args.output.write_text(json.dumps(results, separators=(',', ':')), encoding='utf8')
