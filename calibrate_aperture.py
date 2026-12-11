"""Fit aperture correction against transcript-aligned 20 ms reference poses."""
import csv
import json
import subprocess
import sys

import numpy as np
from calibrate_lip_travel import ROOT, STORE
from mandarin import Pronunciation, aperture_curve

def calibrate(lang):
    voice={'zh-CN':'cmn','en-US':'en-us','yue-HK':'yue'}[lang]
    with (STORE/(lang+'.csv')).open(encoding='utf-8-sig') as f:
        clips=list(csv.DictReader(f))
    speakers=sorted({r['speaker'] for r in clips})
    held={speakers[-1]} if len(speakers)<5 else set(speakers[::max(2,len(speakers)//2)])
    sets=[[],[]]
    for row in clips:
        path=STORE/row['path']
        table=STORE/'landmarks'/(lang+'-'+path.stem+'.csv')
        if not table.exists() or not row['text']:
            continue
        audio_path=STORE/row['audio_path'] if row.get('audio_path') else path
        pcm=subprocess.check_output([str(ROOT/'tools/ffmpeg/ffmpeg.exe'),'-loglevel','error','-i',str(audio_path),'-vn','-ac','1','-ar','16000','-f','s16le','pipe:1'])
        guide=Pronunciation(row['text'],voice,calibrated=False)
        indices=[]
        guide.align(pcm,complete=True,cursors=indices)
        points=np.loadtxt(table,delimiter=',',skiprows=1,ndmin=2)
        points=points[np.isfinite(points).all(axis=1)]
        if len(points)<10:continue
        ms,u,l,w=points.T
        i=np.floor((ms+int(row.get('offset_ms') or 0))/20).astype(int)
        good=i<len(indices)
        actual=np.clip((l-u)/np.median(w),0,.6)[good]
        aligned=np.array(indices)[i[good]]
        active=aligned>=0
        pred=guide.lips[aligned[active],0]
        sets[int(row['speaker'] in held)].extend(zip(pred,actual[active]))
    train,test=map(np.array,sets)
    if len(train)<100 or len(test)<100:return
    def error(data,s,w):
        return np.mean(np.abs(aperture_curve(data[:,0],s,w)-data[:,1]))
    grid=np.arange(.6,1.41,.05)
    _,small,wide=min((error(train,s,w)+.001*(abs(1-s)+abs(1-w)),s,w) for s in grid for w in grid)
    print(json.dumps(dict(lang=lang,small=round(small,2),wide=round(wide,2),frames=len(train)+len(test),
                held=len(test),before=error(test,1,1),after=error(test,small,wide))),flush=True)

if __name__=='__main__':
    for lang in sys.argv[1:]:
        calibrate(lang)
