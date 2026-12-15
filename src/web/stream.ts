import type { Language, Frame, Point } from './openlipsync.js';

const SAMPLE_RATE = 16000;
interface Segment {
  at: number;
  offset: number;
  duration: number;
}

type Packet =
  | { error: string }
  | { done: true }
  | { neutral: Point[] }
  | { start: number; pcm: string; stepMs: number; frames: Frame[] };

export function decodePcm(encoded: string): Int16Array {
  const fromBase64 = (
    Uint8Array as typeof Uint8Array & {
      fromBase64?: (data: string) => Uint8Array;
    }
  ).fromBase64;
  let bytes: Uint8Array;
  if (fromBase64) {
    bytes = fromBase64(encoded);
  } else {
    const binary = atob(encoded);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  }
  if (!bytes.length || bytes.length % 2) throw Error('语音样本不完整。');
  return new Int16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2);
}

// Each NDJSON record can span arbitrary transport chunks, even inside a
// multi-byte UTF-8 character. The final record need not end with a newline.
export async function* speechPackets(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      let start = 0;
      for (;;) {
        const end = pending.indexOf('\n', start);
        if (end === -1 && !done) break;
        const line = pending.slice(start, end < 0 ? undefined : end).trim();
        if (line) yield JSON.parse(line) as Packet;
        if (end < 0) return;
        start = end + 1;
      }
      pending = pending.slice(start);
      if (pending.length > 8 * 1024 * 1024) throw Error('语音数据包过大。');
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

// The clock stores one continuous span per uninterrupted run, not one per
// packet. Hold the last pose during an underrun and never run ahead of audio.
export function startStream(
  text: string,
  reference: string,
  onNeutral: (value: Point[]) => void,
  onBlock: (start: number, frames: Frame[], stepMs: number) => void,
  language: Language = 'zh-CN',
  authorization?: () => Promise<Record<string, string>>,
) {
  const started = performance.now();
  const context = new AudioContext({ latencyHint: 'interactive' }),
    abort = new AbortController(),
    segments: Segment[] = [];
  let ended = false,
    stopped = false,
    firstAudio: number | null = null,
    firstPacket: number | null = null,
    scheduled = 0,
    position = 0,
    blocks = 0,
    poseCount = 0;
  const clock = {
    get currentTime() {
      if (stopped) return position;
      const stamp = context.getOutputTimestamp?.();
      const now =
        stamp?.performanceTime !== undefined &&
        stamp.performanceTime > 0 &&
        stamp.contextTime !== undefined &&
        context.state === 'running'
          ? Math.min(
              context.currentTime,
              stamp.contextTime + Math.max(0, performance.now() - stamp.performanceTime) / 1000,
            )
          : context.currentTime;
      for (let i = segments.length - 1; i >= 0; i--) {
        const s = segments[i];
        if (now < s.at) continue;
        position = Math.max(position, s.offset + Math.min(s.duration, now - s.at));
        break;
      }
      return position;
    },
    get duration() {
      return scheduled / SAMPLE_RATE;
    },
    get ended() {
      return ended && !stopped && clock.currentTime + 1e-7 >= clock.duration;
    },
    get paused() {
      return stopped || clock.ended;
    },
    pause() {
      if (stopped) return;
      stopped = true;
      abort.abort();
      if (context.state !== 'closed') context.close().catch(() => {});
    },
  };
  async function read() {
    try {
      // Resume and issue the request in the same activation as the button.
      const [res] = await Promise.all([
        Promise.resolve(authorization?.()).then((headers) =>
          fetch('/api/speech-stream', {
            method: 'POST',
            signal: abort.signal,
            redirect: 'error',
            headers: { 'Content-Type': 'application/json', ...headers },
            body: JSON.stringify({ text, reference, language }),
          }),
        ),
        context.resume(),
      ]);
      if (!res.ok) throw Error((await res.json()).detail || '语音请求失败。');
      if (!res.body) throw Error('语音流为空');
      for await (const item of speechPackets(res.body)) {
        abort.signal.throwIfAborted();
        if ('error' in item) throw Error(item.error);
        if ('done' in item) {
          ended = true;
          break;
        }
        if ('neutral' in item) {
          if (scheduled) throw Error('语音轨迹重复初始化。');
          onNeutral(item.neutral);
          continue;
        }
        firstPacket ??= Math.round(performance.now() - started);
        if (item.start !== scheduled || item.stepMs !== 20) throw Error('语音包时间不连续。');
        const pcm = decodePcm(item.pcm);
        if (!Array.isArray(item.frames) || item.frames.length !== Math.ceil(pcm.length / 320))
          throw Error('语音与口型帧数量不匹配。');
        const buffer = context.createBuffer(1, pcm.length, SAMPLE_RATE);
        const floats = buffer.getChannelData(0);
        for (let i = 0; i < pcm.length; i++) floats[i] = pcm[i] / 32768;
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        onBlock(item.start, item.frames, item.stepMs);
        poseCount += item.frames.length;
        const last = segments.at(-1);
        const now = context.currentTime;
        const lead = last ? 0.045 : Math.min(0.045, Math.max(0.022, context.baseLatency || 0));
        const contiguous = last && last.at + last.duration >= now;
        const at = contiguous ? last.at + last.duration : now + lead;
        scheduled += pcm.length;
        blocks++;
        if (contiguous) last.duration = clock.duration - last.offset;
        else segments.push({ at, offset: item.start / SAMPLE_RATE, duration: buffer.duration });
        source.start(at);
        firstAudio ??= Math.round(performance.now() - started + (at - now) * 1000);
      }
      if (!ended || !blocks) throw Error('语音流未完整返回。');
      return {
        firstPacket,
        firstAudio,
        underruns: segments.length - 1,
        blocks,
        duration: clock.duration,
        poseCount,
      };
    } catch (e) {
      clock.pause();
      throw e;
    }
  }
  return { clock, read };
}
