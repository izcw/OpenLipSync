import { projectedMouthWidth } from './geometry.js';
import { resetPortraitOptics } from './material.js';
import { longClips } from './references.js';
import { referenceMesh } from './reference-mesh.js';
import { loadOralModel } from './anatomy.js';
import { loadProfile, lastFrame, sampleSpeech } from './profile.js';
import { portraitMaterial, stage, topology, enamelExposure } from './render.js';
import { startStream } from './stream.js';
import { bindTabs, selectTab } from './tabs.js';
import { setupVoiceKey } from './voice-key.js';
import { control as $, errorMessage } from './dom.js';
import { stabilizeCapture, bridgeOcclusions, recoverActorPoses } from './capture.js';
import { version, type Track, type Frame, type Language, type Quality } from './openlipsync.js';
import type { Demo, MaterialSample } from './types.js';
import { prepareDemo, articulate } from './demo.js';
type Operation = () => Promise<unknown>;
type Realtime = Awaited<ReturnType<typeof startStream>>;
type PhoneGroups = Record<string, Record<string, string>>;
interface Person {
  name: string;
  labels?: string[];
  videoId?: string;
}
const isLanguage = (value: string | undefined): value is Language =>
  value === 'zh-CN' || value === 'en-US' || value === 'yue-HK';
$('engineVersion').textContent = 'v' + version;
document.title = 'OpenLipSync ' + version + ' · 数字人实时唇形同步';
const ref = $('ref'),
  audio = $('audio'),
  notice = $('state');
let track: Track,
  reference: Track,
  referenceId: string,
  profile: MaterialSample[],
  media: HTMLMediaElement | Realtime['clock'] = ref,
  sentenceTrack: Track | null = null,
  synthesis: AbortController | null = null,
  dirty = true,
  previous = -1,
  busy = false;
const overlay = referenceMesh(ref, $('traceCanvas'), $('traceMessage'), () => {
  dirty = true;
});
function syncFaceMesh() {
  if (reference) void overlay.load(referenceId, reference.times, $('traceFace').checked);
}
const quality = $('quality');
const help = $('quality-help');
let showPixels = false;
help.addEventListener('toggle', () => {
  showPixels = help.matches(':popover-open');
  if (showPixels) dirty = true;
});
const savedQuality = localStorage.getItem('rigQuality');
if (savedQuality && ['basic', 'balanced', 'detail'].includes(savedQuality)) quality.value = savedQuality;
quality.onchange = () => {
  dirty = true;
  localStorage.setItem('rigQuality', quality.value);
};
await loadOralModel();
const scene = stage($('mesh'), $('result'), () => {
  dirty = true;
});
const action = $('action');
let actionTrack: Track | null = null,
  profileId: string;
let liveClock: Realtime['clock'] | null = null,
  actionPTS: number | null = null,
  paint = 0,
  inputCount = 0,
  intervalStart = 0,
  lastStats = 0;
let openingStart: number | null = null;
function durationLabel(ms: number) {
  return ms <= 1000 ? Math.round(ms) + ' ms' : (ms / 1000).toFixed(2) + ' s';
}
function resetMetrics(start = false) {
  openingStart = start ? performance.now() : null;
  intervalStart = paint = inputCount = 0;
  $('firstOpen').textContent = start ? '等待中' : '—';
  delete $('firstOpen').dataset.ms;
  $('renderRate').textContent = $('sampleRate').textContent = '—';
  delete $('rates').dataset.renderFps;
  delete $('rates').dataset.inputFps;
}
const actionFrame = Object.assign(document.createElement('canvas'), { revision: 0, mediaTime: 0 }),
  actionPixels = actionFrame.getContext('2d')!;
