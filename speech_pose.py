"""Use the existing speech encoder as a pronunciation prior, without its renderer."""
from functools import lru_cache
from pathlib import Path
import sys
from threading import Lock

import numpy as np
from scipy.signal import resample_poly

_forward_lock = Lock()

ROOT=Path(__file__).resolve().parents[2]


@lru_cache(maxsize=1)
def encoder():
    import torch
    sys.path.insert(0,str(ROOT/'experiments/DH_live'))
    sys.path.insert(0,str(ROOT/'experiments/driver-extra/driver-libs'))
    from talkingface.models.audio2bs_lstm import Audio2Feature
    import kaldi_native_fbank as knf
    model=Audio2Feature()
    model.load_state_dict(torch.load(ROOT/'experiments/DH_live/checkpoint/lstm/lstm_model_epoch_325.pkl',
                                     weights_only=True,map_location='cpu'))
    torch.set_num_threads(2)
    return torch,knf,model.eval()


def articulations(pcm,times):
    torch,knf,model=encoder()
    samples=np.frombuffer(pcm,dtype='<i2').astype(np.float32)/32768
    waveform=resample_poly(samples,1,2)
    options=knf.FbankOptions()
    options.frame_opts.dither=0
    options.frame_opts.samp_freq=8000
    options.frame_opts.frame_length_ms=50
    options.frame_opts.frame_shift_ms=20
    options.frame_opts.snip_edges=False
    options.mel_opts.num_bins=80
    bank=knf.OnlineFbank(options)
    bank.accept_waveform(8000,np.pad(waveform,(0,2400)).tolist())
    count=bank.num_frames_ready//2*2
    x=np.stack([bank.get_frame(i) for i in range(count)])
    # The upstream model stores item_len on the module during forward().
    # Protect concurrent requests of different lengths from sharing this state.
    with _forward_lock, torch.inference_mode():
        h=torch.zeros(2,1,192)
        y=model(torch.from_numpy(x).float()[None],h,h)[0][0].numpy()
    # The upstream demo trims five 25 Hz predictions for alignment.
    times=np.asarray(times)/40+5
    if np.all(times == np.floor(times)):
        return y[np.clip(times.astype(np.intp), 0, len(y)-1)].astype(float)
    axis = np.arange(len(y))
    return np.stack([np.interp(times, axis, channel) for channel in y.T], axis=1)
