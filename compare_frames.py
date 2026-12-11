"""Inspect all candidates at matched timestamps and interocular display scale."""
import json
import csv
from argparse import ArgumentParser
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from tracking import ROOT, detector, gap, measure


STORE = ROOT / 'output/口型网格实验'
OUT = STORE / '验收'
LIB = ROOT / 'experiments/口型驱动对比/web'
FONT = ImageFont.truetype('C:/Windows/Fonts/msyh.ttc', 19)


def sample_times(reference):
    track = json.loads((STORE / reference / 'track.json').read_text())
    observations = [(t, gap(np.array(f['p']))) for t, f in zip(track['times'], track['frames']) if f]
    times, sizes = np.array(observations).T
    return [times[np.argmin(abs(sizes-q))] for q in np.quantile(sizes, [.08, .40, .75, .97])]


def patch(image, x, y, halfwidth, halfheight, size):
    rect = (x-halfwidth, y-halfheight, x+halfwidth, y+halfheight)
    return image.transform(size, Image.Transform.EXTENT, rect, Image.Resampling.BICUBIC)


def sheet(model, recordings, times, title, filename):
    sheet = Image.new('RGB', (184 + len(times)*204, 80 + len(recordings)*214), '#f4f4f2')
    pen = ImageDraw.Draw(sheet)
    pen.text((12, 9), title, font=FONT, fill='#183d36')
    for col,t in enumerate(times):
        pen.text((194+col*204, 47), f'{t/1000:.2f} s', font=FONT, fill='#485454')
    for row,(label,path) in enumerate(recordings):
        capture = cv2.VideoCapture(str(path))
        y = 80 + row*214
        pen.text((10,y+70), label, font=FONT, fill='#183d36')
        try:
            for col,t in enumerate(times):
                capture.set(cv2.CAP_PROP_POS_MSEC, float(t))
                ok, frame = capture.read()
                if not ok:
                    raise ValueError(f'{path.name} @ {t} ms')
                pose = measure(model,frame)
                if not pose:
                    pen.text((192+col*204,y+55),'未检出',font=FONT,fill='#485454')
                    continue
                h,w = frame.shape[:2]
                eye = pose['scale'] * w
                x, cy = np.array(pose['origin'])*[w,h]
                projected = np.array(pose['p']) @ np.array(pose['r']).reshape(3,3).T
                mx, my = np.mean(projected[[0,10],:2],axis=0)*eye+[x,cy]
                image = Image.fromarray(cv2.cvtColor(frame,cv2.COLOR_BGR2RGB))
                head = patch(image,x,cy-.03*eye,1.95*eye,1.51*eye,(200,155))
                mouth = patch(image,mx,my,.55*eye,.145*eye,(200,53))
                sheet.paste(head,(184+col*204,y))
                sheet.paste(mouth,(184+col*204,y+157))
        finally:
            capture.release()
    sheet.save(OUT / filename)


def revision_sheet(model, before):
    with (OUT/'阿央逐帧测量.csv').open(encoding='utf-8-sig') as f:
        rows=list(csv.DictReader(f))
    worst=int(max(rows,key=lambda row:float(row['gap_error']))['frame'])
    indices=list(dict.fromkeys([96,25,53,140,worst]))
    image=Image.new('RGB',(124+200*len(indices),50+90*3),'#eff4f2')
    pen=ImageDraw.Draw(image)
    for j,name in enumerate(['参考原片','修改前','本次成片']):
        pen.text((14,71+90*j),name,font=FONT,fill='#183d36')
    for j,(video,panel) in enumerate([(OUT,0),(before,3),(OUT,3)]):
        cap=cv2.VideoCapture(str(video/'阿央逐帧四路对照.mp4'))
        try:
            for c,i in enumerate(indices):
                cap.set(cv2.CAP_PROP_POS_FRAMES,i)
                ok,frame=cap.read()
                if not ok:raise ValueError(f'缺少第 {i} 帧')
                face=np.ascontiguousarray(np.split(frame[36:],4,axis=1)[panel])
                pose=measure(model,face)
                if not pose:raise ValueError(f'第 {i} 帧未检出人脸')
                h,w=face.shape[:2]
                eye=pose['scale']*w
                corners=np.array(pose['p'])[[0,10]] @ np.array(pose['r']).reshape(3,3).T
                x,y=corners[:,:2].mean(axis=0)*eye+np.array(pose['origin'])*[w,h]
                photo=Image.fromarray(cv2.cvtColor(face,cv2.COLOR_BGR2RGB))
                image.paste(patch(photo,x,y,eye*.58,eye*.24,(196,82)),(124+200*c,50+90*j))
                if j==0:pen.text((124+200*c,13),f'#{i:03d} · {i*.04:.2f} s',font=FONT,fill='#183d36')
        finally:
            cap.release()
    image.save(OUT/'同帧唇部-参考与优化前后.jpg',quality=96)


if __name__ == '__main__':
    parser=ArgumentParser()
    parser.add_argument('--before',type=Path,help='存放修改前四路录屏的目录')
    args=parser.parse_args()
    with detector() as m:
        if args.before:
            revision_sheet(m,args.before)
        sheet(m, [('阿央实验',OUT/'阿央-网格驱动-同声实录.mp4'),
                  ('DH_live_mini 2.0',LIB/'dh-mini.mp4'),('Wav2Lip + GAN',LIB/'gan.mp4'),
                  ('Wav2Lip',LIB/'wav.mp4'),('MuseTalk 1.5',LIB/'muse.mp4'),('LatentSync 1.5',LIB/'latent.mp4')],
              sample_times('demo'),'同一录音 · 同一时刻 · 按眼间距统一显示比例','阿央与五种驱动-同声对照.png')
        sheet(m,[('星云 Test3',STORE/'xingyun/clip.mp4'),
                 ('阿央实验',OUT/'星云驱动阿央-同帧实录.mp4')],
              sample_times('xingyun'),'星云与阿央 · 同一条说话轨迹','星云与阿央-整头唇部.png')