let referencePTS: number | null = null;
let referenceIdle = true;
ref.addEventListener('seeked', () => {
  dirty = true;
});
ref.addEventListener('play', () => {
  referenceIdle = false;
  dirty = true;
});
ref.addEventListener('seeking', () => {
  if (ref.currentTime > 0) {
    referenceIdle = false;
    dirty = true;
  }
});
if (ref.requestVideoFrameCallback) {
  const presented: VideoFrameRequestCallback = (_, meta) => {
    referencePTS = meta.mediaTime;
    dirty = true;
    ref.requestVideoFrameCallback(presented);
  };
  ref.requestVideoFrameCallback(presented);
}
function cacheActorFrame(stamp: number) {
  if (action.readyState < 2) return;
  // Keep frame and landmarks on the video's native pixel grid. The layout,
  // device pixel ratio and close-up toggle affect only presentation.
  const w = action.videoWidth,
    h = action.videoHeight;
  if (actionFrame.width !== w || actionFrame.height !== h) {
    actionFrame.width = w;
    actionFrame.height = h;
  }
  actionPixels.globalCompositeOperation = 'copy';
  actionPixels.drawImage(action, 0, 0, w, h);
  actionFrame.revision = (actionFrame.revision || 0) + 1;
  actionFrame.mediaTime = stamp;
  actionPTS = stamp;
  dirty = true;
}
if (action.requestVideoFrameCallback) {
  const presented: VideoFrameRequestCallback = (_, meta) => {
    cacheActorFrame(meta.mediaTime);
    action.requestVideoFrameCallback(presented);
  };
  action.requestVideoFrameCallback(presented);
}
function message(s: string, error = false) {
  notice.textContent = s;
  notice.classList.toggle('error', error);
}
async function json<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, options);
  if (!res.ok) {
    let data;
    try {
      data = await res.json();
    } catch {}
    throw Error(typeof data?.detail === 'string' ? data.detail : '请求失败（' + res.status + '）');
  }
  return res.json();
}
function actorMessage(s: string, error = false) {
  $('actorFeedback').hidden = false;
  $('actorStatus').textContent = s;
  $('actorStatus').classList.toggle('error', error);
}
const actorOperation = (status: string, fn: Operation) => operation(status, fn, actorMessage);
async function operation(status: string, fn: Operation, report = message) {
  if (busy) return;
  busy = true;
  cancelVoice();
  stopDemo();
  media.pause();
  resetMetrics();
  report(status);
  const controls = document.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>(
    '.driver-tabs button,.voice-actions button,#voiceLanguage,.library button,.library input,.library select,#play,#step,#prevStep',
  );
  controls.forEach((el) => (el.disabled = true));
  try {
    await fn();
  } catch (e) {
    resetMetrics();
    report(errorMessage(e), true);
  } finally {
    busy = false;
    controls.forEach((el) => (el.disabled = false));
    updateUpload();
  }
}
const people = new Map<string, Person>([
  [
    'ayang',
    {
      name: '阿央',
      labels: '自然闭口 自然微张 AH-啊 EE-衣 OO-乌 OH-哦 F-唇齿 M-闭合 S-咝音露齿 L-舌尖上抬'.split(' '),
    },
  ],
]);
const actions = new Map<string, Person>();
// Earlier versions also saved built-in clips as uploads.
const retiredClips = new Set([
  'b755025252840bf4453ec281fcc3f22a',
  '9fb44add38366175eeed519ed9d52c8a',
  '31e063ce61f04570df4655469cda04e3',
  'ad7d1f22af0cd7bc33568c9b46aacf9b',
  '4208228b60636b0d12cee4afc6151b36',
  '302cfe1a8d7c3f7687f64f4f89d211f1',
  '0d565b31635a17dafdf40971228a38f7',
  '7949843b4316e57cf90c1eeac91502ca',
  '06ce0f1b6bd0a6d6fbf3187f12573f75',
  '90597a5b2fcb8f2ab1c59a01dc97dde4',
  '383963d2633354d455185eef5a4d277e',
]);
for (const [key, [id, label]] of Object.entries(longClips)) {
  const button = $(key);
  button.title = label;
  button.onclick = () => operation('载入长视频…', () => setReference(id, label));
}
const maxActions = 3;
const officialIds = new Set(Object.values(longClips).map(([id]) => id));
const initialActions = new Map([
  ['demo', { name: '阿央' }],
  ['xingyun', { name: '星云' }],
]);
const actionKey = 'rigPersonalActions';
const migrating = localStorage.getItem(actionKey) === null;
for (const [key, map] of [
  ['rigPeople', people],
  [migrating ? 'rigActions' : actionKey, actions],
] as const) {
  try {
    for (const [id, entry] of JSON.parse(localStorage.getItem(key) || '[]')) {
      if (map === actions) {
        if (actions.size >= maxActions || officialIds.has(id) || retiredClips.has(id)) continue;
        if (initialActions.has(id)) {
          actions.set(id, initialActions.get(id)!);
          continue;
        }
      }
      if (/^[0-9a-f]{32}$/.test(id) && typeof entry.name === 'string') map.set(id, entry);
    }
  } catch {}
}
function remember(key: string, map: Map<string, Person>) {
  try {
    localStorage.setItem(key, JSON.stringify([...map]));
  } catch {}
}
if (migrating) {
  for (const [id, entry] of initialActions) if (actions.size < maxActions) actions.set(id, entry);
  remember(actionKey, actions);
}
function updateUpload() {
  const full = actions.size >= maxActions;
  $('upload').disabled = busy || full;
  $('uploadText').textContent = full ? '已满 3 个，删除后可上传' : '上传动作';
  $('actionCount').textContent = actions.size + ' / ' + maxActions;
}
function refreshActions() {
  for (const [key, [id]] of Object.entries(longClips))
    $(key).setAttribute('aria-pressed', String(id === referenceId));
  const list = $('personalActions');
  list.replaceChildren();
  for (const [id, { name }] of actions) {
    const card = document.createElement('div'),
      pick = document.createElement('button'),
      remove = document.createElement('button');
    pick.id = id === 'xingyun' ? 'star' : id === 'demo' ? 'demo' : 'clip-' + id;
    pick.textContent = pick.title = name;
    pick.setAttribute('aria-pressed', String(id === referenceId));
    pick.onclick = () => operation('切换动作…', () => setReference(id, name));
    remove.className = 'remove-clip';
    remove.textContent = '×';
    remove.title = '删除个人动作 ' + name;
    remove.setAttribute('aria-label', remove.title);
    remove.onclick = async () => {
      if (busy || !confirm('从本浏览器的个人动作中删除「' + name + '」？')) return;
      if (referenceId === id) {
        await operation('切换到普通话示例…', () => setReference(...longClips.zhStudio));
        if (referenceId === id) return;
      }
      actions.delete(id);
      remember(actionKey, actions);
      refreshActions();
    };
    card.append(pick, remove);
    list.append(card);
  }
  updateUpload();
}
refreshActions();
// Only this demo limits the visible roster. Keep older profiles in the library.
const maxPeople = 3;
let slots: string[] = [];
try {
  slots = JSON.parse(localStorage.getItem('rigSlots') || 'null');
} catch {}
const currentPerson = localStorage.getItem('rigProfile') || 'ayang';
slots = [
  ...new Set([
    'ayang',
    ...(Array.isArray(slots) ? slots : [currentPerson, ...Array.from(people.keys()).reverse()]),
  ]),
]
  .filter((id) => people.has(id))
  .slice(0, maxPeople);
