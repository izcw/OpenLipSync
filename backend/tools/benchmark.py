"""Measure replay fidelity, using identical timestamps for all archived clips."""
import json
from time import perf_counter
import numpy as np
import cv2
from ..tracking import detector, measure, track, gap, predict, summarize, train_speech
from ..paths import EVIDENCE as out, LIB as lib, STORE as store

names={'新实验':out/'阿央-网格驱动-同声实录.mp4','DH_live_mini 2.0':lib/'dh-mini.mp4',
       'Wav2Lip + GAN（输入）':lib/'gan.mp4','Wav2Lip':lib/'wav.mp4','MuseTalk 1.5':lib/'muse.mp4','LatentSync 1.5':lib/'latent.mp4'}


def metric(source,compared):
    ref_times=np.array(source['times'])
    pairs=[]
    for t,pose in zip(compared['times'],compared['frames']):
        idx=int(np.argmin(abs(ref_times-t)))
        ref=source['frames'][idx]
        if pose and ref and abs(ref_times[idx]-t)<=42:
            pairs.append([gap(np.array(ref['p'])),gap(np.array(pose['p']))])
    values=np.asarray(pairs)
    err=np.mean(abs(values[:,0]-values[:,1]))*100
    corr=np.corrcoef(values.T)[0,1]
    return len(pairs),round(float(err),2), round(float(corr),3)


