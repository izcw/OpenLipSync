from pathlib import Path
from tempfile import TemporaryDirectory
import hashlib
import base64
import asyncio
import json
import os
import subprocess
import sys
import threading
from functools import lru_cache
import uuid

import io
import wave
from typing import Annotated, Literal

Language=Literal["zh-CN","en-US","yue-HK"]
VOICES={"zh-CN":("cmn","Chinese (Mandarin)_Warm_Girl","Chinese"),"en-US":("en-us","English_expressive_narrator","English"),"yue-HK":("yue","Cantonese_GentleLady","Chinese,Yue")}

import cv2
import numpy as np
import requests
from fastapi import FastAPI, File, Header, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .tracking import actor_region, find_actor_region, detector, measure, predict, track, train_speech
from .phonetics import american, cantonese
from .phonetics.mandarin import Pronunciation, gesture, lip_goal, REST_LIPS

from .face_mesh import MESH_FILE
from .media import ff, synchronized_audio
from .paths import BRIDGE, LIB, POSES, PROJECT_ROOT, STORE, WEB, WORKSPACE

STORE.mkdir(parents=True, exist_ok=True)
PORT = 18779
KEY = os.environ.pop('MINIMAX_API_KEY','')
LOCK = threading.Lock()
SPEECH_LOCK = threading.Lock()
MESH_LOCK = threading.Lock()
app = FastAPI(version="1.0.0",docs_url=None,redoc_url=None)
app.add_middleware(TrustedHostMiddleware,allowed_hosts=['localhost','127.0.0.1'])
BASELINES = {name: LIB/(name+'.mp4') for name in ['dh-mini','gan','wav','muse']}
BASELINES['latent'] = LIB/'latent.mp4'
BASELINES['xingyun'] = WORKSPACE/'output/数字人调试/原唇纹理对照/星云与阿央-整头说话对比.mp4'


@app.middleware('http')
async def local_posts(request:Request,call_next):
    if request.method=='POST' and (request.headers.get('sec-fetch-site')=='cross-site' or
        request.headers.get('origin') not in (None,'http://127.0.0.1:18779','http://localhost:18779')):
        return JSONResponse({'detail':'仅接受实验页面的请求'},403)
    return await call_next(request)


def bundle(folder, src, audio=None, *, actor=False):
    args=['-i',src]
    if audio:
        args+=['-i',audio]
    args+=['-map','0:v:0','-map',('1' if audio else '0')+':a:0?',
           '-t','181','-vf',"scale='min(1280,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1",
           '-fps_mode','vfr','-c:v','libx264','-threads','2','-preset','veryfast','-crf','17',
           '-pix_fmt','yuv420p','-c:a','aac','-movflags','+faststart',folder/'clip.mp4']
    ff(args)
    clip=folder/'clip.mp4'
    region=find_actor_region(clip) if actor else None
    data=track(clip, region, mesh_path=None if actor else folder/MESH_FILE)
    if actor:
        return data,region
    try:
        pcm=ff(['-i',folder/'clip.mp4','-vn','-ar','16000','-ac','1','-f','s16le','pipe:1'])
    except ValueError:
        pcm=b''
    pcm = synchronized_audio(clip, data, pcm)
    (folder/'audio.pcm').write_bytes(pcm)
    data['hasAudio']=bool(len(pcm)>3200 and np.frombuffer(pcm,dtype='<i2').std()>10)
    (folder/'track.json').write_text(json.dumps(data,separators=(',',':')),encoding='utf8')
    # Speech fits are prepared only for the curated examples.


FIT_NAME = 'speech-fit-v2.npz'
MOTION_VERSION = 2


def save_fit(folder, reference, pcm):
    audio = synchronized_audio(folder / 'clip.mp4', reference, pcm)
    params = train_speech(reference, audio)
    tmp = folder / ('fit-' + uuid.uuid4().hex + '.npz')
    try:
        np.savez(tmp, **params)
        tmp.replace(folder / FIT_NAME)
    finally:
        tmp.unlink(missing_ok=True)