let addingPerson = false;
function showPeople() {
  const list = $('personList');
  list.replaceChildren();
  for (let i = 0; i < maxPeople; i++) {
    const id = slots[i],
      card = document.createElement('button');
    if (!id) {
      card.className = 'add-person';
      card.textContent = '添加人物';
      card.title = $('replacePerson').title;
      card.setAttribute('aria-describedby', 'personFormats');
      card.onclick = () => {
        addingPerson = true;
        $('photos').click();
      };
    } else {
      const image = new Image(),
        name = document.createElement('span');
      if (id === 'ayang') card.id = 'ayang';
      image.src = '/data/' + id + '/sample-0.jpg';
      image.alt = '';
      card.dataset.person = id;
      card.setAttribute('aria-pressed', String(id === profileId));
      name.textContent = card.title = people.get(id)!.name;
      card.append(image, name);
      card.onclick = () =>
        actorOperation('切换人物…', async () => {
          await character(id);
          actorMessage('人物已就绪');
        });
    }
    list.append(card);
  }
}
$('replacePerson').onclick = () => {
  addingPerson = false;
  if (profileId === 'ayang' && slots.length === maxPeople) {
    actorMessage('已满三人，请先选中要替换的自定义人物。', true);
    return;
  }
  $('photos').click();
};
$('photos').oncancel = () => {
  addingPerson = false;
};
$('openAssets').onclick = () => $('assets').showModal();
$('closeAssets').onclick = () => $('assets').close();
function showAssets(person: Person) {
  showPeople();
  $('assetTitle').textContent = person.name + ' · 口型素材';
  $('assetCards').replaceChildren(
    ...profile.map((sample, i) => {
      const card = document.createElement('div'),
        view = document.createElement('button'),
        image = new Image();
      const title = String(i + 1).padStart(2, '0') + ' · ' + (person.labels?.[i] || sample.file);
      image.src = sample.image.src;
      image.alt = title;
      view.title = '查看大图';
      view.append(image, document.createTextNode(title));
      view.onclick = () => {
        $('lightbox').querySelector('img')!.src = image.src;
        $('lightbox').showModal();
      };
      const label = document.createElement('label'),
        input = document.createElement('input');
      label.className = 'upload';
      label.textContent = '更换照片';
      input.type = 'file';
      input.accept = 'image/*';
      input.onchange = () => {
        const file = input.files?.[0];
        input.value = '';
        if (!file) return;
        if (profileId === 'ayang' && slots.length === maxPeople) {
          $('assets').close();
          actorMessage('阿央的修改需另存为新人物，当前三个位置已满。', true);
          return;
        }
        $('assets').close();
        actorOperation('正在重新拟合口型…', async () => {
          const files = await Promise.all(
            profile.map(async (p, j) => {
              if (i === j) return file;
              const r = await fetch(p.image.src);
              if (!r.ok) throw Error('无法读取原照片');
              return new File([await r.blob()], p.file, { type: 'image/jpeg' });
            }),
          );
          const id = await upload('/api/profile', files, 'files');
          const labels = profile.map((p, j) => (j === i ? file.name : person.labels?.[j] || p.file));
          await character(id, {
            name: profileId === 'ayang' ? '阿央 · 自定义' : person.name,
            labels,
            videoId: person.videoId,
          });
          actorMessage('口型照片已更新');
          $('assets').showModal();
        });
      };
      label.append(input);
      card.append(view, label);
      return card;
    }),
  );
}
async function character(id: string, details?: Person, add = false) {
  const next = slots.slice();
  if (!next.includes(id)) {
    const index = add || profileId === 'ayang' ? -1 : next.indexOf(profileId);
    if (index > 0) next[index] = id;
    else if (next.length < maxPeople) next.push(id);
    else throw Error('请先选择要替换的自定义人物。');
  }
  const loaded = await loadProfile('/data/' + id + '/profile.json');
  if (id === 'ayang') {
    // Profile silhouette from the side reference, sampled every two image
    // pixels above the nasal base. The frontal mouth is about 29 px wide.
    if (loaded[0].nasalSurface)
      loaded[0].nasalSurface.profile = {
        step: 2 / 29,
        baseBehindLip: 1 / 29,
        relief: [0, 3, 6, 7, 7, 6, 4, 3, 1, 0, 0].map((px) => px / 29),
      };
    const lips = new Image();
    lips.src = new URL('./materials/ayang-front.png', import.meta.url).href;
    await lips.decode();
    loaded[0].meshLipImage = lips;
  }
  portraitMaterial(loaded, loaded[0].p, loaded[0].p);
  const videoId = id === 'ayang' ? 'action' : (details || people.get(id))?.videoId;
  const motion = videoId ? await json<Track>('/data/' + videoId + '/track.json') : null;
  action.pause();
  action.playbackRate = 1;
  actionPTS = null;
  resetPortraitOptics(actionFrame);
  actionTrack = motion;
  zoomPanels[1].style.removeProperty('--crop');
  if (motion) {
    recoverActorPoses(motion);
    action.src = '/data/' + videoId + '/' + (motion.actorFile || 'clip.mp4');
    action.loop = true;
    action.muted = true;
  } else action.removeAttribute('src');
  action.load();
  slots = next;
  localStorage.setItem('rigSlots', JSON.stringify(slots));
  profile = loaded;
  profileId = id;
  localStorage.setItem('rigProfile', id);
  dirty = true;
  if (details || !people.has(id)) people.set(id, details || { name: '人物 ' + people.size });
  remember('rigPeople', people);
  showAssets(people.get(id)!);

  $('samples').textContent = loaded.length + ' 张';
  $('personLabel').textContent =
    id === 'ayang'
      ? '阿央 · 抬手讲解原动作'
      : people.get(id)!.name + (motion ? ' · 视频头姿' : ' · 固定头姿');
}
async function setReference(id: string, label: string) {
  stopDemo();
  const data: Track = await json('/data/' + id + '/track.json');
  audio.pause();
  ref.pause();
  // The local recognizer supplies Mandarin tongue cues only.
  if (id === longClips.hkStudio[0] && data.tongueSource === 'asr') {
    for (const f of data.frames) if (f) delete f.tongue;
    data.tongueSource = 'visual';
  }
  stabilizeCapture(data);
  bridgeOcclusions(data);
  reference = track = data;
  referenceId = id;
  syncFaceMesh();
  media = ref;
  referenceIdle = true;
  referencePTS = null;
  ref.src = '/data/' + id + '/clip.mp4';
  ref.load();
  dirty = true;
  previous = -1;
  $('sourceLabel').textContent = label;
  localStorage.setItem('rigReference', JSON.stringify([id, label]));
  if (!officialIds.has(id) && !actions.has(id)) {
    actions.set(id, { name: label });
    remember(actionKey, actions);
  }
  refreshActions();
  const cues: Record<string, string> = {
    visual: '原声播放 · 舌位按嘴型估算',
    asr: '按原声识别的普通话驱动舌位',
    transcript: '使用已保存的舌位轨迹',
    unavailable: '原声识别未完成，舌位按口型估算',
    'no-speech': '未识别到语音',
  };
  message('视频轨迹已就绪 · ' + (cues[data.tongueSource ?? ''] || '无原声，舌位仅按口形估算'));
}
export { bridgeOcclusions, stabilizeCapture } from './capture.js';
async function upload(url: string, list: File[], field: string) {
  const form = new FormData();
  for (const file of list) form.append(field, file);
  const actor = url === '/api/profile',
    bar = $(actor ? 'actorProgress' : 'refProgress');
  const report = actor ? actorMessage : message;
  bar.hidden = false;
  bar.value = 0;
  const processing = () => {
    bar.removeAttribute('value');
    report(actor ? '上传完成，正在识别人脸并拟合口型…' : '上传完成，正在提取动作轨迹…');
  };
  try {
    return await new Promise<string>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', url);
      xhr.responseType = 'json';
      xhr.upload.onprogress = (e) => {
        if (!e.lengthComputable) return;
        bar.value = Math.floor((e.loaded / e.total) * 100);
        report('正在上传' + (actor ? '人物' : '动作') + ' · ' + bar.value + '%');
      };
      xhr.upload.onload = processing;
      xhr.onerror = xhr.onabort = () => reject(Error('上传中断，请重试。'));
      xhr.onload = () => {
        if (xhr.status === 200 && xhr.response?.id) resolve(xhr.response.id);
        else reject(Error(xhr.response?.detail || '上传失败（' + xhr.status + '）'));
      };
      xhr.send(form);
    });
  } finally {
    bar.hidden = true;
  }
}
$('upload').onchange = () => {
  const field = $('upload');
  if (actions.size >= maxActions) {
    field.value = '';
    return;
  }
  const f = field.files?.[0];
  field.value = '';
  if (f)
    operation('正在逐帧提取头姿和唇缘…', async () => {
      await setReference(await upload('/api/reference', [f], 'file'), f.name);
    });
};
$('photos').onchange = () => {
  const field = $('photos');
  const add = addingPerson;
  addingPerson = false;
  if ((add || profileId === 'ayang') && slots.length >= maxPeople) {
    field.value = '';
    actorMessage('请先选择要替换的自定义人物。', true);
    return;
  }
  const files = Array.from(field.files ?? []).sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true }),
  );
  field.value = '';
  if (files.length)
    actorOperation('正在拟合形象并建立口腔样本库…', async () => {
      const name =
        files[0].name.replace(/\.[^.]+$/, '').replace(/[-_ ]?0?1[-_ ]?.*$/, '') ||
        '人物 ' + (add || profileId === 'ayang' ? slots.length + 1 : slots.indexOf(profileId) + 1);
      const video = files.some(
        (f) => f.type.startsWith('video/') || /\.(webm|mp4|mov|m4v|avi|mkv|wmv)$/i.test(f.name),
      );
      if (video && files.length !== 1) throw Error('请单独选择一个人物视频。');
      if (video) actorMessage('正在提取视频头姿和口型素材…');
      const id = await upload('/api/profile', files, 'files');
      await character(id, video ? { name, videoId: id } : { name, labels: files.map((f) => f.name) }, add);
      actorMessage('角色校准完成');
    });
};
function voiceMessage(text: string, failed = false) {
  $('voiceStatus').textContent = text;
  $('voiceStatus').classList.toggle('error', failed);
}
// Keep the reference decoder and the last sentence paused in place when
// switching tabs. A live stream is single-use and must release its clock.
const driverTabs = [$('videoTab'), $('audioTab')];
function usePlayer(player: HTMLMediaElement) {
  media = player;
  track = player === ref ? reference : (sentenceTrack ?? reference);
  // The next keyboard event can arrive before the next animation frame.
  syncPlaybackControls();
  previous = -1;
  dirty = true;
}
function stopLive() {
  if (!liveClock) return;
  liveClock.pause();
  liveClock = null;
  usePlayer(audio);
  $('live').textContent = '实时试读';
  $('live').setAttribute('aria-pressed', 'false');
}
function cancelVoice() {
  if (liveClock || synthesis) voiceMessage('');
  stopLive();
  if (synthesis) {
    synthesis.abort();
    synthesis = null;
    $('speak').disabled = false;
    $('voicePanel').removeAttribute('aria-busy');
  }
}
function clearSentence() {
  if (!sentenceTrack) return;
  sentenceTrack = null;
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  if (media === audio) usePlayer(audio);
}
bindTabs(driverTabs, (tab) => {
  const video = tab === $('videoTab');
  if (busy || video === (media === ref)) return;
  cancelVoice();
  stopDemo();
  media.pause();
  action.pause();
  resetMetrics();
  usePlayer(video ? ref : audio);
  selectTab(driverTabs, tab);
  $('videoPanel').hidden = !video;
  $('traceOption').hidden = !video;
  $('voicePanel').hidden = video;
  $('modelHint').textContent = video ? '逐帧采样参考视频的口型' : '根据语音预测口型与舌位';
});
function speechReference() {
  return longClips[{ 'zh-CN': 'zhStudio', 'yue-HK': 'hkStudio', 'en-US': 'enStudio' }[language]][0];
}
function updateTextCount() {
  const input = $('text');
  $('textCount').textContent = input.value.length + ' / ' + input.maxLength;
}
$('text').oninput = () => {
  updateTextCount();
  cancelVoice();
  clearSentence();
  voiceMessage('');
  resetMetrics();
};
updateTextCount();
const voiceAuthorization = setupVoiceKey();
$('speak').onclick = async () => {
  if (busy || synthesis || media === ref) return;
  const text = $('text').value.trim();
  if (!text) return voiceMessage('请输入试读内容。', true);
  stopDemo();
  stopLive();
  clearSentence();
  action.pause();
  resetMetrics(true);
  const request = new AbortController();
  synthesis = request;
  dirty = true;
  const { signal } = request;
  $('speak').disabled = true;
  $('voicePanel').setAttribute('aria-busy', 'true');
  voiceMessage('正在合成语音并预测唇形…');
  try {
    const { id } = await json<{ id: string }>('/api/speech', {
      method: 'POST',
      signal,
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', ...(await voiceAuthorization()) },
      body: JSON.stringify({ text, reference: speechReference(), language }),
    });
    const generated = await json<Track>('/data/' + id + '/track.json', { signal });
    signal.throwIfAborted();
    sentenceTrack = generated;
    audio.src = '/data/' + id + '/speech.mp3';
    usePlayer(audio);
    voiceMessage('语音已就绪');
    await audio.play();
  } catch (e) {
    if (!signal.aborted) {
      resetMetrics();
      voiceMessage(errorMessage(e), true);
    }
  } finally {
    if (synthesis === request) {
      synthesis = null;
      dirty = true;
      $('speak').disabled = false;
      $('voicePanel').removeAttribute('aria-busy');
    }
  }
};
$('live').onclick = async () => {
  if (busy || media === ref) return;
  if (liveClock) {
    stopLive();
    resetMetrics();
    voiceMessage('已停止试读');
    return;
  }
  const text = $('text').value.trim();
  if (!text) {
    voiceMessage('请输入试读内容。', true);
    return;
  }
  stopDemo();
  cancelVoice();
  clearSentence();
  action.pause();
  resetMetrics(true);
  delete $('live').dataset.measurement;
  voiceMessage('正在连接实时语音…');
  let active: Realtime | undefined;
  try {
    active = startStream(
      text,
      speechReference(),
      (neutral) => {
        if (media !== active?.clock) return;
        track = { neutral, frames: [], times: [], coverage: 1 };
      },
      (sample, frames, stepMs) => {
        if (media !== active?.clock) return;
        if (!sample) voiceMessage('正在播放…');
        for (const [i, frame] of frames.entries()) {
          track.times.push(sample / 16 + i * stepMs);
          track.frames.push(frame);
        }
        dirty = true;
      },
      language,
      voiceAuthorization,
    );
    liveClock = media = active.clock;
    track = { neutral: reference.neutral, frames: [], times: [], coverage: 1 };
    syncPlaybackControls();
    previous = -1;
    $('live').textContent = '停止试读';
    $('live').setAttribute('aria-pressed', 'true');
    const result = await active.read();
    if (media === active.clock) {
      $('live').dataset.measurement = JSON.stringify(result);
      dirty = true;
      voiceMessage(
        '首包 ' +
          durationLabel(result.firstPacket ?? 0) +
          ' · 排定播放 ' +
          durationLabel(result.firstAudio ?? 0) +
          ' · 中断 ' +
          result.underruns +
          ' 次',
      );
    }
  } catch (e) {
    if (!active || media === active.clock) {
      stopLive();
      resetMetrics();
      voiceMessage(errorMessage(e), true);
    }
  }
};
const followMode = $('follow').elements.namedItem('pose') as RadioNodeList;
try {
  const mode = localStorage.getItem('rigHeadPose');
  if (mode && ['none', 'reference', 'actor'].includes(mode)) followMode.value = mode;
} catch {}
$('follow').onchange = () => {
  try {
    localStorage.setItem('rigHeadPose', followMode.value);
  } catch {}
  dirty = true;
};
const examples = new Map<string, Demo>(),
  phoneGroups = new Map<Language, PhoneGroups>();
