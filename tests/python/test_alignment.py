"""Sample clock behaviour independent of TTS, a network or a particular voice."""
import unittest

import numpy as np

from backend.pcm import PcmWindows, align_speech_frames
from backend.phonetics.alignment import SpeechClock, acoustic_features, word_landmarks


def syllable(freq, ticks):
    t = np.arange(320*ticks) / 16000
    return (np.sin(t * (np.pi * 2 * freq))*7200).astype('<i2')


class AlignmentTests(unittest.TestCase):
    def test_known_landmarks_and_malformed_tail(self):
        events = [(0, 40, 'm'), (40, 160, 'a'), (160, 240, 'm'), (240, 320, 'a')]
        self.assertEqual(word_landmarks(events, [0]*4, '妈妈'), {0: 4.5, 1: 13.5})
        clock = SpeechClock(syllable(480, 16), events, [0]*4, '妈妈')
        token = dict(time_begin=0, time_end=180, word_begin=0, word_end=1)
        for part in (None, [], {}, {'timestamped_words': [None, dict(token, time_end=float('nan'))]}):
            clock.update_words(part)
        self.assertFalse(clock.anchors)
        clock.update_words({'timestamped_words': [token, dict(token, time_begin=180, time_end=330)]})
        self.assertEqual(len(clock.anchors), 1)
        self.assertAlmostEqual(clock.anchors[0][0], (330 + 100 - .33*330)/20 - .5)
        self.assertEqual(clock.anchors[0][1], 4.5)
        clock.update_words({'timestamped_words': [
            token, dict(token, time_begin=190, time_end=380, word_begin=1, word_end=2)]})
        self.assertEqual([v for _, v in clock.anchors], [4.5, 13.5])

    def test_streaming_silence_does_not_consume_the_next_syllable(self):
        samples = np.concatenate([syllable(480, 12), syllable(1300, 12)])
        clock = SpeechClock(samples, [(0, 240, 'a'), (240, 480, 'i')], [0, 1], '阿姨')
        early, _ = clock.align(acoustic_features(samples[:12*320]), 12)
        before = clock.cursor
        pause, _ = clock.align(acoustic_features(np.zeros(320*60)), 60)
        self.assertTrue((pause == -1).all())
        self.assertEqual(clock.cursor, before)
        late, _ = clock.align(acoustic_features(samples[12*320:]), 12)
        self.assertEqual(clock.elapsed, 84)
        self.assertTrue((np.diff(np.r_[early, late]) >= 0).all())
        self.assertGreater(late[-1], before)

    def test_short_tail_and_packet_boundaries_match_offline_acoustics(self):
        pcm = np.concatenate([syllable(520, 82), syllable(0, 46),
                              syllable(830, 74), syllable(0, 18), syllable(420, 1)[:130]]).tobytes()
        frames = [{} for _ in range((len(pcm)+639)//640)]
        align_speech_frames(frames, None, pcm, complete=True)
        stream = []
        packets = PcmWindows()
        for i in range(0, len(pcm), 3175):
            for sample, data, offset, count in packets.push(pcm[i:i+3175], i+3175 >= len(pcm)):
                self.assertEqual(sample, len(stream)*320)
                part = [{} for _ in range((count+639)//640)]
                align_speech_frames(part, None, data, offset=offset)
                stream.extend(part)
        self.assertEqual(len(stream), len(frames))
        self.assertEqual(frames[100]['phonation'], [0., 0., 0., 0.])
        self.assertEqual(stream, frames)
        self.assertGreater(stream[-1]['phonation'][0], 0)