def profile(folder, paths, poses=None, region=None):
    samples=[]
    with detector() as model:
        for path in paths:
            img=cv2.imdecode(np.fromfile(str(path),np.uint8),cv2.IMREAD_COLOR)
            if img is None:
                raise ValueError('图片无法解码。')
            h,w=img.shape[:2]
            ratio=min(1,800/max(h,w))
            img=cv2.resize(img,(round(w*ratio),round(h*ratio)),interpolation=cv2.INTER_AREA)
            pose=poses[len(samples)] if poses else measure(model,img,include_nose=not samples)
            if poses and not samples:
                face=measure(model,actor_region(img,region),include_nose=True)
                if face:pose={**pose,'nasalSurface':face['nasalSurface']}
            if not pose:
                raise ValueError(f'第 {len(samples)+1} 张图片未检测到清晰人脸。')
            name=f'sample-{len(samples)}.jpg'
            cv2.imencode('.jpg',img,[cv2.IMWRITE_JPEG_QUALITY,96])[1].tofile(str(folder/name))
            samples.append(dict(file=name,width=img.shape[1],height=img.shape[0],**pose))
    (folder/'profile.json').write_text(json.dumps(samples,separators=(',',':')),encoding='utf8')


def initialize():
    def star_capture(folder):
        # The archive puts Xingyun on the left and an earlier local render on the right.
        # This capture contains no comparable reference audio.
        source=folder/'xingyun.mp4'
        ff(['-i',BASELINES['xingyun'],'-vf','crop=320:342:0:46','-an','-c:v','libx264','-crf','15',source])
        bundle(folder,source)
        source.unlink()
    with LOCK:
        for name,fn in [('ayang',lambda d:profile(d,sorted(POSES.glob('*.png')))),
                        ('action',lambda d:bundle(d,LIB/'original.mp4')),
                        ('xingyun',star_capture),
                        ('demo',lambda d:bundle(d,LIB/'gan.mp4',LIB/'reply-audio.mp3'))]:
            if not (STORE/name).exists():
                with TemporaryDirectory(dir=STORE) as temp:
                    staging=Path(temp)/name
                    staging.mkdir()
                    fn(staging)
                    staging.rename(STORE/name)


def resource(key):
    if key not in ('ayang','demo','action','xingyun') and (len(key)!=32 or any(c not in '0123456789abcdef' for c in key)):
        raise HTTPException(404)
    return STORE/key


def save_reference_tongue(path, motion, poses, text, source):
    if not poses:
        raise ValueError('原声中未找到可对齐的发音。')
    for ms, frame in zip(motion['times'],motion['frames'],strict=True):
        if frame:
            frame['tongue']=poses[min(len(poses)-1,round(ms/20))]
    motion.update(tongueSource=source,transcript=text)
    tmp=path.with_suffix('.tongue.tmp')
    tmp.write_text(json.dumps(motion,separators=(',',':')),encoding='utf8')
    tmp.replace(path)


# Legacy clips have only lip tracks. Generate their overlay on first use,
# independently of the speech and upload locks. Keep user corrections intact.
@app.get('/data/{key}/face-mesh.bin')
def reference_mesh(key: str):
    folder = resource(key)
    clip = folder/'clip.mp4'
    mesh = folder/MESH_FILE
    if not clip.is_file() or not (folder/'track.json').is_file() or (folder/'profile.json').is_file():
        raise HTTPException(404, '没有可用的参考视频。')

    def current():
        return mesh.is_file() and mesh.stat().st_mtime_ns >= clip.stat().st_mtime_ns

    if not current():
        with MESH_LOCK:
            if not current():
                try:
                    track(clip, mesh_path=mesh)
                except (ValueError, OSError, cv2.error) as exc:
                    raise HTTPException(422, '面部网格提取失败，请检查参考视频。') from exc
    return FileResponse(mesh, media_type='application/octet-stream', headers={'Cache-Control': 'private, no-cache'})


