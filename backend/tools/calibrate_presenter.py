"""Fit the local presenter example and measure the separate take named in its manifest."""
import json
from pathlib import Path
from tempfile import NamedTemporaryFile

import numpy as np
from ..paths import STORE
from ..tracking import predict, train_recordings


def train_and_evaluate(store):
    manifest=json.loads((store/'播音校准.json').read_bytes())
    def load(key):
        folder=store/manifest[key]
        return json.loads((folder/'track.json').read_bytes()),(folder/'audio.pcm').read_bytes()
    training=[load(key) for key in ('reference','secondReference')]
    fitted=train_recordings(training)
    observed,audio=load('heldOut')
    predicted=predict(audio,fitted,20)
    def aperture(points):
        p=np.asarray(points)
        return (p[35,1]-p[25,1])/np.linalg.norm(p[10]-p[0])
    actual=[aperture(f['p']) for f in observed['frames'] if f]
    times=[t for t,f in zip(observed['times'],observed['frames']) if f]
    estimates=np.interp(times,predicted['times'],[aperture(f['p']) for f in predicted['frames']])
    folder=store/manifest['reference']
    with NamedTemporaryFile(dir=folder,suffix='.npz',delete=False) as tmp:
        np.savez(tmp,**fitted)
    Path(tmp.name).replace(folder/'speech-fit.npz')
    return dict(trainingFrames=sum(sum(f is not None for f in r['frames']) for r,_ in training),
                heldOutFrames=len(times),gapMAE=float(np.mean(np.abs(actual-estimates))),
                constantMAE=float(np.mean(np.abs(np.array(actual)-aperture(fitted['baseline'].reshape(40,3))))),
                correlation=float(np.corrcoef(actual,estimates)[0,1]))


if __name__=='__main__':
    print(json.dumps(train_and_evaluate(STORE),indent=2))