const voice = $('demoVoice');
const slow = $('slowDemo');
slow.onchange = () => {
  voice.playbackRate = slow.checked ? 0.65 : 1;
  try {
    localStorage.setItem('rigSlowDemo', String(slow.checked));
  } catch {}
  if (activeExample() && voice.paused) playExample(selected);
};
try {
  slow.checked = localStorage.getItem('rigSlowDemo') === 'true';
} catch {}
let language: Language = 'zh-CN',
  group = '',
  selected = '',
  releaseStart: number | null = null,
  requestNumber = 0;
function setPhase(percent: number) {
  $('phase').value = String(Math.min(100, Math.max(0, percent)));
}
function stopDemo() {
  requestNumber++;
  voice.pause();
  releaseStart = null;
  selected = '';
  dirty = true;
  $('syllable').hidden = true;
  $('articulationHint').textContent = '';
  setPhase(0);

  for (const b of $('phoneCards').children) b.setAttribute('aria-pressed', 'false');
}
function renderCards() {
  const groups = phoneGroups.get(language) || {};
  $('phoneGroups').replaceChildren(
    ...Object.keys(groups).map((name) => {
      const b = document.createElement('button');
      b.textContent =
        language === 'en-US'
          ? { 元音: 'Vowels · 元音', 双元音: 'Diphthongs · 双元音', 辅音: 'Consonants · 辅音' }[name] || name
          : name;
      b.setAttribute('aria-pressed', String(name === group));
      b.onclick = () => {
        group = name;
        renderCards();
      };
      return b;
    }),
  );
  $('phoneCards').replaceChildren(
    ...Object.entries(groups[group] || {}).map(([key, word]) => {
      const b = document.createElement('button'),
        symbol = document.createElement('strong'),
        label = document.createElement('span');
      b.dataset.phone = key;
      b.lang = language;
      symbol.textContent = language === 'en-US' ? '/' + key + '/' : key;
      label.textContent = word;
      b.append(symbol, label);
      b.setAttribute('aria-pressed', String(selected === key));
      b.onclick = () => playExample(key);
      return b;
    }),
  );
}
const prompts: Record<Language, string> = {
  'zh-CN': $('text').defaultValue,
  'en-US': "Welcome to the museum. Let's take a closer look at this exhibit.",
  'yue-HK': '歡迎嚟到博物館，我哋一齊睇吓呢件展品啦。',
};
$('voiceLanguage').onchange = () => {
  const value = $('voiceLanguage').value;
  if (isLanguage(value))
    void switchLanguage($(({ 'zh-CN': 'zhTab', 'en-US': 'enTab', 'yue-HK': 'yueTab' } as const)[value]));
};
async function switchLanguage(tab: HTMLButtonElement) {
  if (!isLanguage(tab.dataset.lang)) return;
  stopDemo();
  if (language !== tab.dataset.lang) {
    cancelVoice();
    clearSentence();
    if (media === audio) resetMetrics();
    voiceMessage('');
    if ($('text').value === prompts[language]) $('text').value = prompts[tab.dataset.lang];
    updateTextCount();
  }
  language = tab.dataset.lang;
  $('voiceLanguage').value = language;
  $('text').lang = language;
  group = '';
  selectTab(languageTabs, tab);
  for (const book of document.querySelectorAll<HTMLAnchorElement>('[data-book]')) {
    book.hidden = book.dataset.book !== language;
  }
  $('phonePanel').setAttribute('aria-labelledby', tab.id);
  renderCards();
  const lang = language;
  try {
    if (!phoneGroups.has(lang)) {
      const groups: PhoneGroups = await json('/api/articulation?language=' + lang);
      if (lang === 'en-US' && !Object.values(groups).some((items) => 'θ' in items))
        throw Error('当前服务尚未加载美式音标，请更新口型实验服务。');
      phoneGroups.set(lang, groups);
    }
    if (language !== lang) return;
    group = Object.keys(phoneGroups.get(lang)!)[0];
    renderCards();
  } catch (e) {
    if (lang === language) message(errorMessage(e), true);
  }
}
const languageTabs = [...document.querySelectorAll<HTMLButtonElement>('[data-lang]')];
bindTabs(languageTabs, switchLanguage);
function activeExample() {
  return examples.get(language + '/' + selected);
}
async function playExample(key: string) {
  if (busy) return;
  cancelVoice();
  stopDemo();
  media.pause();
  selected = key;
  const ticket = requestNumber,
    id = language + '/' + key;
  renderCards();
  try {
    if (!examples.has(id))
      examples.set(
        id,
        await prepareDemo(
          language,
          key,
          await json('/api/articulation/' + encodeURIComponent(key) + '?language=' + language),
        ),
      );
    if (ticket !== requestNumber) return;
    const demo = activeExample()!;
    voice.src = demo.audio;
    $('articulationHint').textContent = demo.hint;
    $('syllable').hidden = false;
    dirty = true;
    voice.playbackRate = slow.checked ? 0.65 : 1;
    await voice.play();
  } catch (e) {
    if (ticket === requestNumber && !(e instanceof Error && e.name === 'AbortError')) {
      stopDemo();
      message(errorMessage(e), true);
    }
  }
}
function inspectedGesture(now: number) {
  const example = activeExample();
  if (!example) return {};
  if (!voice.paused)
    setPhase(
      (100 * voice.currentTime) / (voice.duration || (example.tongue.length * (example.stepMs ?? 20)) / 1000),
    );
  const sample = (Number($('phase').value) / 100) * (example.tongue.length - 1),
    i = Math.floor(sample);
  const interpolate = (poses: number[][]) =>
    poses[i].map((v, k) => {
      const next = poses[Math.min(i + 1, poses.length - 1)][k],
        t = sample - i;
      const slope = (a: number, b: number) => (a * b > 0 ? (2 * a * b) / (a + b) : 0);
      const left = slope(v - (poses[i - 1]?.[k] ?? v), next - v);
      const right = slope(next - v, (poses[i + 2]?.[k] ?? next) - next);
      return v + (next - v) * t * t * (3 - 2 * t) + t * (1 - t) * ((1 - t) * left - t * right);
    });
  const tongue = interpolate(example.tongue),
    lips = interpolate(example.lips);
  articulate(language, selected, tongue, lips);
  // The recording can end on a vowel. Ease into a sealed resting pose,
  // keeping the selected card available for replay and scrubbing.
  if (sample === example.tongue.length - 1) {
    const t = releaseStart === null ? 1 : Math.max(0, Math.min(1, (now - releaseStart) / 110));
    if (t === 1) releaseStart = null;
    const rest = t * t * (3 - 2 * t);
    return {
      tongue: tongue.map((v, k) => v * (1 - rest) + ([0.08, 0.12, 0.13, 0.1][k] ?? 0) * rest),
      lips: lips.map((v, k) => v * (1 - rest) + (k === 1 ? rest : 0)),
    };
  }
  return { tongue, lips };
}

