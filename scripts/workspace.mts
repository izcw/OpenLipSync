import { basename, dirname, join, resolve } from 'node:path';

// Only the optional workbench and its acceptance fixtures use the media
// tree. A standalone checkout must never write two levels above itself.
export const project = resolve(import.meta.dirname, '..');
const parent = dirname(project);
export const root = resolve(
  process.env.OPENLIPSYNC_WORKSPACE ||
    (basename(parent) === 'experiments' ? dirname(parent) : join(project, '.local')),
);
export const data = join(root, 'output', '口型网格实验');
export const evidence = join(data, '验收');
export const portraits = join(root, 'output', '数字人动作', '阿央', '正面嘴型参考');
export const ffmpeg = process.env.OPENLIPSYNC_FFMPEG || join(root, 'tools', 'ffmpeg', 'ffmpeg.exe');
