# 阿央调试页接入 OpenLipSync

管理后台用现有的播报音频驱动阿央。API 服务将每一段已通过审核的音频同时交给播放器和 OpenLipSync，浏览器在数字人舞台上合成口型。语音供应商、审核和打断由宿主管理。这里用到的推理进程只读本机管道，接入时可以关闭独立工作台。

## 准备人物

1. 在 OpenLipSync 项目执行 `npm ci` 和 `npm run build:web`。宿主使用 `dist/sdk/openlipsync.js`。语音编码器、人物检测器和拟合参数的准备方法见[开发与验证](engineering.md#本地工作台验收)。
2. 用 `python -m backend.actor profile` 后跟按顺序排列的人物照片，第一张为自然闭口的正脸。将返回数组的 `file` 指向相对配置文件的图片路径。内置阿央使用十张照片，口型标定同时服务三种合成方案。
3. 对每一个实际播放的视频运行 `python -m backend.actor action clip.webm`，将返回的 JSON 保存为动作轨迹。完整视频和裁剪版分别标定。静态形象用 `python -m backend.actor portrait portrait.png`，读取返回数组中的首帧。
4. 用 `createOpenLipSync({ canvas, profile, quality: 'balanced' })` 创建播放器。私有素材可以传入已认证的配置响应 `Response` 并指定 `credentials: 'include'`，图片需与配置响应同源。接口详见[浏览器接入](integration.md)。

## 给已有语音生成轨迹

宿主启动 `python -X utf8 -u -m backend.driver`。标准输入和输出均使用 UTF-8，每行一个 JSON 对象。启动成功后读取 `ready=true`、协议 `version=1` 和实际加载的 `engineVersion`。一个音频片段对应一个正整数 `id`，不同片段可以交错输入。

| 操作 | 宿主发送                                     | 进程返回                                                            |
| ---- | -------------------------------------------- | ------------------------------------------------------------------- |
| 开始 | `op=start`、`id`、`language` 和可选的 `text` | `version=1`、`neutral`、`language` 和是否启用发音对齐的 `phonetics` |
| 追加 | `op=audio`、`id` 和 `pcm`                    | 输入足够后返回一个或多个含 `startMs`、`stepMs`、`frames` 的数据块   |
| 结束 | `op=end` 和 `id`                             | 补齐尾帧后返回 `done=true`                                          |
| 打断 | `op=abort` 和 `id`                           | 释放该段，宿主同时丢弃该轮已排队的帧                                |

每条片段响应带有同一个 `id`。音频是 16 kHz、单声道、PCM16 小端字节的 Base64 编码，不含文件头。一个片段最长 120 秒，文本最多 4096 个字符，单进程允许 16 个活动片段。开头已发送的 MP3 字节不能重复送入解码器。收到 `error` 时终止该段，保留原声播放。

`language` 接受 `zh-CN`、`yue-HK` 和 `en-US`。可用 `OPENLIPSYNC_FITS` 指定存放 `zh-CN.npz`、`yue-HK.npz`、`en-US.npz` 的目录。省略时使用工作区内三段示例的 `speech-fit-v2.npz`，对应关系见 [driver.py](../backend/driver.py)。这些文件和语音模型需要单独准备。服务端使用本地 CPU 预测口型，浏览器通过 WebGL 合成画面。

可在 `op=audio` 的 `subtitles` 数组中随音频传入词时标，也可以在音频解码前单独传入。每个对象包含 `text_begin` 与 `timestamped_words` 数组，每个词包含 `word_begin`、`word_end`（本片段内的 Unicode 码点起止位置，左闭右开）和 `time_begin`、`time_end`（相对本片段开头的毫秒数）。同一句的累计时标按 `text_begin` 更新。缺少时标时仍可直接发送 PCM。音频和文字应对应同一次合成。

## 两个时间轴

- 口型轨迹的时间从每段音频的 0 毫秒起算，步长为 20 毫秒。用 `startMs + i * stepMs` 还原时间，按当前片段的实际播放进度采样。暂停时冻结，拖动时重新采样。
- 动作轨迹使用视频当前画面的时间。优先采用 `requestVideoFrameCallback` 的 `mediaTime`，视频循环后不重置语音时间。静态人物传入 `{ image, frame }`。
- 将语音轨迹和人物动作分别作为 `player.draw` 的 `track` 与 `actor`。返回值表示是否成功提交画面，`player.mouthOpen` 表示首次可见开口的判断条件。`player.atRest` 或渲染失败时恢复原画面，避免双重轮廓。调用 `locateMouth(actor)` 可以在同一帧截取原动作和合成结果。退出舞台时调用 `dispose()`。

## 阿央调试页的约定

阿央的标识是 `zhi-jin`。管理后台在原播报请求的 `Accept` 中追加 `openlipsync=1`，按 `turnId` 和 `segment` 分发 `openlipsync` 事件。父页面和同源预览用 `museum-guide-mouth-v1` 传递重置、轨迹和采样消息，用 `run` 隔离重播和打断。首次真正开口才发出 `museum-mouth-painted`，预热不计时。

调试页只播放动作中添加的视频，照片作为人物标定与纹理素材。回播时按引擎版本验证本地缓存，缺少匹配轨迹时只重算录音口型。缺少推理服务时按音频估算开口，WebGL 不可用时继续播放原动作和声音。