def main():
    reference=json.loads((store/'demo/track.json').read_text())
    rows=[]
    for label,path in names.items():
        data=track(path)
        if label=='新实验':
            rendered=data
        n,mae,r=metric(reference,data)
        rows.append([label,n,mae,r])
    pcm=(store/'demo/audio.pcm').read_bytes()
    split=int(reference['times'][len(reference['times'])*3//4])
    before=[i for i,t in enumerate(reference['times']) if t<split]
    train_frames=[reference['frames'][i] for i in before]
    fitting=dict(frames=train_frames,times=[reference['times'][i] for i in before],neutral=summarize(train_frames))
    fit=train_speech(fitting,pcm[:split*32])
    estimated=predict(pcm[split*32:],fit)
    estimated['times']=[t+split for t in estimated['times']]
    audio_score=metric(reference,estimated)
    text=['# 口型网格实验验收','',
          '对齐项目现有约 13 秒阿央样片，重新检测成片人脸。开口比为内唇中央间距除以嘴角间距。误差是开口比的平均绝对差，单位为百分点。相关系数衡量张合节奏。','',
          '| 画面 | 有效配对帧 | 开口误差 | 张合相关系数 |','| --- | ---: | ---: | ---: |']
    text+=['| '+' | '.join(map(str,row))+' |' for row in rows]
    text+=['','示例以 Wav2Lip + GAN 有声样片传递动作，该行属于输入自对照。其余模型为已有样片。指标衡量复现输入的程度，不能用于判定哪种嘴更逼真。星云为另一角色、另一台词，只作视觉参照。','',
           '另外用参考录音前三分之四学习声学特征与唇形的对应，留出最后四分之一预测。按音频独立预测的配对帧、误差和相关系数分别为 '+str(audio_score)+'。短录音的留出结果仅代表当前素材。']
    action=json.loads((store/'action/track.json').read_text())
    action_times=np.asarray(action['times'])
    drifts=[]
    for ts,out_pose in zip(rendered['times'],rendered['frames']):
        src=action['frames'][np.argmin(abs(action_times-ts))]
        if not src or not out_pose or ts>action_times[-1]+42:
            continue
        before=np.array(src['p'])[[0,10]]
        after=np.array(out_pose['p'])[[0,10]]
        width=np.linalg.norm(before[0]-before[1])
        delta=after[:,:2].mean(axis=0)-before[:,:2].mean(axis=0)
        drifts.append([abs(np.degrees(np.arctan2(src['r'][2],src['r'][8]))),100*np.linalg.norm(delta)/width])
    if drifts:
        angles,offsets=np.asarray(drifts).T
        turned=angles>=np.quantile(angles,.75)
        text+=['',f'将阿央成片与同一时刻的原动作重新检测，在头部局部坐标中比较两嘴角中点，使用原片嘴宽归一化。{len(offsets)} 帧中位差为嘴宽的 {np.median(offsets):.1f}%，P95 为 {np.percentile(offsets,95):.1f}%。偏航幅度最大的四分之一帧（{angles[turned].min():.1f}° 至 {angles.max():.1f}°）中位差为 {np.median(offsets[turned]):.1f}%。该数值含检测误差和真实表情位移。']
    star_video=out/'星云驱动阿央-同帧实录.mp4'
    if star_video.is_file():
        star=metric(json.loads((store/'xingyun/track.json').read_text()),track(star_video))
        text+=['','星云无声录屏另作跨角色动作复现测试。以星云唇形驱动阿央，再检测合成阿央的开口，配对帧、平均绝对误差（百分点）、相关系数为 '+str(star)+'。录屏含重复画面，这个结果衡量几何跟随，不衡量语音同步或真实感。']
    img=cv2.imdecode(np.fromfile(str(store/'ayang/sample-0.jpg'),dtype=np.uint8),cv2.IMREAD_COLOR)
    h,w=img.shape[:2]
    with detector() as model:
        def roll(frame):
            rotation=measure(model,frame)['r']
            return np.degrees(np.arctan2(rotation[3],rotation[0]))
        zero=roll(img)
        errors=[]
        for angle in (-18,-9,0,9,18):
            warped=cv2.warpAffine(img,cv2.getRotationMatrix2D((w/2,h/2),angle,.85),(w,h))
            errors.append(abs(roll(warped)-zero+angle))
    text+=['','把同一张阿央照片在画面平面内依次旋转 −18°、−9°、0°、9°、18°，重复检测后比较相对滚转角。平均绝对角度误差为 '+f'{np.mean(errors):.2f}°。该检查只覆盖平面内旋转，侧转与俯仰没有独立角度真值。']
    latencies=[]
    predictions=[]
    times=[]
    tail=pcm[split*32:]
    for start in range(0,len(tail),7680):
        lo=max(0,start-64000)
        tick=perf_counter()
        packet=predict(tail[lo:start+15360],fit,20)
        first=(start-lo)//640
        chunk=packet['frames'][first:first+min(12,(len(tail)-start+639)//640)]
        latencies.append((perf_counter()-tick)*1000)
        times.extend(split+start/32+i*20 for i in range(len(chunk)))
        predictions.extend(chunk)
    # Evaluate at the reference's actual observation times, so intermediate samples do not count twice.
    stream_score=metric(reference,{'frames':predictions[::2],'times':times[::2]})
    text+=['',f'50 Hz 语音分块预测在留出录音上的同时间点结果为 {stream_score}。每个 240 ms 音频块的本机热态预测耗时中位数 {np.median(latencies):.1f} ms，P95 为 {np.percentile(latencies,95):.1f} ms。该耗时只包括声学与唇形计算。']
    runtime=out/'实时播放测量.json'
    if runtime.is_file():
        actual=json.loads(runtime.read_text())
        rates=np.array(actual['readings'])
        text+=['',f'浏览器为 {actual["renderer"]}，窗口 {actual["viewport"]}。视频驱动预览的绘制速率中位数 {np.median(rates[:,0]):.1f} 帧/秒，轨迹源取样中位数 {np.median(rates[:,1]):.1f} 次/秒。']
        voice=actual.get('voice')
        if voice:
            opening=(f'首次可见开口 {voice["firstVisibleOpeningMs"]/1000:.3f} 秒，'
                     if 'firstVisibleOpeningMs' in voice else '')
            text+=[f'实时试读生成 {voice["duration"]:.3f} 秒语音、{voice["poseCount"]} 个唇形。首块排定播放 {voice["firstAudio"]/1000:.3f} 秒，{opening}缓冲中断 {voice["underruns"]} 次。']
    text+=['','牙弓、牙冠和牙龈由本实验参数化生成。舌体来自 BodyParts3D © DBCLS，经坐标转换、细分与运动绑定。模型及衍生渲染采用 [CC BY-SA 2.1 Japan](https://creativecommons.org/licenses/by-sa/2.1/jp/)，详见[素材出处](../../../experiments/OpenLipSync/web/dental/ATTRIBUTION.md)。']
    (out/'测量结果.md').write_text('\n'.join(text)+'\n',encoding='utf8')
    print(rows,audio_score)


if __name__ == "__main__":
    main()
