import readline from 'node:readline';
import { splitSpeech, StreamWords } from './stream-words.mjs';
const words = new StreamWords();
const key = process.env.MINIMAX_API_KEY;
delete process.env.MINIMAX_API_KEY;
if (!key) throw Error('MiniMax 密钥未配置');
const options = { headers: { Authorization: 'Bearer ' + key } };
const ws = new WebSocket('wss://api.minimax.cn/ws/v1/t2a_v2_bidi', options);
const io = readline.createInterface({ input: process.stdin });
const send = (p: object) => ws.send(JSON.stringify(p));
const publish = (p: object) => process.stdout.write(JSON.stringify(p) + '\n');
let pieces: string[] = [],
  submitted = false,
  ready = false,
  finished = false;
function fail(detail: string) {
  if (finished) return;
  finished = true;
  publish({ error: detail });
  io.close();
  ws.close();
  process.exitCode = 1;
}
function submit() {
  if (!ready || !pieces.length || submitted) return;
  submitted = true;
  send({ event: 'task_continue', text: pieces.shift() });
  if (pieces.length) send({ event: 'task_flush' });
  else send({ event: 'task_finish' });
}
io.on('line', (line) => {
  try {
    const { text }: { text: string } = JSON.parse(line);
    words.text = text;
    pieces = splitSpeech(text);
    submit();
  } catch {
    fail('MiniMax 流式文本无效');
  }
});
ws.addEventListener('message', (e) => {
  try {
    const p = JSON.parse(e.data);
    if (p.base_resp?.status_code || p.event === 'task_failed')
      return fail(
        'MiniMax ' + (p.base_resp?.status_code ?? '') + ' ' + (p.base_resp?.status_msg ?? '任务失败'),
      );
    if (p.event === 'connected_success')
      send({
        event: 'task_start',
        model: 'speech-2.8-turbo',
        subtitle_enable: true,
        subtitle_type: 'word_streaming',
        voice_setting: { voice_id: process.env.RIG_VOICE || 'Chinese (Mandarin)_Warm_Girl' },
        ...(process.env.RIG_BOOST ? { language_boost: process.env.RIG_BOOST } : {}),
        audio_setting: { format: 'pcm', sample_rate: 16000, channel: 1 },
      });
    if (p.event === 'task_started') {
      ready = true;
      publish({ ready: true });
      submit();
    }
    if (p.event === 'sentence_start') words.begin();
    if (p.data?.audio || p.data?.subtitle) {
      const pcm = Buffer.from(p.data.audio || '', 'hex');
      publish({ pcm: pcm.toString('base64'), subtitle: words.rebase(p.data.subtitle) });
      words.samples += pcm.length / 2;
    }
    if (p.event === 'task_flushed') {
      for (const text of pieces) send({ event: 'task_continue', text });
      pieces = [];
      send({ event: 'task_finish' });
    }
    if (p.event === 'task_finished') {
      finished = true;
      publish({ done: true });
      io.close();
      ws.close();
    }
  } catch {
    fail('MiniMax 流式协议错误');
  }
});
ws.addEventListener('error', () => fail('MiniMax WebSocket 连接失败'));
ws.addEventListener('close', () => {
  if (!finished) fail('MiniMax 连接已关闭');
  process.exit(process.exitCode ?? 0);
});