@app.get('/data/{key}/{name}')
def data(key:str,name:str):
    allowed=name in ('actor.webm','clip.mp4','track.json','profile.json','speech.mp3') or (
        name.startswith('sample-') and name.endswith('.jpg') and name[7:-4].isdigit())
    path=resource(key)/name
    if not allowed or not path.is_file():
        raise HTTPException(404)
    clip=path.parent/'clip.mp4'
    if name=='profile.json':
        with LOCK:
            samples=json.loads(path.read_bytes())
            if samples and 'nasalSurface' not in samples[0]:
                photo=cv2.imdecode(np.fromfile(str(path.parent/'sample-0.jpg'),np.uint8),cv2.IMREAD_COLOR)
                if photo is not None:
                    with detector() as model:
                        pose=measure(model,photo,include_nose=True)
                    if pose:
                        samples[0]['nasalSurface']=pose['nasalSurface']
                        temp=path.with_suffix('.nose.tmp')
                        temp.write_text(json.dumps(samples,separators=(',',':')),encoding='utf8')
                        temp.replace(path)
    if name=='track.json' and clip.is_file():
        with LOCK:
            saved=json.loads(path.read_bytes())
            if saved.get('perioralVersion',0)<2:
                measured=track(clip, mesh_path=path.parent/MESH_FILE)
                at_time=dict(zip(measured['times'],measured['frames']))
                for t,frame in zip(saved['times'],saved['frames']):
                    pose=at_time.get(t)
                    if frame and pose:
                        frame['tissue']=pose['tissue']
                        if 'expression' in pose:
                            frame['expression']=pose['expression']
                saved['perioralVersion']=2
                temp=path.with_suffix('.perioral.tmp')
                temp.write_text(json.dumps(saved,separators=(',',':')),encoding='utf8')
                temp.replace(path)
            if saved.get('hasAudio') and not saved.get('tongueSource') and (path.parent/'audio.pcm').is_file():
                try:
                    run=subprocess.run([sys.executable,'-X','utf8','-m','backend.reference_audio',str(path.parent/'audio.pcm')],
                                       cwd=PROJECT_ROOT,capture_output=True,timeout=180,check=True)
                    result=json.loads(run.stdout)
                    save_reference_tongue(path,saved,result['poses'],result['text'],'asr' if result['text'] else 'no-speech')
                except (subprocess.SubprocessError,ValueError,OSError):
                    # Keep a video usable when the local recognizer is unavailable.
                    return JSONResponse(dict(saved,tongueSource='unavailable'))
    return FileResponse(path)


@app.get('/baseline/{name}')
def baseline(name:str):
    path=STORE/'xingyun/clip.mp4' if name=='xingyun' else BASELINES.get(name)
    if not path or not path.is_file():
        raise HTTPException(404)
    return FileResponse(path,media_type='video/mp4')


@app.get('/api/tongue-poses')
def tongue_poses():
    return {key:gesture(phone) for key,phone in [('s','s'),('sh','s.'),('x','ɕ'),('g','k'),
        ('l','l'),('j','tɕ'),('i','i'),('apical','i.'),('rest',''),('a','ɑ'),('o','o'),
        ('u','u'),('ü','y'),('e','o-'),('n','n'),('ng','ŋ'),('z','ts'),('zh','ts.')]}


@app.get('/api/tongue-examples')
@lru_cache(maxsize=1)
def tongue_examples():
    examples={}
    for key,text in [('l','勒'),('j','基'),('sh','诗')]:
        guide=Pronunciation(text)
        # Include the onset and release, trim the synthesizer's trailing pause.
        samples=guide.poses[:guide.end+3].tolist()
        examples[key]=[gesture(''),*samples,gesture('')]
    return examples


INITIALS=dict(zip('b p m f d t n l g k h j q x zh ch sh r z c s'.split(),'八坡摸发搭他拿勒哥科喝基七西知吃诗日资词思'))
FINALS=dict(zip('a o e i u ü ê er ai ei ao ou ia ie ua uo üe iao iou uai uei an en in ün ang eng ing ong ian uan üan uen iang uang ueng iong'.split(),
                '啊喔鹅衣乌迂欸儿爱诶熬欧呀耶蛙窝约腰优歪威安恩因晕昂亨英东烟弯冤温央汪翁雍'))
FINALS.update({'-i（前）':'资','-i（后）':'知'})

