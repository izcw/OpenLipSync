"""Estimate tongue gestures from Mandarin pronunciation and the actual speech stream."""
import ctypes as ct
import io
from pathlib import Path
import subprocess
import sys

import numpy as np


HERE = Path(__file__).resolve().parent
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


def synth_reference(text, language="cmn"):
    # Isolate the native global callback. Relative data path also supports
    # projects with non-ASCII Windows paths and concurrent speech sessions.
    class Identifier(ct.Union):
        _fields_ = [('name', ct.c_void_p), ('phone', ct.c_char * 8)]

    class Event(ct.Structure):
        _fields_ = [('kind', ct.c_int), ('uid', ct.c_uint), ('pos', ct.c_int),
                    ('length', ct.c_int), ('ms', ct.c_int), ('sample', ct.c_int),
                    ('user', ct.c_void_p), ('id', Identifier)]

    dll = ct.CDLL(str(Path('espeak-ng.dll').resolve()))
    flags=1
    if language=='yue' and text=='唔'.encode():
        # Use the bilabial syllabic nasal in the isolated teaching example.
        text=b'[[m-]]'
        flags|=0x100
    if language=='cmn-eh':
        # 欸 is polyphonic. Request the isolated open-mid front vowel for its teaching card.
        language='cmn'
        text=b'[[E]]'
        flags|=0x100
    rate = dll.espeak_Initialize(2, 0, b'.', 3)
    if rate <= 0 or dll.espeak_SetVoiceByName(language.encode('ascii')) != 0:
        raise RuntimeError(f'发音词典加载失败 {language}')
    starts, phones, chunks = [], [], []

    @ct.CFUNCTYPE(ct.c_int, ct.POINTER(ct.c_short), ct.c_int, ct.POINTER(Event))
    def receive(samples, count, events):
        if samples and count:
            chunks.append(ct.string_at(samples, count * 2))
        i = 0
        while events[i].kind:
            event = events[i]
            if event.kind == 7:
                starts.append(event.ms)
                phones.append(event.id.phone.decode('utf8', 'replace'))
            i += 1
        return 0

    dll.espeak_SetSynthCallback(receive)
    if dll.espeak_Synth(text, len(text) + 1, 0, 1, 0, flags, None, None):
        raise RuntimeError('普通话发音参考生成失败。')
    packed = io.BytesIO()
    pcm=np.frombuffer(b''.join(chunks), '<i2')
    times, poses, lips = [0], [NEUTRAL], [REST_LIPS]
    for start,end,phone in zip(starts,starts[1:]+[len(pcm)*1000//rate],phones):
        if language in ('en-us','yue'):
            if language=='yue':
                from cantonese import segments
                # eSpeak can report the unreleased coda and silence together.
                if phone in ('p','t','k') and end==start:
                    start=max(times[-1],start-35)
            else:
                from american import segments
            parts=segments(phone)
            for i,(oral,lip) in enumerate(parts):
                times.append(start+round((end-start)*i/len(parts)))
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
    np.savez(packed, pcm=pcm, starts=times, poses=poses, lips=lips, rate=rate)
    sys.stdout.buffer.write(packed.getvalue())


def features(frames):
    # Coarse spectral envelope is more stable across voices than raw pitch.
    windowed = frames.astype(float) * np.hanning(320)
    power = np.abs(np.fft.rfft(windowed, axis=1)) ** 2
    edges = [1, 5, 10, 16, 25, 38, 56, 84, 123, 160]
    bands = np.stack([np.log1p(power[:, a:b].mean(axis=1))
                      for a, b in zip(edges, edges[1:])], axis=1)
    centered = bands - bands.mean(axis=1, keepdims=True)
    centered /= np.maximum(1, np.linalg.norm(centered, axis=1, keepdims=True))
    level = np.sqrt(np.mean(frames.astype(float) ** 2, axis=1))
    return np.column_stack([centered, np.clip(np.log1p(level / 35) / 3, 0, 1)])


def aperture_curve(gap,small,wide):
    # Interpolate aperture itself so a larger vowel always opens farther.
    return np.where(gap < .07,gap*small,np.where(gap > .25,gap*wide,
        .07*small+(gap-.07)*(.25*wide-.07*small)/.18))

APERTURE_GAINS={'cmn':(1.4,.65),'cmn-eh':(1.4,.65),'en-us':(1.4,.6),'yue':(1.3,.6)}

class Pronunciation:
    def __init__(self, text, language="cmn", *, calibrated=True):
        from scipy.signal import resample_poly
        self.locale={'cmn':'zh-CN','cmn-eh':'zh-CN','en-us':'en-US','yue':'yue-HK'}[language]

        path = HERE / '.deps/espeakng_loader'
        raw = subprocess.run([sys.executable, __file__,language], cwd=path, input=text.encode(),
                             capture_output=True, timeout=15, check=True)
        with np.load(io.BytesIO(raw.stdout)) as guide:
            self.pcm=guide['pcm'].astype('<i2').tobytes()
            self.rate=int(guide['rate'])
            pcm = resample_poly(guide['pcm'].astype(float), 16000, int(guide['rate']))
            frames = np.pad(pcm, (0, (-len(pcm)) % 320)).reshape(-1, 320)
            self.reference = features(frames)
            indices = np.searchsorted(guide['starts'], np.arange(len(frames))*20+10, side='right')-1
            targets = guide['poses'][indices]
            lip_targets=guide['lips'][indices]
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
            active = np.flatnonzero(self.reference[:, -1] > .16)
            self.begin = int(active[0]) if len(active) else 0
            self.end = int(active[-1]) if len(active) else len(frames)-1
        self.cost = np.full(len(frames), np.inf)
        self.cost[0] = 0
        self.cursor = 0
        self.previous = np.array(NEUTRAL)
        self.elapsed = 0
        self.started = False
        self.tempo = 1.30

    def align(self, pcm, complete=False, *, cursors=None):
        samples = np.frombuffer(pcm, '<i2')
        rows = np.pad(samples, (0, (-len(samples)) % 320)).reshape(-1, 320)
        output = []
        spectra = features(rows)
        if complete:
            active = np.flatnonzero(spectra[:, -1] > .16)
            if len(active)>1:
                self.tempo = (self.end-self.begin)/max(1,active[-1]-active[0])
        for feature in spectra:
            self.started |= feature[-1] > .16
            if not self.started:
                output.append(list(NEUTRAL))
                if cursors is not None:
                    cursors.append(-1)
                continue
            prior = min(self.end,self.begin+self.tempo*self.elapsed)
            self.elapsed += 1
            # Monotone online time-warp. Pause, advance or skip one reference
            # frame. Keep the live estimate within the recent pronunciation.
            end = min(len(self.cost), self.cursor + 22)
            start = max(0, self.cursor - 10)
            prev = np.pad(self.cost, (2, 0), constant_values=np.inf)
            idx = np.arange(start, end)
            cost = np.minimum.reduce([prev[idx+2]+.075, prev[idx+1], prev[idx]+.10])
            cost += np.sum((self.reference[idx] - feature)**2, axis=1)
            # Different voices can sustain the same vowel for very different
            # durations. A soft duration prior prevents locking onto one syllable.
            cost += .035*np.abs(idx-prior)
            best = int(idx[cost.argmin()])
            self.cost.fill(np.inf)
            self.cost[idx] = cost - cost.min()
            self.cursor = min(self.cursor+3, max(self.cursor, best))
            if cursors is not None:
                cursors.append(self.cursor if feature[-1]>.1 else -1)
            target = self.poses[self.cursor] if feature[-1] > .1 else NEUTRAL
            self.previous = .48*self.previous + .52*np.asarray(target)
            output.append(self.previous.round(3).tolist())
        return output


if __name__ == '__main__':
    synth_reference(sys.stdin.buffer.read(),sys.argv[1] if len(sys.argv)>1 else 'cmn')
