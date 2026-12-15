"""Compare acoustic fits on contiguous sections excluded from regression.

The encoder is frozen. Each fold withholds a section of the same take with
a 240 ms margin on both sides. This does not test new-speaker generalization.
"""
import argparse
import json
from pathlib import Path
import sys

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from server import synchronized_audio
from tracking import fit_features, project_features, recording_samples, SPEECH_CONTEXT_MS, SPEECH_RIDGE


def measurements(p, scale):
    height = (p[:, 35, 1] - p[:, 25, 1]) / scale
    width = np.linalg.norm(p[:, 10] - p[:, 0], axis=1) / scale
    return np.column_stack((height, width))


def validate(x, y, times, neutral, *, context_ms, ridge):
    prediction = np.empty_like(y)
    for indices in np.array_split(np.arange(len(y)), 5):
        train = (times < times[indices[0]] - 240) | (times > times[indices[-1]] + 240)
        if train.sum() < 12:
            raise ValueError('参考太短，无法进行分段验证。')
        fit = fit_features(x[train], y[train], neutral, context_ms=context_ms, ridge=ridge)
        prediction[indices] = project_features(x[indices], fit)
    scale = np.linalg.norm(neutral[10] - neutral[0])
    actual = measurements(y, scale)
    predicted = measurements(prediction, scale)
    metrics = {}
    for index, key in enumerate(('gap', 'width')):
        a, b = actual[:, index], predicted[:, index]
        corr = np.corrcoef(a, b)[0, 1] if a.std() > 1e-8 and b.std() > 1e-8 else None
        metrics[key] = {'mae': float(np.mean(abs(a - b))), 'correlation': corr}
    return metrics


def evaluate(folder):
    motion = json.loads((folder / 'track.json').read_bytes())
    original = (folder / 'audio.pcm').read_bytes()
    synchronized = synchronized_audio(folder / 'clip.mp4', motion, original)
    neutral = np.asarray(motion['neutral'])
    before = recording_samples(motion, original, 0)
    after = recording_samples(motion, synchronized)
    _, old_indices, new_indices = np.intersect1d(before[2], after[2], return_indices=True)
    if len(old_indices) < 30:
        raise ValueError('时间轴没有足够的共同样本。')
    return dict(clip=folder.name, frames=len(old_indices),
                sampleClockCorrectionMs=(len(original) - len(synchronized)) / 32,
                before=validate(*(v[old_indices] for v in before), neutral, context_ms=0, ridge=.03),
                after=validate(*(v[new_indices] for v in after), neutral, context_ms=SPEECH_CONTEXT_MS,
                               ridge=SPEECH_RIDGE))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('clips', type=Path, nargs='+')
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    report = json.dumps([evaluate(folder) for folder in args.clips], indent=2, allow_nan=False)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(report + '\n', encoding='utf8')
    print(report)
