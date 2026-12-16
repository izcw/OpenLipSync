"""Estimate tongue gestures from pronunciation and the actual speech stream."""
import json
import subprocess
import sys
from pathlib import Path

import numpy as np

from ..paths import ESPEAK
from .alignment import SpeechClock, acoustic_features


NEUTRAL = (.08, .12, .13, .10)
REST_LIPS = (0., 1., 0., 0.)  # gap, width, protrusion and labiodental contact

# Relative teaching targets. Continuous speech uses a fit to measured lip contours.
VOWELS = {
    'ɑ': (.38, 1.01, 0.), 'a': (.35, 1.03, 0.), 'o': (.21, .75, .09),
    'ɔ': (.24, .80, .07), 'o-': (.16, 1., .005), 'ɤ': (.16, 1., .005),
    'ə': (.13, .99, 0.), 'ɛ': (.19, 1.04, 0.), 'e': (.13, 1.05, 0.),
    'i': (.065, 1.12, -.014), 'j': (.065, 1.10, -.01),
    'u': (.075, .68, .13), 'w': (.08, .73, .105), 'y': (.065, .70, .12),
    'i.': (.09, .96, .02), 'i̪': (.07, 1.02, 0.), 'ɚ': (.16, .96, .02),
    'ər': (.16,.96,.02), 'æ': (.25,1.03,0.)
}

def clean_phone(phone):
    return phone.replace('ˈ','').replace('ˌ','').replace('ʰ','').removesuffix('h') if phone!='h' else phone

def lip_goal(phone):
    p=clean_phone(phone)
    if p in VOWELS:
        return (*VOWELS[p],0.)
    if p in ('b','p','m',''):
        return REST_LIPS
    if p=='f':
        return (.045,.99,0.,1.)
    if p in ('ts.', 's.', 'ʐ', 'tʂ', 'ʂ'):
        return (.049,.964,.027,0.)
    if p in ('ɕ', 'tɕ'):
        return (.046,1.026,-.004,0.)
    if p in ('s','z','ts'):
        return (.046,1.035,0.,0.)
    return (.055,1.,.008,0.)


def gesture(phone):
    p = clean_phone(phone)
    if p in ('ts.', 'tʂ'):
        return (.97,.32,.17,-.80)
    if p in ('s.', 'ʂ', 'ʐ', 'ɻ', 'r.'):
        return (.87, .22, .16, -.86)  # retracted apex, narrow slit
    if p == 'i.':
        return (.64, .36, .21, -.56)
    if p=='ts':
        return (.89,.43,.09,.79)
    if p in ('s', 'z', 'i̪'):
        return (.48, .35, .08, .86)  # front constriction
    if p == 'l':
        return (1., .26, .08, .78)  # medial contact, lateral channels
    if p in ('t', 'd', 'n'):
        return (.98, .38, .10, .60)  # alveolar contact
    if p == 'tɕ':
        return (.05, 1., .46, .38)
    if p == 'ɕ':
        return (.05, .85, .46, .38)
    if p in ('j', 'i', 'y'):
        return (.04, .66, .59, .40)  # high front vowel after release
    if p in ('ɤ','o-'):
        return (.06,.19,.59,-.18)
    if p=='ə':
        return (.08, .19, .42, -.10)
    if p in ('e','ɛ','æ'):
        return (.05,.43,.31,.38)
    if p in ('o','ɔ'):
        return (.04,.16,.52,-.22)
    if p in ('u','w'):
        return (.045,.19,.76,-.31)
    if p in ('h','x','χ'):
        return (.06,.12,.80,-.27)
    if p in ('k', 'g', 'ŋ'):
        return (.05, .12, .94, -.32)
    if p in ('ɚ','ɝ','ər'):
        return (.69,.31,.39,-.59)
    if any(ch in p for ch in 'ɑa'):
        return (.03, .04, .06, .24)
    return NEUTRAL


def phonemes(text, language):
    # Only the worker loads the DLL. Its global callback is unsafe to share
    # between requests. Keep the signal processing in this warm process.
    result = subprocess.run(
        [sys.executable, "-I", "-S", str(Path(__file__).with_name("phoneme_worker.py")), language],
        cwd=ESPEAK, input=text.encode(),
        capture_output=True, timeout=15, check=True)
    header, _, pcm = result.stdout.partition(b"\n")
    rate, starts, phones, offsets = json.loads(header)
    if not pcm or len(pcm) % 2 or rate <= 0 or not len(starts) == len(phones) == len(offsets):
        raise ValueError("发音参考数据无效。")
    return pcm, rate, starts, phones, offsets


def phone_intervals(language, starts, phones, duration_ms):
    """Give checked syllables an actual coda, even when it shares a silence timestamp."""
    events = []
    if not starts:
        return events
    for start, end, phone in zip(starts, starts[1:] + [duration_ms], phones, strict=True):
        if language == 'yue' and phone in ('p', 't', 'k') and start == end and events:
            a, _, vowel = events[-1]
            start = max(a, start - min(48, round((start-a) * .26)))
            events[-1] = (a, start, vowel)
        events.append((start, end, phone))
    return events


def demo_landmarks(events):
    """Syllable nuclei in the guide clock; the workbench matches recorded vowel onsets."""
    phones = [(a, b, clean_phone(p).replace('ː', '')) for a, b, p in events if p and b > a]
    nuclei = [(a, b) for a, b, p in phones if p and p[0] in 'aeiouyɑɐʌɔɛæɤɚəɜɪʊ']
    return dict(vowels=nuclei, onset=phones[0][2] if phones else '',
                coda=phones[-1][2] if phones else '')