def articulation_hint(key):
    if key in INITIALS:
        groups=[
            (('b','p','m'),'先合双唇。b、p 开唇释放，p 送气较强；m 持闭时气流经鼻腔。'),
            (('f',),'下唇微向内收，让上门齿轻触下唇内缘，留窄缝。'),
            (('d','t','n','l'),'舌尖抵上齿龈。d、t 解除闭塞，n 经鼻腔通气，l 保持舌尖接触、放松舌的两侧。'),
            (('g','k','h'),'舌面后部靠近软腭。g、k 先闭塞再释放，h 保留摩擦所需的狭缝。'),
            (('j','q','x'),'舌尖靠下齿背，舌面前部抬向硬腭。j、q 由接触转成窄缝，x 保持窄缝。'),
            (('zh','ch','sh','r'),'舌尖向后上方抬起。zh、ch 先阻再放，sh、r 保留窄缝。'),
            (('z','c','s'),'舌尖靠近上齿背。z、c 先闭塞再形成窄缝，s 保持窄缝。')]
        return next(note for keys,note in groups if key in keys)
    vowels={
        'a':'下颌下降，双唇自然打开，舌位低。','o':'双唇收圆，舌面后部抬起，稳住单元音。',
        'e':'嘴角自然舒展，舌位靠后、半高。','i':'开口窄，嘴角横展，舌尖靠下齿背，舌面前部抬高。',
        'u':'双唇向前聚成小圆孔，舌面后部抬高。','ü':'舌位接近 i，维持舌面前高并收圆双唇。',
        'ê':'唇形自然展开，舌面前部半低。','er':'自然开口，舌尖上卷或舌体收拢，形成卷舌色彩。',
        '-i（前）':'延续 z、c、s 的舌尖前部位置，放松阻碍并发声。','-i（后）':'延续翘舌声母的舌尖后部位置，放松阻碍并发声。'}
    if key in vowels:
        return vowels[key]
    if key.endswith('ng'):
        return '从前面的元音滑入鼻韵尾。舌面后部抬向软腭，双唇随前一个元音渐收。'
    if key.endswith('n'):
        return '从前面的元音滑入鼻韵尾。舌尖接向上齿龈，舌面后部保持放松。'
    return '依次滑过韵头、韵腹或韵尾，主元音占时较长。唇形与舌位在各目标之间连续移动。'

@app.get('/api/articulation')
def articulation_list(language:Language="zh-CN"):
    if language=="yue-HK":
        return cantonese.GROUPS
    if language=="en-US":
        return american.GROUPS
    return {'声母例字':INITIALS,'韵母例字':FINALS}

@app.get('/api/presenter-reference')
def presenter_reference():
    manifest=STORE/'播音校准.json'
    if manifest.is_file():
        sample=json.loads(manifest.read_text(encoding='utf8'))
        folder=resource(sample['reference'])
        if all((folder/name).is_file() for name in ('track.json','clip.mp4')) and any(
                (folder/name).is_file() for name in (FIT_NAME, 'speech-fit.npz')):
            return sample
    return {}

@app.get('/api/articulation/{key}')
@lru_cache(maxsize=160)
def articulation(key:str,language:Language="zh-CN"):
    english=language=="en-US"
    char=next((g[key] for g in american.GROUPS.values() if key in g),None) if english else INITIALS.get(key) or FINALS.get(key)
    if language=='yue-HK':
        char=next((group[key] for group in cantonese.GROUPS.values() if key in group),None)
    if not char:
        raise HTTPException(404)
    voice="en-us" if english else "cmn-eh" if key=='ê' else "cmn"
    guide=Pronunciation(char,"yue" if language=="yue-HK" else voice)
    audio=io.BytesIO()
    with wave.open(audio,'wb') as wav:
        wav.setparams((1,2,guide.rate,0,'NONE',''))
        wav.writeframes(guide.pcm)
    return {'hint':cantonese.hint(key) if language=='yue-HK' else american.HINTS.get(key,'') if english else articulation_hint(key),
            'audio':'data:audio/wav;base64,'+base64.b64encode(audio.getvalue()).decode('ascii'),
            'tongue':guide.poses.tolist(), 'lips':guide.lips.tolist(),
            'stepMs':20, 'landmarks':guide.landmarks}


