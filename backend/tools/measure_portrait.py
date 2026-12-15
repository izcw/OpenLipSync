"""Re-detect the visible face in each panel of tests/verify-frames.ts output."""
import csv
from argparse import ArgumentParser
from pathlib import Path
from contextlib import ExitStack

import cv2
import numpy as np
from PIL import Image

from ..paths import EVIDENCE as OUT
from ..tracking import detector, measure


def face(pose, width, height):
    points = np.array(pose['p'])
    projected = (points @ np.array(pose['r']).reshape(3, 3).T)[:, :2]
    projected = projected * pose['scale'] * width + np.array(pose['origin']) * [width, height]
    line = projected[10] - projected[0]
    span = np.linalg.norm(line)
    normal = np.array([-line[1], line[0]]) / span
    return ((projected[35] - projected[25]) @ normal / span, span,
            (projected[0] + projected[10]) / 2, np.array(pose['skin']), projected)


def dental_light(panel, points):
    """Median upper aperture brightness relative to adjacent skin on the decoded image."""
    def median(group):
        xy=np.rint(group).astype(int)
        if (xy<0).any() or (xy[:,0]>=panel.shape[1]).any() or (xy[:,1]>=panel.shape[0]).any():
            return np.nan
        return np.median(panel[xy[:,1],xy[:,0]] @ [.08,.70,.22])
    span=np.linalg.norm(points[0]-points[10])
    skin=median(points[3:8]-[0,max(2,.065*span)])
    return median(.82*points[23:28]+.18*points[37:32:-1])/max(1,skin)


def main(directory):
    cap = cv2.VideoCapture(str(directory / '阿央逐帧四路对照.mp4'))
    rows, selected = [], []
    with ExitStack() as stack:
        detectors = [stack.enter_context(detector(True)) for _ in range(3)]
        while True:
            ok, image = cap.read()
            if not ok:
                break
            i = len(rows)
            panels = np.split(image[36:], 4, axis=1)
            height, width = panels[0].shape[:2]
            poses = [measure(m, np.ascontiguousarray(panels[j]), i*40)
                     for m, j in zip(detectors, [0, 2, 3])]
            row = {'frame': i, 'ms': i*40, 'tracked': int(all(poses))}
            if all(poses):
                ref, base, result = [face(p, width, height) for p in poses]
                row.update(ref_gap=ref[0], result_gap=result[0], width_ratio=result[1]/base[1],
                           center_error_px=np.linalg.norm(result[2]-base[2]))
                row['ref_upper_light']=dental_light(panels[0],ref[4])
                row['result_upper_light']=dental_light(panels[3],result[4])
                # Tracking has removed head rotation and uses interocular units.
                for name, f, pose in zip(['ref', 'base', 'result'], [ref, base, result], poses):
                    skin = f[3]
                    points=f[4]
                    tangent=(points[10]-points[0])/f[1]
                    vertical=np.array([-tangent[1],tangent[0]])
                    row[name+'_outer_height_px']=np.ptp(points[:20] @ vertical)
                    row[name+'_width_px']=f[1]
                    row[name+'_chin'] = skin[3, 1] - skin[:2, 1].mean()
                    row[name+'_cheek_span'] = abs(skin[1, 0] - skin[0, 0])
                    row[name+'_corner_lift'] = (np.mean([pose['p'][0][1], pose['p'][10][1]])
                                                - skin[:2, 1].mean())
                row['gap_error'] = abs(result[0]-ref[0])
            rows.append(row)
    if not rows or not all(r['tracked'] for r in rows):
        raise ValueError(f"完整跟踪帧 {sum(r['tracked'] for r in rows)}/{len(rows)}")
    with (directory / '阿央逐帧测量.csv').open('w', newline='', encoding='utf-8-sig') as f:
        writer = csv.DictWriter(f, rows[0].keys())
        writer.writeheader()
        writer.writerows(rows)
    values = lambda key: np.array([r[key] for r in rows])
    gaps, output = values('ref_gap'), values('result_gap')
    for key in ['gap_error', 'center_error_px', 'width_ratio']:
        print(key, np.percentile(values(key), [0, 50, 95, 100]).round(4))
    corr = lambda x,y: np.corrcoef(x,y)[0,1]
    print('gap correlation', corr(gaps, output), 'chin correlation', corr(values('ref_chin'), values('result_chin')))
    for signal in ['cheek_span','corner_lift']:
        print(signal,'correlation',corr(values('ref_'+signal), values('result_'+signal)))
    closed = gaps < .025
    print('close agreement', (output[closed] < .025).sum(), '/', closed.sum())
    for i in dict.fromkeys([int(gaps.argmin()), int(gaps.argmax()), int(values('gap_error').argmax()),
                            int(values('center_error_px').argmax())]):
        cap.set(cv2.CAP_PROP_POS_FRAMES, i)
        ok, image = cap.read()
        if ok:
            selected.append(Image.fromarray(cv2.cvtColor(image, cv2.COLOR_BGR2RGB)))
    cap.release()
    gallery = Image.new('RGB', (1080, len(selected)*325))
    for j, image in enumerate(selected):
        gallery.paste(image.resize((1080,325), Image.Resampling.LANCZOS), (0,j*325))
    gallery.save(directory / '阿央开闭口与最大偏差帧.jpg', quality=94)


if __name__ == '__main__':
    parser=ArgumentParser()
    parser.add_argument('--directory',type=Path,default=OUT)
    main(parser.parse_args().directory)
