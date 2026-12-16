"""Run the native eSpeak callback in isolation, without importing the ML stack."""
import ctypes as ct
import json
from pathlib import Path
import sys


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
    starts, phones, offsets, chunks = [], [], [], []

    @ct.CFUNCTYPE(ct.c_int, ct.POINTER(ct.c_short), ct.c_int, ct.POINTER(Event))
    def receive(samples, count, events):
        if samples and count:
            chunks.append(ct.string_at(samples, count * 2))
        i = 0
        while events[i].kind:
            event = events[i]
            if event.kind == 7:
                starts.append(event.ms)
                # Positions refer to the input text, not the synthesized PCM.
                offsets.append(max(0, event.pos - 1))
                phones.append(event.id.phone.decode('utf8', 'replace'))
            i += 1
        return 0

    dll.espeak_SetSynthCallback(receive)
    if dll.espeak_Synth(text, len(text) + 1, 0, 1, 0, flags, None, None):
        raise RuntimeError('发音参考生成失败。')
    # A compact, line-delimited header followed by raw mono signed 16-bit PCM.
    header = json.dumps((rate, starts, phones, offsets), separators=(",", ":"))
    sys.stdout.buffer.write(header.encode("ascii") + b"\n")
    sys.stdout.buffer.write(b"".join(chunks))


if __name__ == "__main__":
    synth_reference(sys.stdin.buffer.read(), sys.argv[1])