def actor_profile(folder, src, webm):
    motion,region=bundle(folder,src,actor=True)
    valid=[]
    for index,f in enumerate(motion['frames']):
        if f:
            p=np.asarray(f['p'])
            gap=np.linalg.norm(p[25]-p[35])/max(.001,np.linalg.norm(p[0]-p[10]))
            valid.append((gap,index))
    if len(valid)<2 or motion['coverage']<.8:
        raise ValueError('请使用单人正脸清晰、连续可见的人物视频。')
    if motion['times'][-1]>180000:
        raise ValueError('人物视频请控制在 3 分钟以内。')
    valid.sort()
    picks=[valid[i][1] for i in np.linspace(0,len(valid)-1,min(10,len(valid)),dtype=int)]
    cap=cv2.VideoCapture(str(folder/'clip.mp4'))
    try:
        paths=[]
        for i,index in enumerate(picks):
            cap.set(cv2.CAP_PROP_POS_FRAMES,index)
            ok,frame=cap.read()
            if not ok:raise ValueError('人物视频取帧失败。')
            path=src.parent/f'pose-{i}.png'
            cv2.imencode('.png',frame)[1].tofile(str(path))
            paths.append(path)
    finally:
        cap.release()
    profile(folder,paths,[motion['frames'][i] for i in picks],region)
    if webm:
        # Keep the original alpha plane. H.264 above is for landmark analysis only.
        src.rename(folder/'actor.webm')
    motion['actorFile']='actor.webm' if webm else 'clip.mp4'
    (folder/'track.json').write_text(json.dumps(motion,separators=(',',':')),encoding='utf8')


def ingest(files, is_video, *, actor=False, webm=False):
    if not files or (not is_video and not 1<=len(files)<=20):
        raise HTTPException(400,'请选择 1 至 20 张形象照片，第一张为闭口正面照。')
    try:
        with TemporaryDirectory(dir=STORE) as tmp:
            folder=Path(tmp)
            paths=[]
            digest=hashlib.sha256(b'actor-webm-v1' if webm else b'actor-video-v1' if actor else b'video-v2-60hz' if is_video else b'profile-v1')
            total=0
            for i,upload in enumerate(files):
                path=folder/f'input-{i}'
                piece=hashlib.sha256()
                with path.open('wb') as out:
                    while chunk:=upload.file.read(1024**2):
                        total+=len(chunk)
                        if total>150*1024**2:
                            raise HTTPException(413,'素材总大小超过 150 MB。')
                        piece.update(chunk)
                        out.write(chunk)
                paths.append(path)
                digest.update(piece.digest())
            key=digest.hexdigest()[:32]
            with LOCK:
                if not (STORE/key).exists():
                    stage=folder/'processed'
                    stage.mkdir()
                    if actor:
                        actor_profile(stage,paths[0],webm)
                    elif is_video:
                        bundle(stage,paths[0])
                    else:
                        profile(stage,paths)
                    stage.rename(STORE/key)
            return {'id':key}
    except (ValueError,cv2.error,subprocess.TimeoutExpired) as e:
        raise HTTPException(422,str(e) if isinstance(e,ValueError) else '素材处理失败或超时。') from e


@app.post('/api/reference')
def reference(file:UploadFile=File()):
    return ingest([file],True)


@app.post('/api/profile')
def train(files:list[UploadFile]=File()):
    videos=[f for f in files if (f.content_type or '').startswith('video/') or
            Path(f.filename or '').suffix.lower() in ('.webm','.mp4','.mov','.m4v','.avi','.mkv','.wmv')]
    if videos:
        if len(files)!=1:raise HTTPException(400,'一次请选择一个人物视频，或单独上传照片组。')
        webm=(videos[0].filename or '').lower().endswith('.webm') or videos[0].content_type=='video/webm'
        return ingest(files,True,actor=True,webm=webm)
    return ingest(files,False)


class Speech(BaseModel):
    text:str=Field(min_length=1,max_length=200)
    reference:str='demo'
    language:Language='zh-CN'


class ReferenceTranscript(BaseModel):
    text:str=Field(min_length=1,max_length=2400)
    reference:str='demo'
    language:Language='zh-CN'


