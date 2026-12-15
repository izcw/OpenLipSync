"""Test timing and phonemic contrasts without a speech provider or eSpeak."""
import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
import american
from mandarin import demo_landmarks, phone_intervals, targets_for


class PronunciationTest(unittest.TestCase):
    def test_checked_codas_borrow_from_the_vowel(self):
        for coda in ("p", "t", "k"):
            with self.subTest(coda=coda):
                events = phone_intervals("yue", [10, 250, 250], ["aa", coda, ""], 290)
                self.assertEqual(events, [(10, 202, "aa"), (202, 250, coda), (250, 290, "")])
                self.assertEqual(demo_landmarks(events),
                                 {"onset": "aa", "coda": coda, "vowels": [(10, 202)]})
                _, _, lips = targets_for("yue", events)
                if coda == "p":
                    self.assertEqual(lips[2, 0], 0)
                else:
                    self.assertGreater(lips[2, 0], 0)
        # A non-zero coda already has its own timing.
        self.assertEqual(phone_intervals("yue", [30, 90], ["i", "t"], 120)[-1], (90, 120, "t"))

    def test_rounded_palatal_glide_only_in_the_right_context(self):
        for locale in ("cmn", "yue"):
            _, _, lips = targets_for(locale, [(20, 80, "j"), (80, 140, "y")])
            self.assertLess(lips[1, 1], .9)
            self.assertGreater(lips[1, 2], 0)
            np.testing.assert_array_equal(lips[1], lips[2])
        _, _, unrounded = targets_for("en-us", [(20, 80, "j"), (80, 140, "a")])
        self.assertLessEqual(unrounded[1, 2], 0)

    def test_english_vowels_and_contact(self):
        def oral(phone):
            return american.segments(phone)[0][0]

        self.assertLess(oral("ɚ")[3], oral("ə")[3] - .25)
        self.assertGreater(oral("θ")[3], oral("s")[3])
        self.assertGreater(oral("ð")[3], oral("s")[3])
        self.assertEqual(american.segments("v")[0][1][-1], 1)
        for phone, transition in (("dʒ", 36), ("aɪ", 63)):
            times, _, _ = targets_for("en-us", [(0, 100, phone)])
            self.assertEqual(times[-1], transition)
