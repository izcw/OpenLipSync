"""Recognize Mandarin reference audio locally and align articulation to its original clock."""
import json
from pathlib import Path
import sys

import numpy as np
import torch
import yaml

from mandarin import NEUTRAL, Pronunciation

EXPERIMENTS = Path(__file__).resolve().parents[1]
MODEL = EXPERIMENTS/'lite-avatar'
sys.path[:0] = [str(MODEL), str(EXPERIMENTS/'driver-extra/driver-libs')]
import kaldi_native_fbank as knf
from funasr_local.models.encoder.sanm_encoder import SANMEncoder
from funasr_local.models.decoder.sanm_decoder import ParaformerSANMDecoder
from funasr_local.models.predictor.cif import CifPredictorV2


@torch.inference_mode()
def recognize(samples):
    folder = next((MODEL/'weights').glob('speech_paraformer*'))
    config = yaml.safe_load((folder/'config.yaml').read_text(encoding='utf8'))
    vocab = config['token_list']
    encoder = SANMEncoder(input_size=560, **config['encoder_conf'])
    predictor = CifPredictorV2(**config['predictor_conf'])
    decoder = ParaformerSANMDecoder(len(vocab), encoder.output_size(), **config['decoder_conf'])
    state = torch.load(folder/'model.pb', map_location='cpu', weights_only=True)
    for name, module in [('encoder',encoder), ('predictor',predictor), ('decoder',decoder)]:
        prefix = name+'.'
        module.load_state_dict({k[len(prefix):]:v for k,v in state.items() if k.startswith(prefix)})
        module.eval()
    del state
    shift, scale = [np.fromstring(row.split('[')[1].split(']')[0], sep=' ', dtype=np.float32)
                    for row in (folder/'am.mvn').read_text().splitlines() if '<LearnRateCoef>' in row]
    opts = knf.FbankOptions()
    opts.frame_opts.window_type='hamming'
    opts.frame_opts.dither=0
    opts.mel_opts.num_bins=80
    start=0
    while start<len(samples):
        end=min(start+16*16000,len(samples))
        if end<len(samples):
            # Prefer a low-energy boundary. All chunks begin on the 20 ms pose clock.
            blocks=samples[end-3*16000:end].astype(float).reshape(-1,320)
            end-=320*(len(blocks)-int(np.argmin((blocks**2).mean(axis=1))))
        chunk=samples[start:end]
        text=''
        if len(chunk)>=800 and chunk.std()>10:
            bank=knf.OnlineFbank(opts)
            bank.accept_waveform(16000,chunk.astype(np.float32).tolist())
            bank.input_finished()
            mel=np.stack([bank.get_frame(i) for i in range(bank.num_frames_ready)])
            indices=np.clip(np.arange(0,len(mel),6)[:,None]+np.arange(-3,4),0,len(mel)-1)
            inputs=torch.from_numpy((mel[indices].reshape(-1,560)+shift)*scale)[None]
            encoded,length,_=encoder(inputs,torch.tensor([inputs.shape[1]]))
            hidden=encoded[0] if isinstance(encoded,tuple) else encoded
            mask=torch.ones((1,1,hidden.shape[1]),dtype=torch.bool)
            embeds,count,*_=predictor(hidden,mask=mask)
            count=count.round().long()
            if count.item()>0:
                logits=decoder(hidden,length,embeds,count)[0]
                tokens=[vocab[i] for i in logits[0,:count.item()].argmax(-1).tolist()]
                text=''.join(t for t in tokens if not t.startswith('<')).replace('@@','')
        poses=Pronunciation(text).align(chunk.tobytes(),complete=True) if text else [NEUTRAL]*((len(chunk)+319)//320)
        yield text,poses
        start=end


if __name__=='__main__':
    torch.set_num_threads(4)
    result=list(recognize(np.fromfile(sys.argv[1],dtype='<i2')))
    print(json.dumps(dict(text=''.join(s for s,_ in result),poses=[p for _,seq in result for p in seq])))
