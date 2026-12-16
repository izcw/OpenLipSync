"""Segment isolation and clock tests for an application feeding its own PCM."""
import base64
import unittest
from unittest.mock import patch

import numpy as np

from backend import driver


class HostAudioTest(unittest.TestCase):
    def setUp(self):
        self.worker = driver.Driver({lang: {"neutral": np.zeros((40, 3))} for lang in driver.LANGUAGES})

    def packets(self, key, op, data=b"", **options):
        return list(self.worker.handle(dict(
            id=key, op=op, pcm=base64.b64encode(data).decode("ascii"), **options)))

    @staticmethod
    def predict(window, offset, count, fit, guide):
        payload = window[offset:offset + count]
        return [{"marker": payload[i]} for i in range(0, count, 640)]

    @patch("backend.driver.predict_packet", side_effect=predict)
    def test_interleaved_odd_network_chunks_have_independent_monotone_clocks(self, _predict):
        total = 640 * 134 + 144
        streams = []
        for key, language in enumerate(driver.LANGUAGES, start=1):
            header, = self.packets(key, "start", language=language)
            self.assertEqual((1, language, False), (header["version"], header["language"], header["phonetics"]))
            self.assertEqual(header["engineVersion"], driver.__version__)
            streams.append((key, language, []))
        for start in range(0, total, 2501):
            for key, _, output in streams:
                output.extend(self.packets(key, "audio", bytes([key]) * min(2501, total-start)))
        for key, language, output in streams:
            self.assertTrue(output, "motion starts before end-of-stream")
            output.extend(self.packets(key, "end"))
            self.assertEqual(output.pop(), {"done": True})
            next_at = 0
            for packet in output:
                self.assertEqual((next_at, 20), (packet["startMs"], packet["stepMs"]))
                for frame in packet["frames"]:
                    self.assertEqual({"marker": key, "language": language}, frame)
                    next_at += 20
            self.assertEqual(next_at, 135 * 20)
        self.assertFalse(self.worker.active)

    def test_cancel_replacement_and_bad_packets(self):
        with patch("backend.driver.Pronunciation", side_effect=OSError):
            header, = self.packets(1, "start", language="zh-CN", text="八")
            self.assertFalse(header["phonetics"])
        self.packets(1, "audio", b"\x03")
        self.assertRaises(ValueError, self.packets, 1, "start", language="en-US")
        self.packets(1, "abort")
        self.assertRaises(KeyError, self.packets, 1, "end")
        self.assertRaises(ValueError, self.packets, 1, "start", language="zh-CN", text="x"*4097)
        self.packets(1, "start", language="yue-HK")
        self.assertRaises(ValueError, self.packets, 1, "end", b"\x01")
        self.assertFalse(self.worker.active)

    def test_worker_capacity_and_expiration(self):
        with patch("backend.driver.monotonic", return_value=1):
            for key in range(1, driver.MAX_STREAMS+1):
                self.packets(key, "start", language="zh-CN")
            self.assertRaises(ValueError, self.packets, 101, "start", language="en-US")
        with patch("backend.driver.monotonic", return_value=100):
            self.packets(101, "start", language="en-US")
            self.assertEqual(list(self.worker.active), [101])