voice.onended = () => {
  if (!voice.ended || !selected) return;
  setPhase(100);
  releaseStart = performance.now();
  dirty = true;
};
$('phase').oninput = () => {
  voice.pause();
  releaseStart = null;
  dirty = true;
};

function syncViewCards() {
  const anatomy = $('cutaway').checked;
  $('sectioned').disabled = !anatomy;
  dirty = true;
}
const modelIds = ['cutaway', 'wire', 'skin', 'sectioned', 'tongueGrid'] as const;
const viewIds = ['trace', 'traceFace', 'traceTeeth', ...modelIds] as const;
const viewKey = 'mouthRig.view.v2';
let savedView: Record<string, boolean> | null = null;
try {
  savedView = JSON.parse(localStorage.getItem(viewKey) || 'null');
  if (!savedView)
    savedView = { trace: JSON.parse(localStorage.getItem('mouthRig.view.v1') || 'null')?.trace };
} catch {}
for (const id of viewIds) {
  if (typeof savedView?.[id] === 'boolean') $(id).checked = savedView[id];
  $(id).onchange = () => {
    saveView();
    if (id === 'traceFace') syncFaceMesh();
  };
}
function saveView() {
  syncViewCards();
  try {
    localStorage.setItem(viewKey, JSON.stringify(Object.fromEntries(viewIds.map((k) => [k, $(k).checked]))));
  } catch {}
}
$('reset').onclick = () => {
  for (const id of modelIds) $(id).checked = $(id).defaultChecked;
  saveView();
  scene.reset();
};
syncViewCards();

