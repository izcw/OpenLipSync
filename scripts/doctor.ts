import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { longClips } from '../src/web/references.ts';
import { root, data, project, ffmpeg, portraits } from './workspace.mts';

// Only check file presence. Do not import Python modules, read credentials,
// connect to a service or modify any files in the selected workspace.
const [major, minor] = process.versions.node.split('.').map(Number);
let ready = major > 22 || (major === 22 && minor >= 18);
console.log('Node.js ' + process.version + (ready ? '' : ' 需要 22.18 或更高版本'));
function check(title: string, files: string[]) {
  const missing = files.filter((file) => !existsSync(file));
  console.log(title + (missing.length ? ' · 缺少以下文件或目录' : ' · 就绪'));
  for (const file of missing) console.log('  ' + file);
  return missing.length === 0;
}
const sdk = check('SDK 编译环境', [
  join(project, 'node_modules/typescript/bin/tsc'),
  join(project, 'node_modules/vite/package.json'),
  join(project, 'web/dental/tongue.glb'),
  join(project, 'web/materials/ayang-front.png'),
  join(project, 'web/materials/profile.json'),
]);
if (!sdk) console.log('请先在仓库根目录执行 npm ci，并核对仓库素材。');
ready = ready && sdk;
if (process.argv.includes('--workbench')) {
  const python =
    process.env.OPENLIPSYNC_PYTHON || join(root, 'tools/py-VideoMatting/.venv/Scripts/python.exe');
  const dictionary = process.env.OPENLIPSYNC_ESPEAK || join(project, '.deps/espeakng_loader');
  console.log('工作台资源目录 · ' + root);
  const dependencies = check('工作台工具与模型', [
    python,
    join(project, 'backend/__main__.py'),
    join(project, 'backend/phonetics/phoneme_worker.py'),
    ffmpeg,
    join(dictionary, 'espeak-ng.dll'),
    join(dictionary, 'espeak-ng-data'),
    join(root, 'experiments/musetalk15/face_landmarker.task'),
    join(root, 'experiments/DH_live/talkingface/models/audio2bs_lstm.py'),
    join(root, 'experiments/DH_live/checkpoint/lstm/lstm_model_epoch_325.pkl'),
  ]);
  const clips = check(
    '三语官方示例',
    Object.values(longClips).flatMap(([id]) =>
      ['clip.mp4', 'track.json'].map((name) => join(data, id, name)),
    ),
  );
  // initialize() can prepare a missing bundle when its original inputs exist.
  const library = join(root, 'experiments/口型驱动对比/web');
  const originals: Record<string, string[]> = {
    ayang: [portraits],
    action: [join(library, 'original.mp4')],
    demo: [join(library, 'gan.mp4'), join(library, 'reply-audio.mp3')],
    xingyun: [join(root, 'output/数字人调试/原唇纹理对照/星云与阿央-整头说话对比.mp4')],
  };
  const local = check(
    '本地人物与动作',
    Object.entries(originals).flatMap(([id, sources]) =>
      existsSync(join(data, id))
        ? (id === 'ayang' ? ['profile.json'] : ['clip.mp4', 'track.json']).map((file) => join(data, id, file))
        : sources,
    ),
  );
  ready = ready && dependencies && clips && local;
  if (!ready)
    console.log('请核对 OPENLIPSYNC_WORKSPACE 和 docs/engineering.md 中的配套资源。独立 SDK 无需工作台。');
}
if (!ready) process.exitCode = 1;