@app.post('/api/reference-tongue')
def reference_tongue(body:ReferenceTranscript):
    folder=resource(body.reference)
    path=folder/'audio.pcm'
    if not path.is_file() or not body.text.strip():
        raise HTTPException(400,'请选择有声视频并填写原声台词。')
    pcm=path.read_bytes()
    if len(pcm)<3200 or np.frombuffer(pcm,dtype='<i2').std()<=10:
        raise HTTPException(400,'这段参考视频没有可供对齐的原声。')
    text=body.text.strip()
    poses=Pronunciation(text,VOICES[body.language][0]).align(pcm,complete=True)
    with LOCK:
        motion=folder/'track.json'
        save_reference_tongue(motion,json.loads(motion.read_bytes()),poses,text,'transcript')
    return {'stepMs':20,'poses':poses}


def _version(path):
    stat = path.stat()
    return stat.st_size, stat.st_mtime_ns


@lru_cache(maxsize=6)
def _read_fit(folder, versions):
    # Cache only the immutable fit, never a transcript, PCM or a live alignment.
    # The filenames can stay the same when a speaker is recalibrated.
    reference = json.loads((folder / 'track.json').read_bytes())
    if not reference.get('hasAudio') or sum(f is not None for f in reference['frames']) < 12:
        raise HTTPException(400, '当前参考缺少有效语音或人脸帧。')
    path = folder / FIT_NAME
    legacy = folder / 'speech-fit.npz'
    # Preserve existing fits and audio files. Import-only archives can still
    # use a six-feature fit even when the original clip is unavailable.
    if not (folder / 'clip.mp4').is_file() and legacy.is_file() and not path.is_file():
        path = legacy
    else:
        newest = max(version[1] for version in versions[:-1] if version is not None)
        with LOCK:
            if not path.is_file() or path.stat().st_mtime_ns < newest:
                save_fit(folder, reference, (folder / 'audio.pcm').read_bytes())
    with np.load(path, allow_pickle=False) as data:
        fit = dict(data)
    for value in fit.values():
        value.flags.writeable = False
    return fit


def speech_fit(folder):
    try:
        fit, clip = folder / FIT_NAME, folder / 'clip.mp4'
        if not clip.is_file() and not fit.is_file():
            fit = folder / 'speech-fit.npz'
        return _read_fit(folder, (_version(folder / 'track.json'), _version(folder / 'audio.pcm'),
                                  _version(clip) if clip.is_file() else None,
                                  _version(fit) if fit.is_file() else None))
    except FileNotFoundError as exc:
        raise HTTPException(400, '请先选择有声参考视频。') from exc
    except ValueError as exc:
        raise HTTPException(422, '有声参考中的有效唇形不足。') from exc


# Browser overrides belong only to the current request. Keep secrets out of
# the JSON model, public cache identifiers and the shared process environment.
Authorization = Annotated[str | None, Header()]


def speech_key(authorization: str | None) -> str:
    if authorization is None:
        return KEY
    scheme, _, token = authorization.partition(' ')
    if scheme.lower() != 'bearer' or not token or any(not 33 <= ord(c) <= 126 for c in token):
        raise HTTPException(400, '请检查 MiniMax API Key 格式。')
    return token


@app.post('/api/speech')
def speech(body: Speech, authorization: Authorization = None):
    api_key = speech_key(authorization)
    folder=resource(body.reference)
    text=body.text.strip()
    if not text:
        raise HTTPException(400,'试读内容为空。')
    identity='\0'.join(['speech-2.8-turbo','Warm_Girl','rig-lstm-language-v4',body.language,body.reference,text])
    key=hashlib.sha256(identity.encode()).hexdigest()[:32]
    with SPEECH_LOCK:
        cached=STORE/key/'track.json'
        if cached.exists():
            motion=json.loads(cached.read_text(encoding='utf8'))
            refresh = motion.get('motionVersion') != MOTION_VERSION
            if refresh or motion.get('tongueVersion') != 6:
                pcm=ff(['-i',cached.parent/'speech.mp3','-ar','16000','-ac','1','-f','s16le','pipe:1'])
                if refresh:
                    # Reuse the exact original waveform, without another TTS call.
                    motion = predict(pcm, speech_fit(folder), 20)
                align_tongue(motion,Pronunciation(text,VOICES[body.language][0]),pcm)
                temp=cached.with_suffix('.tongue.tmp')
                temp.write_text(json.dumps(motion,separators=(',',':')),encoding='utf8')
                temp.replace(cached)
            return {'id':key}
        return synthesize(speech_fit(folder),text,key,body.language,api_key)


