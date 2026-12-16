"""Common 16 kHz mono PCM16LE windowing for host audio and the TTS workbench."""
import numpy as np

from .phonetics.alignment import acoustic_features
from .tracking import predict

PCM_FRAME = 640  # 20 ms in bytes
HISTORY = PCM_FRAME * 100
LOOKAHEAD = PCM_FRAME * 12


def align_speech_frames(frames, pronunciation, pcm, *, complete=False, offset=0):
    """Commit only the requested poses. The rest of the window is context."""
    if not frames:
        return
    signal = acoustic_features(np.frombuffer(pcm, '<i2'))
    first = offset // PCM_FRAME
    count = len(frames)
    if pronunciation is None:
        indices, confidence = [-1]*count, [0.]*count
    else:
        tongues, indices, confidence = pronunciation.align_features(signal[first:], count, complete)
    # Keep syllable attacks and narrow stops. Smooth over neighbouring audio
    # samples, including the packet edges, not over network arrival times.
    gates = np.pad(signal[:, -2:], ((1, 3), (0, 0)), mode='edge')
    smooth = (.11*gates[:-4] + .36*gates[1:-3] + .33*gates[2:-2]
              + .15*gates[3:-1] + .05*gates[4:])
    for i, (frame, index) in enumerate(zip(frames, indices, strict=True)):
        contact = 0.
        activity, nucleus = smooth[first+i]
        timing = confidence[i]
        if pronunciation is not None:
            frame['tongue'] = tongues[i]
            frame['language'] = pronunciation.locale
            if index >= 0:
                frame['guideLips'] = pronunciation.lips[index].tolist()
                frame['guideGap'] = frame['guideLips'][0]
                contact = pronunciation.contact[index]
                syllable = pronunciation.syllabic[index]
                energy = signal[first+i]
                if contact:
                    # An aspirated stop has already released by its noisy
                    # burst. Never stretch lip contact over a strong vowel.
                    dark = np.linalg.norm(energy[:2])
                    seal = max((dark-.78)*6., 1.2-1.85*energy[-1])
                    contact *= np.clip(seal, 0., 1.) * np.clip(1.65-frame['guideGap']*7, 0., 1.)
                if syllable:
                    # Spectral features store the fourth root of band power.
                    # A sustained nasal can be loud without parting the lips.
                    bands = energy[:-2]**4
                    share = bands[:2].sum() / max(1e-8, bands.sum())
                    supported = np.clip((share-.76)/.12, 0., 1.)
                    timing = max(timing, supported)
                    if syllable == 'nɡ':
                        # A standalone Cantonese ng keeps a small opening.
                        nucleus *= 1.-.83*supported
                    else:
                        contact = max(contact, supported)
                        nucleus *= 1.-.8*supported
        frame['phonation'] = [round(float(x), 4) for x in
                              (activity, nucleus, contact, timing)]


def predict_packet(window, offset, count, fitted, guide):
    motion = predict(window, fitted, 20, frame_start=offset // PCM_FRAME,
                     frame_count=(count + PCM_FRAME - 1) // PCM_FRAME)
    frames = motion['frames']
    align_speech_frames(frames, guide, window, offset=offset)
    return frames


class PcmWindows:
    """Preserve the encoder's two 20 ms phases across arbitrary input boundaries."""
    def __init__(self):
        self.pcm = bytearray()
        self.dropped = self.sent = 0

    def push(self, data, done=False):
        pcm = self.pcm
        pcm.extend(data)
        if done and (not pcm or len(pcm) % 2):
            raise ValueError('语音为空或音频样本不完整。')
        while self.sent < len(pcm):
            sent = self.sent
            available = len(pcm) - sent
            # Start with 80-120 ms; group later predictions into at most 240 ms.
            if not done:
                available -= LOOKAHEAD
                if available < PCM_FRAME * (4 if not sent else 6):
                    break
                available -= available % (2 * PCM_FRAME)
            count = min(available, PCM_FRAME * (6 if not sent else 12))
            end = sent + count
            start = max(0, sent - HISTORY)
            yield (self.dropped + sent) // 2, bytes(pcm[start:end + LOOKAHEAD]), sent - start, count
            self.sent = end
        if self.sent > HISTORY:
            trim = self.sent - HISTORY
            del pcm[:trim]
            self.dropped += trim
            self.sent -= trim
