"""Measure lip contours and separate camera pose from expression."""
import os
import sys
from pathlib import Path

import cv2
import numpy as np

from .face_mesh import save_face_mesh, screen_points
from .paths import EXPERIMENTS
from .speech_pose import articulations


MODELS = Path(os.environ.get('GUIDE_LANDMARK_ASSETS') or (EXPERIMENTS / 'musetalk15'))
sys.path.insert(0, str(MODELS / 'landmark-libs'))
os.environ.setdefault('MPLCONFIGDIR', str(MODELS / 'mpl'))

OUTER = [61,185,40,39,37,0,267,269,270,409,291,375,321,405,314,17,84,181,91,146]
INNER = [78,191,80,81,82,13,312,311,310,415,308,324,318,402,317,14,87,178,88,95]
PERIORAL = [57, 287, 164, 18]  # lateral left/right, philtrum, below lower lip


# FaceLandmarker names use the subject's left/right. Contour 0 (landmark
# 61) is the subject's right, contour 10 (291) is the subject's left.
EXPRESSIONS = ['mouthSmileRight','mouthSmileLeft','mouthFrownRight','mouthFrownLeft',
               'mouthDimpleRight','mouthDimpleLeft','mouthPressRight','mouthPressLeft',
               'mouthPucker','cheekPuff']

def detector(video=False):
    import mediapipe as mp
    vision = mp.tasks.vision
    return vision.FaceLandmarker.create_from_options(vision.FaceLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(model_asset_buffer=(MODELS / 'face_landmarker.task').read_bytes()),
        running_mode=vision.RunningMode.VIDEO if video else vision.RunningMode.IMAGE,
        output_face_blendshapes=video, num_faces=1))


def nasal_surface(face, lips, rotation):
    from scipy.interpolate import LinearNDInterpolator, NearestNDInterpolator
    span = np.linalg.norm(lips[10] - lips[0])
    head = (face[:468] - (lips[0]+lips[10])*.5) @ rotation / span
    top = float(np.clip(-head[197, 1], .63, 1.1))
    rows, cols = 45, 73
    x, y = np.meshgrid(np.linspace(-1, 1, cols), np.linspace(-top, 0, rows))
    depths = LinearNDInterpolator(head[:, :2], head[:, 2])(x, y)
    missing = ~np.isfinite(depths)
    if missing.any():
        depths[missing] = NearestNDInterpolator(head[:, :2], head[:, 2])(x[missing], y[missing])
    return dict(rows=rows, cols=cols, top=round(top, 5), depth=depths.round(5).ravel().tolist())


def measure(model, img, timestamp=None, *, include_nose=False, face_mesh=None):
    import mediapipe as mp
    h, w = img.shape[:2]
    small = cv2.resize(img, (round(w*min(1,960/max(w,h))), round(h*min(1,960/max(w,h)))))
    frame = mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(small, cv2.COLOR_BGR2RGB))
    result = model.detect(frame) if timestamp is None else model.detect_for_video(frame,timestamp)
    if not result.face_landmarks:
        if face_mesh is not None:
            face_mesh.append(None)
        return None
    face = np.array([[v.x*w,v.y*h,v.z*w] for v in result.face_landmarks[0]])
    if face_mesh is not None:
        face_mesh.append(screen_points(face, w, h))
    across = face[263] - face[33]
    scale = np.linalg.norm(across)
    x = across / scale
    # Upper-face anchors keep the head orientation independent of jaw opening.
    vertical = face[168] - face[10]
    z = np.cross(x, vertical)
    z /= max(1e-8, np.linalg.norm(z))
    rotation = np.stack([x, np.cross(z,x), z], axis=1)
    origin = face[168]
    lips = face[OUTER + INNER]
    local = ((lips-origin) @ rotation / scale)
    skin = ((face[PERIORAL]-origin) @ rotation / scale)
    expression={}
    if include_nose:
        expression['nasalSurface'] = nasal_surface(face, lips, rotation)
    if result.face_blendshapes:
        scores={category.category_name:category.score for category in result.face_blendshapes[0]}
        expression['expression']=[round(float(scores.get(name,0.)),4) for name in EXPRESSIONS]
    return dict(**expression,p=local.round(5).tolist(), skin=skin.round(5).tolist(), r=rotation.round(6).ravel().tolist(),
                origin=(origin[:2]/[w,h]).round(6).tolist(), scale=round(scale/w,6))


