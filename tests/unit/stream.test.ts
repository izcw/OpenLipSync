import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodePcm, speechPackets } from '../../src/web/stream.ts';

test('NDJSON survives split UTF-8 code points, CRLF and a final unterminated line', async () => {
  const bytes = new TextEncoder().encode('{"error":"音频"}\r\n\n{"done":true}');
  const input = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  });
  const received = [];
  for await (const item of speechPackets(input)) received.push(item);
  assert.deepEqual(received, [{ error: '音频' }, { done: true }]);
  assert.equal(input.locked, false);
});

test('PCM16 keeps exact signed sample values and rejects partial bytes', () => {
  assert.deepEqual([...decodePcm('AIAAAP9/')], [-32768, 0, 32767]);
  assert.throws(() => decodePcm('AA=='));
  assert.throws(() => decodePcm(''));
});
