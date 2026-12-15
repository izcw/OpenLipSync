# OpenLipSync 浏览器接入 v1

宿主负责音频、播放时钟、人物选择和生命周期。渲染器每次接收一组口型参数或一个时间点的轨迹，输出完整人物画布。运行时不需要挂载工作台，也不会主动播放音频或调用云服务。

## 部署与生命周期

通过 [npm 方式](../README.md#2-安装-typescript-sdk) 安装后，直接导入 `openlipsync-browser` 即可。包内置默认资源，首次创建播放器时并行初始化人物与舌体，同一页面的播放器共享模型。只导入模块不会创建画布或请求网络资源。

若要单独缓存静态文件，执行 `npm exec -- openlipsync-assets public/openlipsync` 并从部署的模块地址加载 SDK。请完整部署命令导出的目录，保留 `openlipsync.js`、它引用的子模块、`dental/` 和 `materials/` 的相对路径。发布清单由 `package.json` 的 `files` 字段统一维护。默认人物素材会在首次使用时加载。保留 [素材署名](../web/dental/ATTRIBUTION.md)。Vue/Vite 可以把这些文件放在 public/openlipsync 下。请使用 HTTP(S) 并正确提供 JS 模块的 MIME 类型。

```ts
import { apiVersion, createOpenLipSync, loadTrack } from '/openlipsync/openlipsync.js';
if (apiVersion !== 1) throw Error('不支持的 OpenLipSync 版本');
const canvas = document.querySelector<HTMLCanvasElement>('#avatar');
if (!canvas) throw Error('找不到画布');
const player = await createOpenLipSync({ canvas, quality: 'balanced' });
player.draw({ pose: { gap: 0.2, spread: 1, teeth: 0.09 } });
player.setQuality('detail'); // 下一次 draw 生效
player.draw();               // 恢复静态人物的闭口状态
// 组件卸载时先取消宿主的回调，再调用 player.dispose()
```

- 每个实例使用独立的空 canvas。初始化异步加载素材并画出第一帧。加载失败或 WebGL 不可用时捕获异常，保留原图或原视频。
- `quality` 选择合成方法，可用 `basic`、`balanced`（默认）、`detail`。完整类型见 [接口源码](../src/web/openlipsync.ts)。`dispose()` 可重复调用。销毁后使用新的 canvas 创建实例。
- `draw()` 同步返回绘制是否提交。人物正在跳转、视频未就绪或头姿缺失时返回 false 并保留上一帧。true 不代表嘴已经张开。参数越界或实例已释放会抛错。
- 浏览器暂时丢失 WebGL 上下文时，`draw()` 返回 `false`。宿主仍应按音频时间提交最新状态。浏览器恢复上下文后，播放器重建 GPU 资源并重绘最近一次的有效口型。若人物视频已跳到另一帧，会等宿主传入匹配的头姿再绘制。释放实例会移除恢复监听器。
- 同一帧只能选择 `pose` 或 `track`。每次传完整状态，不继承上一帧参数。没有后台定时器。无需每帧重新初始化。

## 合成方案和输出像素

| `quality` | 生成方式 | 适用场景 |
| --- | --- | --- |
| `basic` 唇部形变 | 用三维网格调整当前画面里的唇形，按张口幅度和人物光线渲染口腔 | 单张照片或算力有限 |
| `balanced` 素材融合 | 按开口、嘴宽、嘴角和唇高组合人物的口型素材 | 日常播报，默认方案 |
| `detail` 精细渲染 | 进一步计算唇缘遮挡、牙齿反光与切缘透光。能从清晰露牙素材中估计人物牙色和牙列轮廓 | 近景或素材细节充足时 |

三种方案都使用人物自己的像素和光线。渲染器先生成口型和口腔细节，再按人物嘴部的实际像素宽度和实测边缘清晰度融合。相同 1080p 画布里的全身人物和面部特写，可以有不同的嘴部细节。参考视频仅提供动作信息。

直接传原始人物照片或已解码的 `actor.video`。SDK 按照片的 `naturalWidth × naturalHeight` 或视频的 `videoWidth × videoHeight` 设置输出画布，并保留人物素材的透明度。标定数据应和人物图像保持相同构图与宽高比。宿主用 CSS 设置显示大小，避免在 `draw()` 后写 `canvas.width` 或 `canvas.height` 清空画面。切换方案后用相同的 `timeMs` 再绘制一次即可对比。

## 实时参数

| pose 字段 | 范围与默认值 | 含义 |
| --- | --- | --- |
| gap | 0–0.55，默认 0 | 内唇间距除以人物基准嘴宽 |
| spread | 0.65–1.4，默认 1 | 横向宽度倍率 |
| purse | 0–0.15，默认 0 | 收圆与前突控制量 |
| contact | 0–1，默认 0 | 下唇接触上齿的强度 |
| teeth | 0–0.48，省略时由开口估计 | 上下门齿目标间距，相对嘴宽 |
| tongue | 可选，四个有限数 | 使用引擎已有的舌头控制向量，未知时省略 |

`gap` 不是音量。语音需要上游生成参数或轨迹。默认照片只能提供一种纹理。

## 轨迹和视频

`loadTrack(url)` 负责请求并校验完整轨迹。若业务端已有解码后的 JSON，例如通过 WebSocket 收到一条完整轨迹，可直接调用 `parseTrack(value)`。这两种入口都返回 `Track`。在接收数据时校验一次，随后把结果传给 `draw`，不要在逐帧回调里反复解析。输入无效时抛出 `TypeError`，帧和时间点的索引从 0 开始。

| 字段 | 数据格式 |
| --- | --- |
| `times`、`frames` | 非空且等长，时间为非负毫秒，允许相邻时间相同，取最后一帧。丢失的帧用 `null` 占位。 |
| `neutral`、`p` | 各 40 个三维点，每点三个有限数值。 |
| `r`、`origin`、`scale` | 按行排列的 9 个旋转矩阵分量、二维原点、正数缩放。 |
| `tongue`、`guideLips`、`guideGap` | 可选。四维舌位、四维唇形引导、目标开口。引导依次为张口、宽度倍率、收圆和唇齿接触。 |
| `expression`、`tissue` | 可选。10 个表情系数和 4 个三维口周位移。 |
| `language` | 可选。`zh-CN`、`yue-HK` 或 `en-US`。 |

### 用音频驱动

```ts
// 使用工作台服务时，audio 与 track 来自同一份整句合成结果。
const track = await loadTrack('/data/' + speechId + '/track.json');
let raf;
function tick() {
  player.draw({ track, timeMs: audio.currentTime * 1000, source: 'speech' });
  if (!audio.paused) raf = requestAnimationFrame(tick);
}
audio.onplay = tick;
audio.onpause = () => cancelAnimationFrame(raf);
audio.onended = () => player.draw();
```

`times` 是递增的毫秒时间数组，与 `frames` 等长。`neutral` 和帧的 `p` 均为局部坐标中的 40 个三维点，先外唇后内唇，顺序见 [tracking.py](../backend/tracking.py) 的 OUTER 和 INNER。直接使用服务输出，避免把屏幕像素当作局部坐标。语音按相邻帧插值，参考动作传 `source: 'video'` 按呈现时间采样。超过末帧保持最后状态，结束和打断由宿主复位。独立模块不读取参考画面像素，也不执行工作台的参考牙齿亮度采样。

```ts
// video 是人物动作视频，motion 是它自己的 track.json。驱动音频独立计时。
function presented(_now: number, meta: VideoFrameCallbackMetadata) {
  const actor = { video, track: motion, timeMs: meta.mediaTime * 1000 };
  player.draw({ actor, track, timeMs: audio.currentTime * 1000 });
  callback = video.requestVideoFrameCallback(presented);
}
let callback = video.requestVideoFrameCallback(presented);
// 停止时 video.cancelVideoFrameCallback(callback)
```

人物视频静止时，音频时钟仍应触发绘制，复用最后的 actor。静音传 `draw({actor})`。视频和校准必须匹配，保留原始画幅，CSS 使用等比缩放。视频跨域时先设 crossOrigin，再赋 src，资源服务器也需允许读取。透明 WebM 使用 track.actorFile 指定的原文件。实际透明度取决于素材和浏览器解码支持。

<a id="assets"></a>
## 素材与 HTTP 协议

以下路径属于完整工作台的本地服务，浏览器 API 版本不改变原有 HTTP 路由。同源使用工作台端口 18779。静态示例不提供上传、跟踪或语音接口。第三方站点可预先导出文件并自行托管。

| 请求 | 输入 | 成功结果 |
| --- | --- | --- |
| POST /api/profile | multipart 重复字段 files，1–20 张同人物照片或单个视频 | JSON 的 id |
| POST /api/reference | multipart 单字段 file，参考视频 | JSON 的 id |
| POST /api/speech | JSON 的 text、reference、language | JSON 的 id，读取 speech.mp3 和 track.json |
| POST /api/speech-stream | 同上 | 按行解析 NDJSON |
| GET /data/{id}/{name} | 由服务返回的资源 ID 和文件名 | JSON、图片、视频或音频 |

照片第一张用自然闭口正脸。下载 profile.json 及每项 file 指向的图片，保留相对路径，传 `createOpenLipSync({canvas,profile:'/people/one/profile.json'})`。视频人物另保存 track.json 和 `actorFile || 'clip.mp4'`。参考动作只提供运动轨迹，不能替代人物资料。

语音 text 为 1–200 字符，language 为 zh-CN、yue-HK 或 en-US，reference 为有音频及可用拟合数据的参考 ID。调用会使用服务端 MiniMax 凭据并可能计费。HTTP 非成功状态检查 detail。流式响应先发 neutral，再发多个 {start,pcm,stepMs,frames}，最后 done 为 true。start 是 16 kHz 单声道 PCM 的采样点偏移，pcm 是 Base64 小端有符号 16 位数据。第 i 帧时间为 `start / 16 + i * stepMs` 毫秒。收到 error、断流或打断时停止排程并复位。参考 [Web Audio 播放实现](../src/web/stream.ts)。

本地调试时，`POST /api/speech` 和 `POST /api/speech-stream` 支持可选的 `Authorization: Bearer <MiniMax API Key>` 请求头，只覆盖本次请求。未传时使用服务端配置。工作台的「音频驱动」可以在可信设备上保存个人 Key、更换或清除，具体见[本地工作台验收](engineering.md#本地工作台验收)。

本地服务限制 Host 和 POST 来源。不要公开裸服务。生产环境请将服务密钥保留在业务后端。完整工作台还依赖工作区的模型、音频编码器、人物照片、参考视频和已生成数据，详见 [初始化代码](../backend/server.py)。单独克隆可直接运行静态示例。