def gap(points):
    return np.linalg.norm(points[25]-points[35]) / max(.001,np.linalg.norm(points[0]-points[10]))


def summarize(frames):
    valid = [f for f in frames if f]
    if not valid:
        raise ValueError('未检测到人脸，请选择面部清晰可见的视频。')
    ordered = sorted(valid,key=lambda f:gap(np.array(f['p'])))
    neutral = np.median([f['p'] for f in ordered[:max(1,len(ordered)//10)]],axis=0)
    return neutral.round(5).tolist()


def actor_region(img, region):
    h,w=img.shape[:2]
    x,y,r,b=region
    return img[int(y*h):int(b*h),int(x*w):int(r*w)]


def find_actor_region(path):
    cap=cv2.VideoCapture(str(path))
    try:
        with detector() as model:
            for index in (0, 6, 18, 36):
                cap.set(cv2.CAP_PROP_POS_FRAMES,index)
                ok,img=cap.read()
                if not ok:break
                for region in [(0,0,1,1),(0,0,1,.5),(.22,0,.78,.36),
                               (0,0,.5,.5),(.5,0,1,.5),(.25,.25,.75,.75)]:
                    if measure(model,actor_region(img,region)):
                        return region
    finally:
        cap.release()
    return (0,0,1,1)


def track(path, region=None, *, mesh_path=None):
    # Only reference videos use full-frame overlays. Never base a face mesh
    # on a cropped actor region or include its vertices in track.json.
    face_mesh = [] if mesh_path is not None and region is None else None
    cap = cv2.VideoCapture(str(path))
    fps = cap.get(cv2.CAP_PROP_FPS) or 25
    frames, times = [], []
    try:
        with detector(True) as model:
            n = 0
            while True:
                ok, img = cap.read()
                if not ok:
                    break
                t = cap.get(cv2.CAP_PROP_POS_MSEC)
                if not np.isfinite(t) or (times and t<=times[-1]):
                    t = max((times[-1]+1000/fps) if times else 0,n*1000/fps)
                n += 1
                if t > 180000:
                    raise ValueError('单个实验视频最长 3 分钟，请截取需要分析的片段。')
                if times and t-times[-1]<15:
                    continue
                times.append(round(t))
                view=actor_region(img,region) if region else img
                pose=measure(model,view,times[-1],face_mesh=face_mesh)
                if pose and region:
                    # Local landmarks are eye-normalized. Only origin and scale
                    # are defined in normalized full-frame coordinates.
                    h,w=img.shape[:2]
                    vh,vw=view.shape[:2]
                    x,y=pose['origin']
                    pose['origin']=[(int(region[0]*w)+x*vw)/w,(int(region[1]*h)+y*vh)/h]
                    pose['scale']*=vw/w
                frames.append(pose)
    finally:
        cap.release()
    neutral=summarize(frames)
    if face_mesh is not None:
        import mediapipe as mp
        connections = mp.tasks.vision.FaceLandmarksConnections.FACE_LANDMARKS_TESSELATION
        save_face_mesh(mesh_path, times, face_mesh, connections)
    valid=sorted((f for f in frames if f),key=lambda f:gap(np.array(f['p'])))
    quiet=valid[:max(1,len(valid)//10)]
    rest=np.median([f['skin'] for f in quiet],axis=0)
    width=np.linalg.norm(np.subtract(neutral[0],neutral[10]))
    for frame in valid:
        delta=(frame.pop('skin')-rest)/max(width,.001)
        frame['tissue']=np.clip(delta,-.20,.20).round(4).tolist()
    return dict(frames=frames,times=times,neutral=neutral,perioralVersion=2,
                width=img_width(path), coverage=round(sum(f is not None for f in frames)/len(frames),4))


def img_width(path):
    cap=cv2.VideoCapture(str(path))
    width=int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    cap.release()
    return width


SPEECH_CONTEXT_MS = 40
SPEECH_RIDGE = .055


def speech_features(pcm, times, context_ms=0):
    """One encoder pass for both time slices. No extra future audio is needed."""
    if not context_ms:
        return articulations(pcm, times)
    # Sample the predecessor by time, never by array index. Track frames may be
    # missing, and a streaming packet does not necessarily start on an even phase.
    combined = np.concatenate((times, np.maximum(0., times - context_ms)))
    current, previous = np.split(articulations(pcm, combined), 2)
    return np.hstack((current, previous, current * previous))


def recording_samples(reference, pcm, context_ms=SPEECH_CONTEXT_MS):
    ids = [i for i, f in enumerate(reference['frames'])
           if f and not f.get('occluded') and reference['times'][i] < len(pcm) / 32]
    if len(ids) < 12:
        raise ValueError('有声参考中有效的人脸帧不足。')
    times = np.asarray(reference['times'])[ids]
    points = np.asarray([reference['frames'][i]['p'] for i in ids])
    return speech_features(pcm, times, context_ms), points, times


def fit_features(x, poses, neutral, *, context_ms=SPEECH_CONTEXT_MS, ridge=SPEECH_RIDGE):
    mean = x.mean(axis=0)
    scale = np.maximum(x.std(axis=0), .001)
    x = (x - mean) / scale
    poses = poses.reshape(len(x), -1)
    baseline = poses.mean(axis=0)
    penalty = np.eye(x.shape[1]) * len(x) * ridge
    weights = np.linalg.solve(x.T @ x + penalty, x.T @ (poses - baseline))
    return dict(mean=mean, scale=scale, weights=weights, baseline=baseline,
                neutral=neutral, lower=x.min(axis=0), upper=x.max(axis=0),
                context_ms=np.asarray(context_ms))


def project_features(features, fitted):
    features = (features - fitted['mean']) / fitted['scale']
    np.clip(features, fitted['lower'] - .5, fitted['upper'] + .5, out=features)
    return (features @ fitted['weights'] + fitted['baseline']).reshape(-1, 40, 3)


def train_speech(reference, pcm):
    return train_recordings([(reference, pcm)])


def train_recordings(recordings):
    # Extract acoustics per take so no context window straddles a camera cut.
    neutral = np.asarray(recordings[0][0]['neutral'])
    target_width = np.linalg.norm(neutral[0] - neutral[10])
    inputs, outputs = [], []
    for ref, audio in recordings:
        features, points, _ = recording_samples(ref, audio)
        inputs.append(features)
        rest = np.asarray(ref['neutral'])
        scale = target_width / max(.001, np.linalg.norm(rest[0] - rest[10]))
        outputs.append(neutral + (points - rest) * scale)
    return fit_features(np.concatenate(inputs), np.concatenate(outputs), neutral)


def predict(pcm, fitted, step_ms=40, *, frame_start=0, frame_count=None):
    """Evaluate the full recurrent window but only project the requested time span."""
    if step_ms <= 0 or frame_start < 0 or (frame_count is not None and frame_count < 0):
        raise ValueError('帧间隔或输出范围无效。')
    stop = len(pcm) / 32
    if frame_count is not None:
        stop = min(stop, (frame_start + frame_count) * step_ms)
    times = np.arange(frame_start * step_ms, stop, step_ms, dtype=float)
    neutral = fitted['neutral']
    if not len(times):
        return dict(frames=[], times=[], neutral=neutral.tolist(), coverage=1)
    context_ms = int(fitted.get('context_ms', 0))
    if step_ms == 20:
        # Both phases must stay aligned to the *window*, including an odd first frame.
        features = np.empty((len(times), len(fitted['mean'])))
        for phase in range(2):
            rows = slice((frame_start + phase) % 2, None, 2)
            if len(times[rows]):
                features[rows] = speech_features(pcm[phase*640:], times[rows] - phase*20, context_ms)
    else:
        features = speech_features(pcm, times, context_ms)
    poses = project_features(features, fitted)

    # Silence is measured over the same 40 ms windows, including a short final
    # window. Prefix sums share the overlapping samples of the two 50 Hz phases.
    starts = (times * 16).astype(np.intp)
    origin = starts[0]
    sound = np.frombuffer(pcm, dtype='<i2')[origin:starts[-1]+640].astype(float)
    starts -= origin
    ends = np.minimum(starts + 640, len(sound))
    energy = np.empty(len(sound) + 1)
    energy[0] = 0
    np.cumsum(sound * sound, out=energy[1:])
    poses[energy[ends] - energy[starts] < 55**2 * (ends - starts)] = neutral
    frames = [dict(p=pose, r=[1,0,0,0,1,0,0,0,1], origin=[.5,.5], scale=.3)
              for pose in poses.round(5).tolist()]
    return dict(frames=frames, times=times.tolist(), neutral=neutral.tolist(), coverage=1)