const zoomPanels = [ref.parentElement!, $('result').parentElement!];
let closeup = false;
$('closeup').onclick = () => {
  closeup = !closeup;
  $('closeup').setAttribute('aria-pressed', String(closeup));
  for (const panel of zoomPanels) panel.classList.toggle('closeup', closeup);
  dirty = true;
};
function focusMouth(panel: HTMLElement, pose: Frame | null | undefined, w: number, h: number) {
  if (!pose?.p || !w || !h) {
    panel.style.removeProperty('--crop');
    return;
  }
  const boxW = panel.clientWidth,
    boxH = panel.clientHeight,
    fit = Math.min(boxW / w, boxH / h);
  if (!fit) return;
  const corners = [0, 10].map((i) => {
    const p = pose.p[i],
      r = pose.r;
    return [0, 3].map(
      (k, j) =>
        (pose.origin[j] * (j ? h : w) + w * pose.scale * (p[0] * r[k] + p[1] * r[k + 1] + p[2] * r[k + 2])) *
        fit,
    );
  });
  const dx = (corners[0][0] + corners[1][0] - w * fit) / 2;
  const dy = (corners[0][1] + corners[1][1] - h * fit) / 2;
  const span = Math.hypot(corners[1][0] - corners[0][0], corners[1][1] - corners[0][1]);
  const scale = Math.max(1, Math.min(12, (boxW * 0.46) / Math.max(1, span)));
  panel.style.setProperty('--crop', `scale(${scale}) translate(${-dx}px,${-dy}px)`);
  return { scale, dx, dy };
}
action.onerror = () => {
  if (action.hasAttribute('src')) actorMessage('浏览器无法播放人物视频，请检查视频编码。', true);
};
action.onloadeddata = () => (dirty = true);
action.onseeked = () => {
  if (action.paused && typeof action.requestVideoFrameCallback === 'function')
    cacheActorFrame(action.currentTime);
  dirty = true;
};
$('full').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch (e) {
    message(errorMessage(e), true);
  }
};
document.onfullscreenchange = () => {
  $('full').textContent = document.fullscreenElement ? '退出全屏' : '全屏';
  dirty = true;
};
document.addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (
    !(e.target instanceof HTMLElement) ||
    e.target.isContentEditable ||
    e.target.closest('textarea,select,input:not([type=range]),dialog,[role=textbox]')
  )
    return;
  e.preventDefault();
  if (!e.repeat) $('play').click();
});
$('play').onclick = () => {
  if (!track || !(media instanceof HTMLMediaElement) || (media === audio && !sentenceTrack)) return;
  if (media.paused) {
    stopDemo();
    resetMetrics(true);
    const player = media;
    player.play().catch((e) => {
      if (media !== player || e.name === 'AbortError') return;
      resetMetrics();
      (media === audio ? voiceMessage : message)(errorMessage(e), true);
    });
  } else media.pause();
};
function stepFrame(direction: number) {
  if (!track?.times.length || !(media instanceof HTMLMediaElement)) return;
  stopDemo();
  media.pause();
  if (openingStart !== null) resetMetrics();
  if (media === ref) referenceIdle = false;
  const times = track.times,
    i = lastFrame(times, media.currentTime * 1000 + 0.5);
  media.currentTime = times[Math.max(0, Math.min(times.length - 1, i + direction))] / 1000;
  dirty = true;
}
$('prevStep').onclick = () => stepFrame(-1);
$('step').onclick = () => stepFrame(1);
$('time').oninput = () => {
  if (track && media instanceof HTMLMediaElement && Number.isFinite(media.duration)) {
    if (selected) stopDemo();
    if (media === ref) referenceIdle = false;
    media.currentTime = Number($('time').value) * media.duration;
    dirty = true;
  }
};

