import type { Language, Frame, Point } from './openlipsync.js';
interface Segment {
  at: number;
  offset: number;
  duration: number;
}
// Schedule PCM on the audio output clock. Any network underrun holds the matching pose.
export async function startStream(
  text: string,
  reference: string,
  onNeutral: (value: Point[]) => void,
  onBlock: (start: number, frames: Frame[], stepMs: number) => void,
  language: Language = 'zh-CN',
) {
  const context = new AudioContext(),
    abort = new AbortController(),
    segments: Segment[] = [];
  const started = performance.now();
  let ended = false,
    stopped = false,
    firstAudio: number | null = null,
    underruns = 0,
    poseCount = 0;
  const clock = {
    get currentTime() {
      // Track samples at the output device, accounting for buffered audio.
      // Cap extrapolation when the browser temporarily suspends its clock.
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
        if (now >= s.at) return s.offset + Math.min(s.duration, now - s.at);
      }
      return 0;
    },
    get duration() {
      const s = segments.at(-1);
      return s ? s.offset + s.duration : 0;
    },
    get ended() {
      return ended && !stopped && clock.currentTime >= clock.duration;
    },
    get paused() {
      return stopped || (ended && clock.currentTime >= clock.duration);
    },
    pause() {
      stopped = true;
      abort.abort();
      if (context.state !== 'closed') context.close().catch(() => {});
    },
  };
  try {
    await context.resume();
  } catch (e) {
    clock.pause();
    throw e;
  }
  async function read() {
    try {
      const res = await fetch('/api/speech-stream', {
        method: 'POST',
        signal: abort.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, reference, language }),
      });
      if (!res.ok) throw Error((await res.json()).detail || '语音请求失败。');
      if (!res.body) throw Error('语音流为空');
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let pending = '';
      while (true) {
        const packet = await reader.read();
        if (packet.done) break;
        pending += packet.value;
        const lines = pending.split('\n');
        pending = lines.pop()!;
        for (const line of lines) {
          const item = JSON.parse(line);
          if (item.error) throw Error(item.error);
          if (item.neutral) onNeutral(item.neutral);
          if (item.done) {
            ended = true;
            continue;
          }
          if (!item.pcm) continue;
          const bytes = Uint8Array.from(atob(item.pcm), (c) => c.charCodeAt(0));
          const pcm = new Int16Array(bytes.buffer),
            buffer = context.createBuffer(1, pcm.length, 16000);
          const floats = buffer.getChannelData(0);
          for (let i = 0; i < pcm.length; i++) floats[i] = pcm[i] / 32768;
          const last = segments.at(-1),
            prevEnd = last ? last.at + last.duration : 0;
          if (last && prevEnd < context.currentTime) underruns++;
          // Preserve contiguous samples even when a packet arrives just
          // before its deadline. Re-buffer only after a real underrun.
          const lead = last ? 0.045 : Math.min(0.045, Math.max(0.022, context.baseLatency || 0));
          const at = last && prevEnd >= context.currentTime ? prevEnd : context.currentTime + lead;
          const source = context.createBufferSource();
          source.buffer = buffer;
          source.connect(context.destination);
          onBlock(item.start, item.frames, item.stepMs);
          poseCount += item.frames.length;
          segments.push({ at, offset: item.start / 16000, duration: buffer.duration });
          source.start(at);
          if (firstAudio === null)
            firstAudio = Math.round(performance.now() - started + (at - context.currentTime) * 1000);
        }
      }
      if (!ended || !segments.length) throw Error('语音流未完整返回。');
      return { firstAudio, underruns, blocks: segments.length, duration: clock.duration, poseCount };
    } catch (e) {
      clock.pause();
      throw e;
    }
  }
  return { clock, read };
}