def align_tongue(motion,pronunciation,pcm):
    align_speech_frames(motion['frames'],pronunciation,pcm,complete=True)
    motion['tongueVersion']=6
    motion['motionVersion'] = MOTION_VERSION


def align_speech_frames(frames,pronunciation,pcm,*,complete=False):
    cursors=[]
    tongues=pronunciation.align(pcm,complete=complete,cursors=cursors)
    for frame,tongue,index in zip(frames,tongues,cursors,strict=True):
        frame['tongue']=tongue
        frame['language']=pronunciation.locale
        if index>=0:
            frame['guideLips']=pronunciation.lips[index].tolist()
            frame['guideGap']=frame['guideLips'][0]


def synthesize(fitted, text, key, language, api_key):
    if not api_key:
        raise HTTPException(503,'请在「音频驱动」中保存 MiniMax API Key，或配置服务端凭据。')
    try:
        phonetics,voice,boost=VOICES[language]
        pronunciation=Pronunciation(text,phonetics)
        response=requests.post('https://api.minimax.cn/v1/t2a_v2',
            headers={'Authorization':'Bearer '+api_key},
            json={'model':'speech-2.8-turbo','text':text,'stream':False,
                  'voice_setting':{'voice_id':voice},'language_boost':boost,
                  'audio_setting':{'format':'mp3','sample_rate':32000,'channel':1}},timeout=75)
        response.raise_for_status()
        payload=response.json()
        status=payload.get('base_resp',{}).get('status_code',0)
        if status:
            raise HTTPException(502,f'MiniMax 返回错误代码 {status}。')
        audio=bytes.fromhex(payload['data']['audio'])
        with TemporaryDirectory(dir=STORE) as tmp:
            stage=Path(tmp)/'result'
            stage.mkdir()
            (stage/'speech.mp3').write_bytes(audio)
            pcm=ff(['-i',stage/'speech.mp3','-ar','16000','-ac','1','-f','s16le','pipe:1'])
            motion=predict(pcm,fitted,20)
            align_tongue(motion,pronunciation,pcm)
            (stage/'track.json').write_text(json.dumps(motion,separators=(',',':')))
            stage.rename(STORE/key)
        return {'id':key}
    except (FileNotFoundError,subprocess.CalledProcessError) as e:
        raise HTTPException(503,'普通话音素词典加载失败，请检查实验依赖。') from e
    except (requests.RequestException,ValueError,KeyError,subprocess.TimeoutExpired) as e:
        raise HTTPException(502,'语音合成或解码失败，请检查网络、额度和凭据。') from e


# 16 kHz, mono PCM16. The LSTM needs two seconds of history and 240 ms
# of lookahead. Packet boundaries never change its 40 ms phase.
PCM_FRAME = 640  # 20 ms
HISTORY = PCM_FRAME * 100
LOOKAHEAD = PCM_FRAME * 12