new ResizeObserver(() => (dirty = true)).observe($('mesh'));
for (const player of [ref, audio])
  player.addEventListener('ended', () => {
    dirty = true;
  });
let lastResting = false,
  lastClockTime: number | undefined,
  lastClockDuration: number | undefined;
function setDisabled(id: 'time' | 'play' | 'prevStep' | 'step', value: boolean) {
  const control = $(id);
  if (control.disabled !== value) control.disabled = value;
}
function syncPlaybackControls() {
  const locked =
    busy || media === liveClock || (media === audio && !sentenceTrack) || !track?.frames.length || !profile;
  setDisabled('time', locked);
  setDisabled('play', locked);
  return locked;
}
function setLabel(id: string, value: string) {
  const label = $(id);
  if (label.textContent !== value) label.textContent = value;
}
function yaw(rotation: readonly number[] | null | undefined) {
  return rotation ? ((Math.atan2(rotation[2], rotation[8]) * 180) / Math.PI).toFixed(1) + '°' : '跟踪丢失';
}
function update(now = 0) {
  requestAnimationFrame(update);
  if (liveClock?.ended) {
    if (openingStart !== null) {
      $('firstOpen').textContent = '未检测到';
      openingStart = null;
    }
    stopLive();
  }
  const live = liveClock !== null && media === liveClock;
  const waiting = media === audio && !sentenceTrack;
  const locked = syncPlaybackControls();
  if (!track?.frames.length || !profile) {
    setDisabled('prevStep', locked);
    setDisabled('step', locked);
    return;
  }
  const t = media.currentTime || 0,
    videoFrame = media === ref;
  const presentedTime = videoFrame ? (referencePTS ?? t) : t;
  const i = lastFrame(track.times, presentedTime * 1000 + 0.5);
  setDisabled('prevStep', locked || i === 0);
  setDisabled('step', locked || i === track.times.length - 1);
  if (actionTrack && Number.isFinite(action.duration) && action.duration > 0) {
    if (action.readyState >= 2 && !action.seeking) {
      const when = presentedTime % action.duration;
      if (media.paused || busy) {
        if (!action.paused) action.pause();
        const times = actionTrack.times,
          index = lastFrame(times, when * 1000 + 0.5);
        const seek = (times[index] + (times[index + 1] ?? action.duration * 1000)) / 2000;
        if (
          lastFrame(times, (actionPTS ?? action.currentTime) * 1000 + 0.5) !== index &&
          Math.abs(action.currentTime - seek) > 0.0001
        )
          action.currentTime = seek;
      } else {
        // A native loop can straddle zero by a frame. Compare circular time
        // against the playback clock, not the last decoded reference frame.
        const duration = action.duration;
        let drift = (t % duration) - action.currentTime;
        drift -= Math.round(drift / duration) * duration;
        if (Math.abs(drift) > 0.35) action.currentTime = t % duration;
        const rate = Math.abs(drift) > 0.045 && Math.abs(drift) <= 0.35 ? 1 + drift * 0.35 : 1;
        if (Math.abs(action.playbackRate - rate) > 0.01) action.playbackRate = rate;
        if (action.paused) action.play().catch(() => {});
      }
    }
  } else if (!action.paused) action.pause();
  const resting = Boolean(media.ended || (media.paused && (videoFrame ? referenceIdle : live || t < 0.001)));
  // Video callbacks mark both presented frames dirty. Keep the previous
  // WebGL buffers between frames, but interpolate speech on every RAF.
  const decodedClock = videoFrame && referencePTS !== null && (!actionTrack || actionPTS !== null);
  if (
    i !== previous ||
    dirty ||
    (!media.paused && !decodedClock) ||
    releaseStart !== null ||
    !voice.paused ||
    resting !== lastResting
  ) {
    lastResting = resting;
    let target = null,
      untracked = null;
    // During seeks and loop buffering, keep the last complete RGBA frame
    // and its matching pose instead of falling back to a JPEG sample.
    if (actionTrack && (actionPTS !== null || action.readyState >= 2)) {
      // Sample the landmarks and the portrait pixels from the same presented
      // frame, including seeks, pauses and wraparound at the end of the clip.
      const stamp = actionPTS ?? action.currentTime;
      const pose = actionTrack.frames[lastFrame(actionTrack.times, stamp * 1000 + 0.5)];
      const image = actionPTS === null ? action : actionFrame;
      const pixels = {
        width: image instanceof HTMLVideoElement ? image.videoWidth : image.width,
        height: image instanceof HTMLVideoElement ? image.videoHeight : image.height,
        image,
      };
      if (pose && !pose.occluded) target = { ...pose, ...pixels };
      else untracked = pixels;
    }
    const actorPose = untracked ? null : (target ?? profile[0]);

    const f = videoFrame ? track.frames[i] : waiting ? null : sampleSpeech(track, i, t * 1000);
    const demo = inspectedGesture(now);
    const silent =
      !videoFrame &&
      f?.p.every((point, j) => point.every((v, k) => Math.abs(v - track.neutral[j][k]) < 1e-6));
    const referencePose = videoFrame
      ? f
      : reference?.frames[lastFrame(reference.times, (referencePTS ?? ref.currentTime) * 1000 + 0.5)];
    const viewRotation =
      followMode.value === 'actor'
        ? actorPose?.r
        : followMode.value === 'reference'
          ? referencePose?.r
          : null;
    const visibleOpening = scene.draw({
      frame: waiting ? { p: track.neutral } : f,
      neutral: track.neutral,
      samples: profile,
      follow: viewRotation ?? null,
      action: target,
      untracked,
      cutaway: $('cutaway').checked,
      wire: $('wire').checked,
      inspectTongue: demo.tongue,
      showSkin: $('skin').checked,
      sectioned: $('sectioned').checked,
      inspectLips: demo.lips,
      resting: resting || silent || Boolean(videoFrame && f?.atRest),
      tissues: $('cutaway').checked,
      tongueGrid: $('tongueGrid').checked,
      referenceVideo: videoFrame,
      language,
      exposure: videoFrame && f && !f.occluded && !resting && !ref.seeking ? enamelExposure(ref, f) : null,
      quality: quality.value as Quality,
    });
    if (showPixels) {
      const portrait = untracked ?? target ?? profile[0];
      const label =
        portrait.width +
        ' × ' +
        portrait.height +
        ' px · ' +
        (actorPose ? '嘴宽约 ' + Math.round(projectedMouthWidth(actorPose)) + ' px' : '跟踪丢失');
      if ($('portraitPixels').textContent !== label) $('portraitPixels').textContent = label;
    }
    if (videoFrame) {
      const camera = closeup
        ? focusMouth(zoomPanels[0], referencePose, ref.videoWidth, ref.videoHeight)
        : undefined;
      overlay.draw(
        f,
        i,
        {
          face: $('traceFace').checked,
          lips: $('trace').checked,
          teeth: $('traceTeeth').checked,
        },
        camera,
      );
    }
    // Hold the last crop during a dropout so the view doesn't jump to a
    // different scale when the same actor becomes visible again.
    if (closeup && actorPose) focusMouth(zoomPanels[1], actorPose, actorPose.width, actorPose.height);
    if (!media.paused && openingStart !== null && visibleOpening) {
      const elapsed = performance.now() - openingStart;
      $('firstOpen').dataset.ms = String(Math.round(elapsed));
      $('firstOpen').textContent = durationLabel(elapsed);
      openingStart = null;
    } else if (media.ended && openingStart !== null && !busy) {
      $('firstOpen').textContent = '未检测到';
      openingStart = null;
    }
    if (!media.paused && !waiting && (!live || t > 0)) {
      if (!intervalStart) {
        intervalStart = now;
      } else {
        paint++;
        if (f && i !== previous) inputCount++;
      }
      if (now - intervalStart >= ($('rates').dataset.renderFps ? 1000 : 500)) {
        const scale = 1000 / (now - intervalStart);
        $('renderRate').textContent = (paint * scale).toFixed(1);
        $('sampleRate').textContent = (inputCount * scale).toFixed(1);
        $('rates').dataset.renderFps = (paint * scale).toFixed(1);
        $('rates').dataset.inputFps = (inputCount * scale).toFixed(1);
        intervalStart = now;
        paint = inputCount = 0;
      }
    } else {
      intervalStart = 0;
      paint = inputCount = 0;
    }
    previous = i;
    dirty = false;
    if (media.paused || now - lastStats > 250) {
      lastStats = now;
      setLabel('sourceMetric', videoFrame ? '有效跟踪' : '音频驱动');
      setLabel(
        'coverage',
        videoFrame
          ? ((track.coverage ?? 0) * 100).toFixed(1) + '%'
          : live
            ? '实时试读'
            : synthesis
              ? '合成中'
              : waiting
                ? '待试读'
                : '整句合成',
      );
      setLabel('currentFrame', waiting ? '—' : i + 1 + ' / ' + track.frames.length);
      setLabel('lipVertices', String(topology.vertices));
      setLabel('oralVertices', String(topology.oralVertices));
      setLabel('meshYaw', followMode.value === 'none' ? '不跟随' : yaw(viewRotation));
      setLabel('portraitYaw', yaw(actorPose?.r));
    }
  }
  const duration = waiting
    ? 0
    : Number.isFinite(media.duration)
      ? media.duration
      : track.times.at(-1)! / 1000;
  if (t !== lastClockTime || duration !== lastClockDuration) {
    lastClockTime = t;
    lastClockDuration = duration;
    setLabel('clock', durationLabel(t * 1000) + ' / ' + durationLabel(duration * 1000));
    $('clock').dataset.seconds = String(t);
    $('time').value = String(duration ? t / duration : 0);
  }
  setLabel('play', media.paused ? '播放' : '暂停');
}
update();
switchLanguage($('zhTab'));
operation('正在载入实验…', async () => {
  const person = character(localStorage.getItem('rigProfile') || 'ayang').catch(() => character('ayang'));
  await person;
  try {
    const saved = JSON.parse(localStorage.getItem('rigReference') || 'null');
    if (saved && (actions.has(saved[0]) || officialIds.has(saved[0])))
      return await setReference(saved[0], saved[1]);
  } catch {}
  if (actions.has('demo')) await setReference('demo', '阿央 · 有声参考样片');
  else await setReference(...longClips.zhStudio);
});
