"""Shared FFmpeg decoding and clock alignment for the API and offline tools."""
import subprocess

import numpy as np

from .paths import FFMPEG


def ff(args):
    result=subprocess.run([str(FFMPEG),'-nostdin','-hide_banner','-loglevel','error','-y',*map(str,args)],
                          capture_output=True,timeout=220)
    if result.returncode:
        raise ValueError('媒体解码失败，请使用可播放的视频或音频文件。')
    return result.stdout


def synchronized_audio(clip, reference, pcm):
    """Correct cumulative timestamp gaps introduced by edits and concatenation.

    Keep the original samples for short packet padding. A longer mismatch
    must not stretch silence over a missing video track or an edited outro.
    """
    times = reference.get('times', [])
    if not pcm or len(times) < 2 or not clip.is_file():
        return pcm
    duration = times[-1] + float(np.median(np.diff(times)))
    drift = abs(len(pcm) / 32 - duration)
    if drift <= 64 or duration >= 180000:
        return pcm
    adjusted = ff(['-i', clip, '-vn', '-af',
                   'aresample=16000:async=160:min_hard_comp=0.02:first_pts=0',
                   '-ac', '1', '-f', 's16le', 'pipe:1'])
    if adjusted and abs(len(adjusted) / 32 - duration) < drift:
        return adjusted
    return pcm
