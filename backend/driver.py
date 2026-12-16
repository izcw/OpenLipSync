"""OpenLipSync v1 streaming driver for an application's existing audio.

Run as a private long-lived child, not a web server. stdin/stdout are NDJSON.
One id per audio segment; multiplexed callers never share PCM or alignment state.
"""
import base64
import json
import os
from pathlib import Path
from subprocess import SubprocessError
import sys
from time import monotonic

import numpy as np

from . import __version__
from .paths import STORE
from .pcm import PcmWindows, predict_packet
from .phonetics.mandarin import Pronunciation

LANGUAGES = {
    "zh-CN": ("cmn", "17750a77533b4c56108c0d8d98c1f11b"),
    "yue-HK": ("yue", "044b75a935e3b330720a0062f6005efa"),
    "en-US": ("en-us", "8abb53191f30c1fff53f0157bf59da76"),
}
MAX_BYTES = 120 * 32000
MAX_STREAMS = 16


def load_fit(language):
    folder = os.environ.get("OPENLIPSYNC_FITS")
    path = (Path(folder) / (language + ".npz") if folder else
            STORE / LANGUAGES[language][1] / "speech-fit-v2.npz")
    with np.load(path, allow_pickle=False) as data:
        return dict(data)


class Segment:
    def __init__(self, language, fit, text):
        self.language = language
        self.fit = fit
        self.windows = PcmWindows()
        self.size = 0
        self.last = monotonic()
        self.guide = None
        if text:
            try:
                self.guide = Pronunciation(text, LANGUAGES[language][0])
            except (OSError, ValueError, RuntimeError, IndexError, SubprocessError):
                # Missing dictionaries must not prevent acoustic prediction.
                pass

    def header(self):
        return {"version": 1, "engineVersion": __version__, "language": self.language,
                "neutral": self.fit["neutral"].tolist(),
                "phonetics": self.guide is not None}

    def push(self, pcm, done):
        self.last = monotonic()
        self.size += len(pcm)
        if self.size > MAX_BYTES:
            raise ValueError("Duration limit")
        for start, window, offset, count in self.windows.push(pcm, done):
            frames = predict_packet(window, offset, count, self.fit, self.guide)
            for frame in frames:
                frame["language"] = self.language
            yield {"startMs": start // 16, "stepMs": 20, "frames": frames}
        if done:
            yield {"done": True}


class Driver:
    def __init__(self, fits):
        self.fits = fits
        self.active = {}

    def handle(self, command):
        key = command["id"]
        op = command["op"]
        now = monotonic()
        self.active = {k: s for k, s in self.active.items() if now - s.last < 90}
        if op == "abort":
            self.active.pop(key, None)
            return
        if op == "start":
            if key in self.active or len(self.active) >= MAX_STREAMS:
                raise ValueError("Session limit")
            language = command["language"]
            text = command.get("text", "")
            if not isinstance(text, str) or len(text) > 4096:
                raise ValueError("Text limit")
            session = Segment(language, self.fits[language], text)
            self.active[key] = session
            yield session.header()
            return
        if op not in ("audio", "end"):
            raise ValueError("Unexpected operation")
        session = self.active[key]
        if session.guide is not None:
            for part in command.get("subtitles", []):
                session.guide.update_words(part)
        done = op == "end"
        if done:
            del self.active[key]
        yield from session.push(base64.b64decode(command.get("pcm", ""), validate=True), done)


def emit(value):
    print(json.dumps(value, separators=(",", ":"), allow_nan=False), flush=True)


def main():
    fits = {locale: load_fit(locale) for locale in LANGUAGES}
    # Load the encoder and prime both phases before reporting readiness.
    predict_packet(bytes(10240), 0, 2560, fits["zh-CN"], None)
    driver = Driver(fits)
    emit({"ready": True, "version": 1, "engineVersion": __version__})
    for line in sys.stdin.buffer:
        key = None
        try:
            command = json.loads(line)
            key = command["id"]
            if not isinstance(key, int) or key <= 0:
                raise ValueError("Invalid stream id")
            for packet in driver.handle(command):
                emit({"id": key, **packet})
        except Exception as error:
            if isinstance(key, int):
                driver.active.pop(key, None)
            # Deliberately do not echo any input, file paths, speech or credentials.
            emit({"id": key if isinstance(key, int) else None, "error": type(error).__name__})


if __name__ == "__main__":
    main()
