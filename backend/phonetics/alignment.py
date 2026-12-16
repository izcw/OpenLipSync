"""Align a pronunciation to the audio sample clock, with optional word landmarks.

All indices here refer to 20 ms frames. Provider word spans are noisy (and
sometimes partial). They constrain a monotonic path, never schedule playback.
"""
from bisect import bisect_left

import numpy as np
from scipy.ndimage import maximum_filter1d

STEP = 20
HOP = 320
_BANDS = [2, 6, 10, 15, 22, 32, 47, 68, 98, 130, 160]
_WINDOW = np.hanning(HOP)


def acoustic_features(samples):
    """A gain-normalized spectral envelope and local syllable activity.

    At most 200 ms of future samples are used, within the encoder lookahead.
    Low nasal hum and high frication should not open the jaw like a vowel.
    """
    rows = np.pad(samples, (0, (-len(samples)) % HOP)).reshape(-1, HOP).astype(float)
    power = abs(np.fft.rfft(rows * _WINDOW)) ** 2
    bands = np.sqrt(np.add.reduceat(power, _BANDS, axis=1)[:, :-1]) / 138
    level = np.sqrt(np.mean(rows * rows, axis=1))
    peak = np.maximum(180., maximum_filter1d(level, 36, origin=7, mode='nearest'))
    floor = np.maximum(42., .021 * peak)
    strength = np.clip((level - floor) / (.74 * peak), 0., 1.)
    active = np.clip((level - floor) / (.074 * peak), 0., 1.)
    color = np.sqrt(bands / np.maximum(60., level[:, None]))
    color /= np.maximum(1., np.linalg.norm(color, axis=1, keepdims=True))
    voiced = np.linalg.norm(bands[:, 1:6], axis=1) / np.maximum(1., level)
    core = np.linalg.norm(color[:, 3:7], axis=1)
    vowel = .72*np.sqrt(strength * np.clip((voiced - .04) / .75, 0., 1.)) + .28*core
    return np.column_stack([color * active[:, None], active, vowel])


def word_landmarks(events, positions, text):
    """Map text offsets to the guide. A dictionary word can span several Hanzi."""
    grouped = {}
    for (start, end, phone), offset in zip(events, positions, strict=True):
        if phone and end > start and offset < len(text) and not phone.startswith('('):
            grouped.setdefault(offset, []).append((start, end, phone.lstrip('ˈˌ')))
    offsets = list(grouped)
    anchors = {}
    for i, offset in enumerate(offsets):
        group = grouped[offset]
        until = offsets[i+1] if i+1 < len(offsets) else len(text)
        chars = [j for j in range(offset, until) if '\u3400' <= text[j] <= '\u9fff']
        vowels = [(a+b)/2 for a, b, phone in group if phone and phone[0] in 'aeiouyɑɐʌɔɛæɤɚəɜɪʊ']
        if len(chars) == len(vowels) and chars:
            for j, center in zip(chars, vowels):
                anchors[j] = center / STEP - .5
        else:
            center = np.mean(vowels) if vowels else (group[0][0] + group[-1][1]) / 2
            anchors[offset] = center / STEP - .5
    return anchors