def targets_for(language, events):
    times, poses, lips = [0], [NEUTRAL], [REST_LIPS]
    for index, (start, end, phone) in enumerate(events):
        following = clean_phone(events[index+1][2]) if index+1 < len(events) else ''
        # eSpeak emits a palatal glide before ü and Cantonese yu. The tongue
        # can rise before voicing while the lips are already rounded.
        if phone == 'j' and following.startswith('y') and language in ('cmn', 'yue'):
            phone = 'yu' if language == 'yue' else 'y'
        if language in ('en-us', 'yue'):
            if language == 'yue':
                from .cantonese import segments
            else:
                from .american import segments
            parts = segments(phone)
            for i, (oral, lip) in enumerate(parts):
                fraction = i / len(parts)
                if i and len(parts) == 2:
                    # Release affricates early and sustain the diphthong nucleus.
                    fraction = .36 if clean_phone(phone) in ('tʃ', 'dʒ') else .63
                times.append(start + round((end-start) * fraction))
                poses.append(oral)
                lips.append(lip)
            continue
        p=clean_phone(phone)
        sequence=[p]
        if p=='tɕ':
            sequence=['tɕ','ɕ']
        elif p in ('ts','ts.'):
            sequence=[p,'s' if p=='ts' else 's.']
        elif p=='onɡ':
            sequence=['o','ŋ']
        elif len(p)>1 and p not in VOWELS and all(ch in VOWELS for ch in p):
            sequence=list(p)
        fractions=[i/len(sequence) for i in range(len(sequence))]
        if len(sequence)==2 and all(part in VOWELS for part in sequence):
            fractions[1]=.28 if sequence[0] in ('i','u','y') else .66
        elif len(sequence)==3:
            fractions=[0.,.20,.73]
        for fraction,part in zip(fractions,sequence):
            times.append(start+round((end-start)*fraction))
            poses.append(gesture(part))
            lips.append(lip_goal(part))
    return np.asarray(times), np.asarray(poses), np.asarray(lips)




def aperture_curve(gap,small,wide):
    # Interpolate aperture itself so a larger vowel always opens farther.
    return np.where(gap < .07,gap*small,np.where(gap > .25,gap*wide,
        .07*small+(gap-.07)*(.25*wide-.07*small)/.18))

APERTURE_GAINS={'cmn':(1.4,.65),'cmn-eh':(1.4,.65),'en-us':(1.4,.6),'yue':(1.3,.6)}

class Pronunciation:
    def __init__(self, text, language="cmn", *, calibrated=True):
        from scipy.signal import resample_poly
        self.locale={'cmn':'zh-CN','cmn-eh':'zh-CN','en-us':'en-US','yue':'yue-HK'}[language]

        self.pcm, self.rate, starts, phones, offsets = phonemes(text, language)
        if language == 'yue':
            # The native worker uses [[m-]] for an isolated 唔. In that
            # case its offsets describe the phonetic markup, not the text.
            if text == '唔':
                offsets = [0] * len(phones)
            phones = ['m̩' if text[i:i+1] == '唔' and clean_phone(p) == 'nɡ' else p
                      for p, i in zip(phones, offsets, strict=True)]
        samples = np.frombuffer(self.pcm, "<i2")
        events = phone_intervals(language, starts, phones, len(samples)*1000//self.rate)
        self.landmarks = demo_landmarks(events)
        times, poses, lips = targets_for(language, events)
        pcm = resample_poly(samples.astype(float), 16000, self.rate)
        frames = np.pad(pcm, (0, (-len(pcm)) % 320)).reshape(-1, 320)
        self.clock = SpeechClock(pcm, events, offsets, text)
        self.contact = np.zeros(len(frames))
        self.syllabic = np.full(len(frames), '', dtype='U2')
        for a, b, phone in events:
            key = clean_phone(phone)
            if b < a:
                continue
            region = slice(max(0, (a-16)//20), max(a//20+1, (b+5)//20))
            if key in ('p', 'b', 'm', 'm̩'):
                # A short bilabial release must survive 20 ms resampling.
                self.contact[region] = 1.
            if language == 'yue' and key in ('m̩', 'nɡ'):
                self.syllabic[region] = key
        indices = np.searchsorted(times, np.arange(len(frames))*20+10, side='right')-1
        targets = poses[indices]
        lip_targets=lips[indices]
        self.lips=np.column_stack([np.correlate(np.pad(col,2,mode='edge'),
            [.07,.19,.46,.20,.08],mode='valid') for col in lip_targets.T])
        if calibrated:
            self.lips[:,0]=aperture_curve(self.lips[:,0],*APERTURE_GAINS[language])
        # Adjacent consonant and vowel gestures overlap. The body begins
        # its broader transition while the apex can still make contact.
        self.poses = targets.copy()
        for k,weights in enumerate(([.12,.74,.14], [.17,.60,.23],
                                    [.10,.19,.38,.22,.11], [.18,.61,.21])):
            half=len(weights)//2
            padded=np.pad(targets[:,k],half,mode='edge')
            self.poses[:,k]=np.correlate(padded,weights,mode='valid')
        self.previous = np.array(NEUTRAL)

    def update_words(self, subtitle):
        self.clock.update_words(subtitle)

    def align_features(self, features, count, complete):
        indices, confidence = self.clock.align(features, count, complete)
        output = []
        for index in indices:
            target = self.poses[index] if index >= 0 else NEUTRAL
            self.previous = .35*self.previous + .65*np.asarray(target)
            output.append(self.previous.round(3).tolist())
        return output, indices, confidence

    def align(self, pcm, complete=False, *, cursors=None):
        if not pcm:
            return []
        features = acoustic_features(np.frombuffer(pcm, '<i2'))
        output, indices, _ = self.align_features(features, len(features), complete)
        if cursors is not None:
            cursors.extend(indices.tolist())
        return output
