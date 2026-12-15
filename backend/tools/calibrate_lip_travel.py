"""Measure upper and lower lip travel in head coordinates on every decoded frame."""
import csv
import json
import sys
from pathlib import Path

import cv2
import numpy as np
from ..paths import CALIBRATION as STORE
from ..tracking import detector, measure


def landmarks(path):
    cap = cv2.VideoCapture(str(path))
    try:
        with detector(video=True) as model:
            fps = cap.get(cv2.CAP_PROP_FPS)
            if not fps:
                raise ValueError(f'无法读取视频 {path}')
            frame = 0
            while True:
                ok, image = cap.read()
                if not ok:
                    break
                ms = round(1000*frame/fps)
                pose = measure(model, image, ms)
                frame += 1
                if pose and abs(pose['r'][2]) < .45 and abs(pose['r'][5]) < .45:
                    p = np.array(pose['p'])
                    yield [ms, p[25,1], p[35,1], np.linalg.norm(p[10]-p[0])]
                else:
                    yield [ms, np.nan, np.nan, np.nan]
    finally:
        cap.release()

def calibrate(language):
    source = STORE / (language+'.csv')
    with source.open(encoding='utf-8-sig') as stream:
        clips = list(csv.DictReader(stream))
    measurements = []
    cache = STORE / 'landmarks'
    cache.mkdir(exist_ok=True)
    for clip in clips:
        path = STORE / clip['path']
        table = cache / (language+'-'+path.stem+'.csv')
        if not table.exists():
            values = list(landmarks(path))
            if not values:
                continue
            np.savetxt(table, values, delimiter=',', header='ms,upper,lower,width', comments='')
        data = np.loadtxt(table, delimiter=',',skiprows=1,ndmin=2)
        valid = data[np.isfinite(data).all(axis=1)]
        if len(valid)<10:
            continue
        upper,lower,width = valid[:,1:].T
        width = np.median(width)
        gap = (lower-upper)/width
        rest = gap <= np.quantile(gap,.15)
        up = (np.median(upper[rest])-upper)/width
        down = (lower-np.median(lower[rest]))/width
        measurements.append((clip['speaker'],up,down,len(data)))
    speakers = sorted(set(m[0] for m in measurements))
    if len(speakers)<2:
        raise ValueError('需要至少两位独立说话人')
    validation = {speakers[-1]} if len(speakers)<5 else set(speakers[::max(2,len(speakers)//2)])
    if len(validation)==len(speakers):
        validation = {speakers[-1]}
    def frames(held):
        rows = [(u,d) for s,u,d,n in measurements if (s in validation)==held]
        u,d = (np.concatenate(col) for col in zip(*rows))
        mask = (u+d>.065)&(u+d<.60)
        return u[mask],d[mask]
    up,down = frames(False)
    fraction = float(np.clip(np.median(down/(up+down)),.50,.85))
    up,down = frames(True)
    def error(share):
        return float(np.mean(np.abs(down-share*(up+down))))
    print(json.dumps(dict(language=language,clips=len(measurements),speakers=len(speakers),
        frames=sum(m[3] for m in measurements),frontal=sum(len(m[1]) for m in measurements),
        heldSpeakers=sorted(validation),heldOpenFrames=len(up),lowerShare=fraction,
        equalError=error(.5),calibratedError=error(fraction))),flush=True)

if __name__=='__main__':
    for language in sys.argv[1:]:
        calibrate(language)

# Recreate the inputs for node tests/verify-travel.mts from the local speaker holdout.
def export_holdout():
    from ..tracking import track
    out = STORE.parent / '验收' / '真人开口'
    out.mkdir(parents=True,exist_ok=True)
    for language, speakers in [('zh-CN',['060','139','190']),('en-US',['1001','1006']),('yue-HK',['Lo'])]:
        clips = list(csv.DictReader((STORE/(language+'.csv')).read_text(encoding='utf-8-sig').splitlines()))
        for speaker in speakers:
            clip = next(c for c in clips if c['speaker']==speaker)
            motion = track(STORE/clip['path'])
            (out/f'{language}-{speaker}.json').write_text(json.dumps(dict(motion,path=clip['path'])),encoding='utf8')
