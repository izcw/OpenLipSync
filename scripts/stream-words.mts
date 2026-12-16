// The bidi API reports times relative to each sentence, even after a flush.
// Count the decoded PCM samples, not wall time or the last token's end time.
type WordSpan = { time_begin: number; time_end: number; word_begin: number; word_end: number };
type Sentence = { text: string; text_begin: number; timestamped_words: WordSpan[] };

export function splitSpeech(text: string) {
  const parts: string[] = [];
  let start = 0;
  for (const match of text.matchAll(/[，。！？；、,.!?;\n]+/gu)) {
    const end = match.index + match[0].length;
    if (/^[.,]$/.test(match[0]) && /\d/.test(text[match.index - 1] ?? '') && /\d/.test(text[end] ?? ''))
      continue;
    if (text.slice(start, match.index).trim()) {
      parts.push(text.slice(start, end));
      start = end;
    }
  }
  if (start < text.length) parts.push(text.slice(start));
  return parts.length ? parts : [text];
}

export class StreamWords {
  text = '';
  samples = 0;
  private startMs = 0;
  private offset = 0;
  private next = 0;

  begin() {
    this.startMs = this.samples / 16;
    this.offset = this.next;
  }

  rebase(subtitle?: Sentence) {
    if (typeof subtitle?.text !== 'string' || !Array.isArray(subtitle.timestamped_words)) return;
    const text = subtitle.text.trim();
    const origin = subtitle.text_begin ?? 0;
    if (!text || !Number.isInteger(origin) || origin < 0 || subtitle.timestamped_words.length > 8192) return;
    const words = subtitle.timestamped_words.filter(
      (w) =>
        w &&
        Number.isFinite(w.time_begin) &&
        w.time_begin >= 0 &&
        Number.isFinite(w.time_end) &&
        w.time_end > w.time_begin &&
        Number.isInteger(w.word_begin) &&
        w.word_begin >= origin &&
        Number.isInteger(w.word_end) &&
        w.word_end > w.word_begin,
    );
    if (!words.length) return;
    // Match in the remaining input so repeated sentences retain distinct offsets.
    const at = this.text.indexOf(text, this.offset);
    if (at < 0) return; // Normalized numbers may differ. Keep the acoustic alignment.
    this.next = at + text.length;
    const delta =
      Array.from(this.text.slice(0, at)).length -
      origin -
      (subtitle.text.length - subtitle.text.trimStart().length);
    const stamp = this.startMs;
    return {
      text_begin: Math.max(0, delta + origin),
      timestamped_words: words.map(({ time_begin, time_end, word_begin, word_end }) => ({
        time_begin: time_begin + stamp,
        time_end: time_end + stamp,
        word_begin: word_begin + delta,
        word_end: word_end + delta,
      })),
    };
  }
}