class SpeechClock:
    """Online time warp with a fixed-lag traceback, one instance per utterance."""
    def __init__(self, samples, events, positions, text):
        self.reference = acoustic_features(samples)
        self.landmarks = word_landmarks(events, positions, text)
        self.offsets = sorted(self.landmarks)
        self.text = text
        self.sentences = {}
        self.anchors = []
        self.elapsed = 0
        self.cursor = -1
        self.rate = 1.
        self.pending_silence = 0
        active = np.flatnonzero(self.reference[:, -2] > .1)
        self.first = int(active[0]) if len(active) else 0
        self.last = int(active[-1]) if len(active) else len(self.reference)-1

    def update_words(self, part):
        """Accept one cumulative MiniMax subtitle. Discard malformed/collapsed tails."""
        if not isinstance(part, dict):
            return
        words = part.get('timestamped_words')
        if not isinstance(words, list) or not words or len(words) > 8192:
            return
        spans = {}
        start = part.get('text_begin', 0)
        if type(start) is not int or not 0 <= start < len(self.text):
            return
        for word in words:
            if not isinstance(word, dict):
                continue
            a, b = word.get('time_begin'), word.get('time_end')
            left, right = word.get('word_begin'), word.get('word_end')
            if not all(type(x) in (int, float) and 0 <= x <= 600000 for x in (a, b)) or b <= a:
                continue
            if not (type(left) is int and type(right) is int and 0 <= left < right <= len(self.text)):
                continue
            # Byte-pair tokens can split a word. A normalized number may also
            # have several timestamps that all refer to the same text range.
            k = bisect_left(self.offsets, left)
            if k and (k == len(self.offsets) or self.offsets[k] != left) and self.text[left].isalnum():
                k -= 1
            if k >= len(self.offsets) or self.offsets[k] >= right or not self.text[left:right].strip():
                continue
            if not any(ch.isalnum() for ch in self.text[left:right]):
                continue
            key = self.offsets[k]
            if key in spans:
                spans[key][1] = max(b, spans[key][1])
            else:
                spans[key] = [a, b]
        if not spans:
            return
        entries = list(spans.items())
        anchors = []
        for j, (key, (a, b)) in enumerate(entries):
            # Unfinished transcripts can put all remaining words one model
            # tick apart. Do not run through them before their audio arrives.
            if b-a < 55 and j+1 < len(entries) and entries[j+1][1][1]-b < 55:
                break
            if b-a < 45:
                continue
            # A timestamp can include the preceding punctuation pause. The
            # useful anchor is the nucleus near the end of the spoken token.
            t = (b + 100 - min(140, (b-a)*.33)) / STEP - .5
            anchors.append((t, self.landmarks[key]))
        if anchors:
            self.sentences[start] = anchors
            result = []
            for index in sorted(self.sentences):
                for t, x in self.sentences[index]:
                    if not result or (t > result[-1][0] and x > result[-1][1]):
                        result.append((t, x))
            self.anchors = result

    def align(self, signal, count, complete=False):
        """Score through the available lookahead, commit only the emitted samples."""
        active = np.flatnonzero(signal[:, -2] > .05)
        if not len(active):
            self.elapsed += count
            return np.full(count, -1), np.zeros(count)
        begin = int(active[0]) if self.cursor < 0 else 0
        if begin >= count:
            self.elapsed += count
            return np.full(count, -1), np.zeros(count)
        end = int(active[-1]) + 1
        n = end - begin
        reference = self.reference
        cursor = self.cursor if self.cursor >= 0 else self.first
        t = np.arange(begin, end) + self.elapsed
        # A long silence belongs to one boundary. Never pay for a pause
        # by advancing a fixed number of syllables while nothing is heard.
        advance = np.ones(n)
        silence = self.pending_silence
        for k, strength in enumerate(signal[begin:end, -2]):
            silence = silence + 1 if strength < .05 else 0
            if silence > 6:
                advance[k] = 0
            if k + begin < count:
                self.pending_silence = silence
        age = advance.cumsum()
        prior = cursor + age * self.rate
        if complete and self.cursor < 0 and n > 1:
            prior = self.first + (self.last - self.first)*(age-age[0])/max(1, age[-1]-age[0])
        confidence = np.zeros(n)
        if self.anchors:
            at, landmark = np.asarray(self.anchors).T
            confidence = np.clip(1 - np.maximum(t-at[-1], at[0]-t)/16, 0, 1)
            guided = np.interp(t, at, landmark)
            guided += np.minimum(t-at[0], 0)*self.rate + np.maximum(t-at[-1], 0)*self.rate
            prior = prior + confidence*(guided-prior)
        prior = np.clip(prior, cursor, self.last)
        # Costs remain banded even for long recordings. Unlike taking the
        # cheapest prefix every frame, traceback can undo an early vowel
        # choice when the next consonant arrives.
        max_step = 4
        band = 96 if complete else 36
        lo, hi = cursor, cursor + 1
        previous = np.zeros(1)
        path = []
        steps = np.array([.106, 0., .073, .225, .39])[:, None]
        lanes = np.arange(max_step+1)[:, None]
        for k in range(n):
            low = max(cursor, min(hi - 1, int(prior[k])-band))
            high = min(self.last+1, hi+max_step, max(low+1, int(prior[k])+band))
            idx = np.arange(low, high)
            pred = idx - lo - lanes
            costs = previous[np.clip(pred, 0, len(previous)-1)] + steps
            costs[(pred < 0) | (pred >= len(previous))] = np.inf
            branch = costs.argmin(axis=0)
            values = costs.min(axis=0)
            delta = reference[low:high] - signal[begin+k]
            values += np.einsum('ij,ij->i', delta, delta)
            weight = (.006 if complete else .003) + .051*confidence[k]
            values += weight*np.abs(idx-prior[k])
            previous = values - values.min()
            lo, hi = low, high
            path.append((low, branch.astype(np.uint8)))
        best = int((previous + (.18 if complete else .014)*abs(idx-prior[-1])).argmin()) + lo
        route = np.full(count, -1)
        support = np.zeros(count)
        for k in range(n-1, -1, -1):
            left, branch = path[k]
            if k + begin < count:
                route[k+begin] = best
                support[k+begin] = confidence[k]
            best -= int(branch[best-left])
        valid = route[route >= 0]
        if len(valid):
            self.cursor = int(valid[-1])
            if len(valid) >= 4:
                rate = (self.cursor-cursor) / max(1, age[len(valid)-1])
                self.rate = .84*self.rate + .16*np.clip(rate, .5, 2.)
        self.elapsed += count
        route[signal[:count, -2] < .05] = -1
        return route, support