def predict_packet(window, offset, count, fitted, guide):
    motion = predict(window, fitted, 20, frame_start=offset // PCM_FRAME,
                     frame_count=(count + PCM_FRAME - 1) // PCM_FRAME)
    frames = motion['frames']
    align_speech_frames(frames, guide, window[offset:offset+count])
    return frames


async def audio_blocks(reader, fitted, guide):
    pcm = bytearray()
    # Dropped bytes precede this buffer. Keep offsets on the same global
    # 16 kHz clock after discarding history outside the acoustic window.
    dropped = 0
    sent = 0
    while True:
        raw = await asyncio.wait_for(reader.readline(), 30)
        if not raw:
            raise ValueError('音频流提前结束。')
        event = json.loads(raw)
        if 'error' in event:
            raise ValueError('MiniMax 流式语音请求失败。')
        pcm.extend(base64.b64decode(event.get('pcm', ''), validate=True))
        done = event.get('done')
        if done and len(pcm) % 2:
            raise ValueError('音频样本不完整。')
        # Start at 80 ms when data is scarce. Coalesce faster producers into
        # 240 ms blocks to amortize inference without delaying a ready onset.
        while sent < len(pcm):
            available = len(pcm) - sent
            if not done:
                available -= LOOKAHEAD
                if available < PCM_FRAME * (4 if not sent else 6):
                    break
                available -= available % (2 * PCM_FRAME)
            count = min(available, PCM_FRAME * (6 if not sent else 12))
            end = sent + count
            start = max(0, sent - HISTORY)
            window = bytes(pcm[start:end + LOOKAHEAD])
            frames = await asyncio.to_thread(predict_packet, window, sent - start, count, fitted, guide)
            yield {'start': (dropped + sent) // 2, 'pcm': base64.b64encode(pcm[sent:end]).decode(),
                   'stepMs': 20, 'frames': frames}
            sent = end
        if sent > HISTORY:
            trim = sent - HISTORY
            del pcm[:trim]
            dropped += trim
            sent -= trim
        if done:
            if not sent:
                raise ValueError('语音服务返回空音频。')
            yield {'done': True}
            return


async def open_bridge(language, api_key):
    return await asyncio.create_subprocess_exec(
        'node', str(BRIDGE),
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
        env={**os.environ, 'MINIMAX_API_KEY': api_key, 'RIG_VOICE': VOICES[language][1],
             'RIG_BOOST': VOICES[language][2]},
        creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0), limit=8 * 1024 * 1024)


async def stream_packets(text, language, fitted, api_key):
    def line(data):
        return json.dumps(data, separators=(',', ':')) + '\n'

    proc = None
    # Start the dictionary and the authenticated handshake in parallel. Only
    # submit text once both preparations succeed.
    pending = asyncio.create_task(asyncio.to_thread(Pronunciation, text, VOICES[language][0]))
    try:
        proc = await open_bridge(language, api_key)
        guide = await pending
        proc.stdin.write(line({'text': text}).encode())
        await proc.stdin.drain()
        yield line({'neutral': fitted['neutral'].tolist()})
        async for packet in audio_blocks(proc.stdout, fitted, guide):
            yield line(packet)
    except (FileNotFoundError, subprocess.SubprocessError):
        yield line({'error': '发音词典或语音桥接程序加载失败，请检查实验依赖。'})
    except (ValueError, OSError, TimeoutError) as exc:
        yield line({'error': str(exc) if isinstance(exc, ValueError) else '语音流连接失败或超时。'})
    finally:
        # A disconnect may cancel every following await. Signal the child first.
        if proc and proc.returncode is None:
            try:
                proc.kill()
            except ProcessLookupError:
                pass
        if not pending.done():
            pending.cancel()
        await asyncio.gather(pending, return_exceptions=True)
        if proc:
            await proc.wait()


@app.post('/api/speech-stream')
async def speech_stream(body: Speech, authorization: Authorization = None):
    api_key = speech_key(authorization)
    folder = resource(body.reference)
    if not api_key:
        raise HTTPException(503, '请在「音频驱动」中保存 MiniMax API Key，或配置服务端凭据。')
    text = body.text.strip()
    if not text:
        raise HTTPException(400, '请输入试读内容并选择有声参考。')
    fitted = await asyncio.to_thread(speech_fit, folder)
    return StreamingResponse(stream_packets(text, body.language, fitted, api_key),
                             media_type='application/x-ndjson',
                             headers={'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no'})


if not (WEB / 'app.js').is_file() or not BRIDGE.is_file():
    raise RuntimeError('请在 OpenLipSync 目录执行 npm ci 和 npm run build:web。')


@app.middleware('http')
async def revalidate_modules(request: Request, call_next):
    response = await call_next(request)
    if request.url.path == '/' or request.url.path.endswith(('.js', '.html', '.css')):
        response.headers['Cache-Control'] = 'no-cache'
    return response


app.mount('/',StaticFiles(directory=WEB,html=True))
