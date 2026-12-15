"""Offline protocol/clock tests for the optional Python workbench. No API key."""
import asyncio
import base64
import json
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

import numpy as np

from backend import media, server, tracking


def synthetic_fit():
    return dict(mean=np.zeros(2), scale=np.ones(2), weights=np.ones((2, 120)),
                baseline=np.zeros(120), neutral=np.zeros((40, 3)),
                lower=np.full(2, -1), upper=np.full(2, 1))


def reader_for(blocks, done=True):
    reader = asyncio.StreamReader(limit=8 * 1024 * 1024)
    for block in blocks:
        reader.feed_data(json.dumps({'pcm': base64.b64encode(block).decode()}).encode() + b'\n')
    if done:
        reader.feed_data(b'{"done":true}\n')
    reader.feed_eof()
    return reader


class FitTest(unittest.TestCase):
    def test_fit_cache_invalidates_when_source_changes(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            track = folder / "track.json"
            track.write_text(json.dumps(dict(hasAudio=True, frames=[{}] * 12)))
            (folder / "audio.pcm").write_bytes(bytes(512))
            np.savez(folder / "speech-fit.npz", **synthetic_fit())
            fit = server.speech_fit(folder)
            self.assertIs(fit, server.speech_fit(folder))
            self.assertFalse(fit['neutral'].flags.writeable)
            track.write_text(json.dumps(dict(hasAudio=False, frames=[])))
            with self.assertRaises(server.HTTPException) as exc:
                server.speech_fit(folder)
            self.assertEqual(exc.exception.status_code, 400)

    def test_range_preserves_both_recurrent_phases_and_final_silence(self):
        # Include even/odd starts, a non-zero block prefix and partial final sample window.
        pcm = np.arange(6768, dtype='<i2')
        pcm[-700:] = 0
        pcm = pcm.tobytes()

        def features(raw, times):
            return np.column_stack((times / 1000, np.full(len(times), len(raw) / 100000)))

        with patch.object(tracking, 'articulations', side_effect=features):
            fit = synthetic_fit()
            full = tracking.predict(pcm, fit, 20)
            self.assertEqual(full['frames'][-1]['p'], fit['neutral'].tolist())
            for i in (0, 1, 7, 8, 20, 22):
                part = tracking.predict(pcm, fit, 20, frame_start=i, frame_count=6)
                self.assertEqual(part['frames'], full['frames'][i:i + 6])
                self.assertEqual(part['times'], full['times'][i:i + 6])


    def test_context_is_time_based_and_stream_slices_match(self):
        samples = np.arange(16000, dtype='<i2').tobytes()

        def features(_, times):
            return np.column_stack((times / 1000, np.ones(len(times))))

        with patch.object(tracking, 'articulations', side_effect=features) as encoder:
            x = tracking.speech_features(samples, np.array([0., 40., 120., 180.]), 40)
            encoder.assert_called_once()
            np.testing.assert_allclose(x[:, 2], [0, 0, .08, .14])
            np.testing.assert_allclose(x[:, 4], x[:, 0] * x[:, 2])
            y = np.tile(x[:, :1, None], (1, 40, 3))
            fit = tracking.fit_features(x, y, np.zeros((40, 3)))
            full = tracking.predict(samples, fit, 20)
            for i in (1, 2, 5, 16, 23):
                part = tracking.predict(samples, fit, 20, frame_start=i, frame_count=11)
                self.assertEqual(part['frames'], full['frames'][i:i + 11])

    def test_pcm_padding_and_clock_correction(self):
        with tempfile.TemporaryDirectory() as tmp:
            clip = Path(tmp) / 'clip.mp4'
            clip.touch()
            reference = {'times': list(range(0, 2000, 40))}
            padding = bytes(32 * 2045)
            drifted = bytes(32 * 2200)
            aligned = bytes(32 * 2000)
            with patch.object(media, 'ff', return_value=aligned) as decoder:
                self.assertIs(media.synchronized_audio(clip, reference, padding), padding)
                decoder.assert_not_called()
                self.assertIs(media.synchronized_audio(clip, reference, drifted), aligned)
                self.assertIn('first_pts=0', ' '.join(map(str, decoder.call_args.args[0])))
                decoder.return_value = bytes(32 * 2500)
                self.assertIs(media.synchronized_audio(clip, reference, drifted), drifted)

    def test_cached_audio_can_refresh_without_external_tts(self):
        with tempfile.TemporaryDirectory() as tmp:
            store = Path(tmp)
            body = server.Speech(text='测试', reference='demo', language='zh-CN')
            with patch.object(server, 'STORE', store), patch.object(server, 'speech_fit', return_value={}), \
                    patch.object(server, 'synthesize', side_effect=lambda fit, text, key, lang, api_key: key):
                key = server.speech(body)
            folder = store / key
            folder.mkdir()
            (folder / 'track.json').write_text('{"tongueVersion": 6}')
            (folder / 'speech.mp3').write_bytes(b'voice')
            pcm = bytes(640)
            model = Mock(locale='zh-CN', **{'align.return_value': []})
            with patch.object(server, 'STORE', store), patch.object(server, 'speech_fit', return_value={}), \
                    patch.object(server, 'ff', return_value=pcm), patch.object(server, 'Pronunciation', return_value=model), \
                    patch.object(server, 'predict', return_value={'frames': []}) as predict, \
                    patch.object(server.requests, 'post', side_effect=AssertionError('unexpected TTS')):
                self.assertEqual(server.speech(body), {'id': key})
                self.assertEqual(server.speech(body), {'id': key})
                predict.assert_called_once_with(pcm, {}, 20)
            self.assertEqual((folder / 'speech.mp3').read_bytes(), b'voice')
            result = json.loads((folder / 'track.json').read_bytes())
            self.assertEqual(result['motionVersion'], server.MOTION_VERSION)


class SpeechKeyTest(unittest.IsolatedAsyncioTestCase):
    def test_malformed_override_does_not_fall_back_or_echo(self):
        with patch.object(server, 'KEY', 'test-service'):
            self.assertEqual(server.speech_key(None), 'test-service')
            for invalid in ('', 'Basic invalid-example', 'Bearer ', 'Bearer invalid-example extra',
                            'Bearer invalid-example\n'):
                with self.assertRaises(server.HTTPException) as response:
                    server.speech_key(invalid)
                self.assertEqual(response.exception.status_code, 400)
                self.assertNotIn('invalid-example', response.exception.detail)

    def test_sentence_uses_override_only_for_this_request(self):
        # Stop after the fake provider's response, before decoding or writing audio.
        with tempfile.TemporaryDirectory() as folder, patch.object(server, 'STORE', Path(folder)), \
                patch.object(server, 'KEY', 'test-service'), patch.object(server, 'speech_fit'), \
                patch.object(server, 'Pronunciation'), patch.object(server.requests, 'post') as post:
            post.return_value.json.return_value = {'base_resp': {'status_code': 1004}}
            for header, expected in [('Bearer test-personal', 'test-personal'), (None, 'test-service')]:
                with self.assertRaises(server.HTTPException) as response:
                    server.speech(server.Speech(text='测试'), header)
                self.assertEqual(response.exception.status_code, 502)
                self.assertNotIn(expected, response.exception.detail)
                params = post.call_args.kwargs
                self.assertEqual(params['headers']['Authorization'], 'Bearer ' + expected)
                self.assertNotIn(expected, json.dumps(params['json']))
            self.assertEqual(post.call_count, 2)
            self.assertEqual(list(Path(folder).iterdir()), [])

    async def test_stream_keys_are_isolated_between_requests_and_children(self):
        body = server.Speech(text='测试')
        with patch.object(server, 'KEY', 'test-service'), patch.object(server, 'speech_fit'), \
                patch.object(server, 'stream_packets', return_value=iter(())) as stream:
            await server.speech_stream(body, 'Bearer test-personal')
            await server.speech_stream(body)
            self.assertEqual([call.args[-1] for call in stream.call_args_list],
                             ['test-personal', 'test-service'])
        with patch.object(asyncio, 'create_subprocess_exec', new_callable=AsyncMock) as launch:
            await asyncio.gather(server.open_bridge('zh-CN', 'token-a'), server.open_bridge('en-US', 'token-b'))
            self.assertEqual({call.kwargs['env']['MINIMAX_API_KEY'] for call in launch.call_args_list},
                             {'token-a', 'token-b'})
            self.assertTrue(all('token-' not in str(call.args) for call in launch.call_args_list))


class StreamingTest(unittest.IsolatedAsyncioTestCase):
    async def test_tiny_first_packet_and_unaligned_last_packet(self):
        pcm = np.arange(83013, dtype='<i2').tobytes()
        blocks = [pcm[:10240], pcm[10240:17897], pcm[17897:97000], pcm[97000:]]
        reader = reader_for(blocks)
        cursor = 0

        def verify_window(window, offset, count, fit, guide):
            nonlocal cursor
            self.assertEqual(offset, min(cursor, server.HISTORY))
            self.assertEqual(window, pcm[cursor-offset:cursor+count+server.LOOKAHEAD])
            self.assertEqual(cursor % (2 * server.PCM_FRAME), 0)
            cursor += count
            return [{}] * ((count + 639) // 640)

        with patch.object(server, 'predict_packet', side_effect=verify_window):
            packets = [p async for p in server.audio_blocks(reader, {}, None)]
        self.assertEqual(packets.pop(), {'done': True})
        self.assertEqual(packets[1]['start'], 1280)
        self.assertEqual(cursor, len(pcm))
        output = bytearray()
        for packet in packets:
            self.assertEqual(packet['start'] * 2, len(output))
            data = base64.b64decode(packet['pcm'])
            self.assertEqual(len(packet['frames']), (len(data) + 639) // 640)
            output.extend(data)
        self.assertEqual(output, pcm)

    async def test_long_stream_preserves_samples_across_many_history_evictions(self):
        pcm = np.arange(640163, dtype='<i2').tobytes()
        chunks = [pcm[i:i+9431] for i in range(0, len(pcm), 9431)]
        total = 0

        def check(window, offset, count, fit, guide):
            self.assertLessEqual(offset, server.HISTORY)
            self.assertEqual(offset, min(total, server.HISTORY))
            self.assertEqual(window, pcm[total-offset:total+count+server.LOOKAHEAD])
            return [{}] * ((count+server.PCM_FRAME-1) // server.PCM_FRAME)

        with patch.object(server, 'predict_packet', side_effect=check):
            async for event in server.audio_blocks(reader_for(chunks), {}, None):
                if event.get('done'):
                    break
                block = base64.b64decode(event['pcm'])
                self.assertEqual(event['start']*2, total)
                self.assertEqual(block, pcm[total:total+len(block)])
                total += len(block)
        self.assertEqual(total, len(pcm))

    async def test_empty_truncated_and_corrupt(self):
        for reader in [reader_for([]), reader_for([b'1']), reader_for([b'12'], False)]:
            with self.assertRaises(ValueError):
                async for _ in server.audio_blocks(reader, {}, None):
                    self.fail("unexpected packet")

    async def test_handshake_overlaps_dictionary_and_disconnect_reaps_child(self):
        started = threading.Event()
        ready = threading.Event()

        def prepare(*args):
            started.set()
            self.assertTrue(ready.wait(2))
            return object()

        proc = SimpleNamespace(returncode=None, stdin=Mock(drain=AsyncMock()),
                               stdout=reader_for([]), kill=Mock(), wait=AsyncMock())

        async def open_bridge(language, api_key):
            self.assertEqual(api_key, "request-token")
            self.assertTrue(await asyncio.to_thread(started.wait, 2))
            proc.stdin.write.assert_not_called()
            ready.set()
            return proc

        with patch.object(server, 'open_bridge', open_bridge), patch.object(server, 'Pronunciation', prepare):
            response = server.stream_packets('你好', 'zh-CN', synthetic_fit(), 'request-token')
            self.assertIn('neutral', json.loads(await anext(response)))
            await response.aclose()
            proc.kill.assert_called_once()
            proc.wait.assert_awaited_once()

    async def test_dictionary_failure_never_submits_text(self):
        proc = SimpleNamespace(returncode=None, stdin=Mock(), kill=Mock(), wait=AsyncMock())
        with patch.object(server, 'open_bridge', AsyncMock(return_value=proc)), \
                patch.object(server, 'Pronunciation', side_effect=FileNotFoundError):
            events = [json.loads(line) async for line in server.stream_packets('你好', 'zh-CN', synthetic_fit(), 'request-token')]
        self.assertIn('error', events[0])
        proc.stdin.write.assert_not_called()
        proc.kill.assert_called_once()
        proc.wait.assert_awaited_once()


if __name__ == '__main__':
    unittest.main()
