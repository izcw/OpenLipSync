import assert from 'node:assert/strict';
import { test } from 'node:test';
import { splitSpeech, StreamWords } from '../../scripts/stream-words.mts';

test('each repeated flush starts on its actual PCM sample, including sub-ms remainders', () => {
  const stream = new StreamWords();
  stream.text = '你好！ 你好！';
  const first = {
    text: '你好！',
    text_begin: 0,
    timestamped_words: [{ time_begin: 10, time_end: 170, word_begin: 0, word_end: 1 }],
  };
  stream.begin();
  assert.equal(stream.rebase(first)?.timestamped_words[0].word_begin, 0);
  stream.samples = 21548;
  // A cumulative update is still relative to the current sentence.
  assert.equal(stream.rebase(first)?.timestamped_words[0].time_begin, 10);
  stream.begin();
  assert.deepEqual(stream.rebase(first), {
    text_begin: 4,
    timestamped_words: [{ word_begin: 4, word_end: 5, time_begin: 1356.75, time_end: 1516.75 }],
  });
});

test('word offsets count Unicode characters, accept leading spaces and ignore malformed times', () => {
  const stream = new StreamWords();
  stream.text = '🥭。  Mango';
  stream.begin();
  const word = { time_begin: 0, time_end: 300, word_begin: 6, word_end: 11 };
  const sentence = { text: '  Mango', text_begin: 4, timestamped_words: [word] };
  assert.deepEqual(stream.rebase(sentence), {
    text_begin: 2,
    timestamped_words: [{ ...word, word_begin: 4, word_end: 9 }],
  });
  assert.equal(stream.rebase({ ...sentence, text: 'mismatch' }), undefined);
  assert.equal(stream.rebase({ ...sentence, timestamped_words: [{ ...word, time_end: NaN }] }), undefined);
  assert.equal(stream.rebase({ ...sentence, timestamped_words: [] }), undefined);
  assert.equal(stream.rebase(), undefined);
});

test('streaming does not split decimal and thousands separators', () => {
  assert.deepEqual(splitSpeech('约 1,234.56 元。下一句，完成！'), ['约 1,234.56 元。', '下一句，', '完成！']);
});
