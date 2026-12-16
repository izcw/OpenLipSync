"""Sample clock behaviour independent of TTS, a network or a particular voice."""
import unittest
from unittest.mock import patch

import numpy as np

from backend.pcm import PcmWindows, align_speech_frames
from backend.phonetics.alignment import SpeechClock, acoustic_features, word_landmarks
from backend.phonetics.mandarin import Pronunciation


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

    def test_cantonese_syllabic_nasals_and_following_vowel(self):
        low, vowel = syllable(225, 12), syllable(1250, 12)

        def drive(text, samples, starts, phones, offsets):
            audio = samples.tobytes()
            with patch('backend.phonetics.mandarin.phonemes',
                       return_value=(audio, 16000, starts, phones, offsets)):
                guide = Pronunciation(text, 'yue')
            output = [{} for _ in range(len(samples)//320)]
            align_speech_frames(output, guide, audio, complete=True)
            return guide, np.array([frame['phonation'] for frame in output])

        # The worker uses phonetic markup only for the isolated character.
        isolated, m = drive('唔', low, [0], ['ˈm̩'], [2])
        self.assertEqual(isolated.clock.offsets, [0])
        _, ng = drive('五', low, [0], ['ˈnɡ'], [0])
        _, phrase = drive('唔好', np.r_[low, vowel], [0, 240], ['ˈnɡ', 'o'], [0, 1])
        for voiced in (m, phrase):
            self.assertTrue((voiced[3:9, 0] > .9).all())
            self.assertTrue((voiced[3:9, 2:] > .95).all())
        self.assertTrue((ng[3:9, 2] == 0).all())
        self.assertTrue((phrase[15:21, 2] == 0).all())
        self.assertGreater(phrase[15:21, 1].mean(), .7)

        # A delayed word mark must not clamp a vowel to a low nasal target.
        _, high = drive('唔', vowel, [0], ['ˈnɡ'], [0])
        self.assertGreater(high[3:9, 1].mean(), .7)
        self.assertLess(high[3:9, 2].mean(), .1)
        normal, _ = drive('媽', np.r_[low, vowel], [0, 240], ['m', 'a'], [0, 0])
        self.assertTrue((normal.syllabic == '').all())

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
