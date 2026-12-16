# OpenLipSync 1.0.2

## 介绍

OpenLipSync 是面向数字人的实时口型同步引擎。它把语音或参考视频中的发音动作映射到三维口腔模型，再根据目标人物的头姿、光线和嘴部清晰度，将唇形、牙齿、舌头和口周动作合成到照片或视频中。

<a href="https://lumehub.duoyu.link/resource/github/original/167e30122506_20261216.mp4"><img src="docs/OpenLipSync-preview.webp" width="100%" alt="播放 OpenLipSync 有声演示，查看视频参考、三维口型和数字人合成效果"></a>

[▶ 播放有声演示 · 24 秒 · 1080p](https://lumehub.duoyu.link/resource/github/original/167e30122506_20261216.mp4)

<details>
<summary>演示时间点</summary>

<video controls playsinline preload="none" width="100%">
  <source src="https://lumehub.duoyu.link/resource/github/original/167e30122506_20261216.mp4" type="video/mp4">
  <source src="docs/OpenLipSync-1.0.0.mp4" type="video/mp4">
</video>

- `00:00` **普通话**　放大嘴部，对照面部、唇缘和可见牙齿的跟踪结果。
- `00:05` **粤语**　观察口型素材融合后，嘴角和面颊如何联动。
- `00:09` **美式英语**　旋转三维模型，在半剖视图中观察舌头和下颌。
- `00:15` **发音慢放**　以 0.65 倍速对比「八、他、诗」的唇舌动作。
- `00:20` **音频驱动**　输入一句话，用合成语音驱动数字人朗读。

</details>

## 特点

- **视频参考与音频驱动**　工作台可以逐帧跟踪说话视频，也可以实时试读文本或合成整句语音。两种方式都能同步查看三维模型和人物画面。
- **三维口腔联动**　下牙随下颌移动，舌头和双唇随发音变化。展唇、圆唇或上扬嘴角时，鼻翼到嘴角两侧的面颊也会随之起伏。
- **人物素材适配**　支持照片、视频和透明 WebM。唇部形变、素材融合和精细渲染三种方案都保留人物原有的分辨率和透明通道。
- **三语发音演示**　可用普通话、粤语和美式英语例音慢速重播，结合嘴部特写和口腔半剖，对照唇形与舌位。
- **浏览器实时合成**　TypeScript SDK 通过 WebGL 绘制人物。业务页面可以直接加载 ES 模块，也可以使用 [Vue 3 和 React 组件](docs/frameworks.md)。

## 使用教程

本教程使用 TypeScript 接入浏览器 SDK。应用负责选择人物、播放音频和管理播放时间，SDK 将完整人物绘制到 Canvas。**工作台仅用于调试**，业务页面无需嵌入工作台或启动它的服务。

### 1. 先验证浏览器渲染

安装 Node.js 22.18 及以上版本，推荐 Node.js 24。在 OpenLipSync 仓库根目录安装锁定版本的依赖，编译并启动本地预览。

```sh
npm ci
npm run build:web
npm run preview
```

打开[独立示例](http://127.0.0.1:8080/embed.html)，拖动滑块控制开口，点击「复位」恢复闭口。示例使用内置人物，无需语音密钥。源代码位于 [src/web](src/web)，浏览器运行文件和声明由同一次构建生成到 `dist/web/`。开发和测试命令见[工程指南](docs/engineering.md)。

### 2. 安装 TypeScript SDK

在 OpenLipSync 仓库根目录执行 `npm pack`，会生成 `openlipsync-browser-1.0.2.tgz`。假设业务项目与本仓库在同一父目录，在**业务项目根目录**安装这个本地包。

```sh
npm install ../OpenLipSync/openlipsync-browser-1.0.2.tgz
```

应用可以直接从 `openlipsync-browser` 导入接口和类型。包内包含默认人物和舌体模型。自定义人物、音频和轨迹仍由应用提供。需要将渲染文件部署到独立静态目录时，参见[静态部署](docs/integration.md#部署与生命周期)。

### 3. 按 API v1 准备输入

| 输入 | 接入标准 |
| --- | --- |
| 人物 | 每个实例使用独立的空 Canvas。省略 `profile` 时使用内置阿央，自定义人物传入 `profile.json` 地址。 |
| 实时口型 `pose` | 每帧传完整参数。`gap` 为内唇间距与基准嘴宽之比，范围 0–0.55。`spread` 为宽度倍率，范围 0.65–1.4，默认 1。 |
| 预生成轨迹 `track` | `times` 是按时间排列的毫秒时间数组，与 `frames` 等长。`neutral` 和每帧的 `p` 各含 40 个局部三维点，先外唇后内唇。使用 `loadTrack(url)` 加载文件，或用 `parseTrack(value)` 校验已解码的整段 JSON。 |
| 驱动时间 `timeMs` | 取实际播放位置，单位为毫秒。语音使用 `source: 'speech'` 插值，参考视频使用 `source: 'video'` 采样。 |
| 合成方案 `quality` | `basic` 唇部形变用三维网格调整人物唇形，`balanced` 素材融合（默认）按口型混合人物素材，`detail` 精细渲染进一步模拟牙面反光、切缘透光和舌面光泽。三种方案都匹配人物的光线、嘴部像素和清晰度。`player.setQuality('detail')` 在下一次绘制时生效。 |

每次绘制从 `pose` 和 `track` 中选一种。SDK 不直接解析文本或音频，接入现有语音服务时，需要上游同时提供匹配的口型轨迹或实时参数。详见[参数范围与轨迹格式](docs/integration.md)和 [TypeScript 类型](src/web/openlipsync.ts)。

### 4. 配置人物和语音资源

在业务项目的 `public/` 下新建 `avatar.json`。这是示例应用约定的配置文件，由下文的 TypeScript 模块读取。SDK 只接收传给它的选项。

```json
{
  "apiVersion": 1,
  "quality": "balanced",
  "audio": "/demo/speech.mp3",
  "track": "/demo/track.json"
}
```

| 文件 | 生成方式与用途 |
| --- | --- |
| `avatar.json` | 业务侧手写。上例使用内置人物，替换时添加 `"profile": "/people/one/profile.json"`，换台词时成对更换 `audio` 和 `track`。 |
| `profile.json` | 人物校准工具生成的非空数组。每项包含相对图片路径 `file`、40 个三维唇点 `p`、9 个旋转矩阵数值 `r` 和正数 `scale`。保留其他校准字段及图片目录结构。 |
| `track.json` | 语音或视频跟踪服务生成。`frames[i]` 对应 `times[i]`，有效帧包含 `p`、`r`、二维原点 `origin` 和 `scale`。人物视频的头姿轨迹和台词的发音轨迹分别保存。 |

### 5. 用 TypeScript 播放第一句话

准备同一次合成生成的 `speech.mp3` 和 `track.json`，放入 `public/demo/`。已有配套服务时，可通过 [POST /api/speech](docs/integration.md#assets) 获取 ID，再从 `/data/{id}/` 取这两个文件。静态示例不包含语音服务。

在支持 ES 模块的业务项目中新建 `src/avatar.ts`。脚本读取配置，校验轨迹，用音频时间驱动口型，并在打断和卸载时清理播放状态。

```ts
import type { Quality, Track, Player } from 'openlipsync-browser'
import { apiVersion, loadTrack, createOpenLipSync } from 'openlipsync-browser'

interface AvatarConfig {
  apiVersion: 1
  profile?: string
  quality: Quality
  audio: string
  track: string
}

export async function mountAvatar(container: HTMLElement) {
  const res = await fetch('/avatar.json')
  if (!res.ok) throw Error('配置加载失败 HTTP ' + res.status)
  const cfg: AvatarConfig = await res.json()
  if (cfg.apiVersion !== apiVersion) throw Error('SDK 版本不匹配')
  const track: Track = await loadTrack(cfg.track)
  const canvas = document.createElement('canvas')
  canvas.style.width = 'min(100%, 420px)'
  const player: Player = await createOpenLipSync({
    canvas, profile: cfg.profile, quality: cfg.quality
  })
  const audio = new Audio(cfg.audio)
  audio.controls = true
  const stop = document.createElement('button')
  stop.textContent = '打断'
  container.append(canvas, audio, stop)

  let raf = 0
  function draw() {
    player.draw({ track, timeMs: audio.currentTime * 1000, source: 'speech' })
  }
  function tick() {
    cancelAnimationFrame(raf)
    if (audio.paused) return
    draw()
    raf = requestAnimationFrame(tick)
  }
  function reset() {
    cancelAnimationFrame(raf)
    player.draw()
  }
  function interrupt() {
    audio.pause()
    audio.currentTime = 0
    reset()
  }

  audio.onplaying = tick
  audio.onpause = () => cancelAnimationFrame(raf)
  audio.onseeked = () => {
    if (audio.ended || audio.currentTime === 0) reset()
    else draw()
  }
  audio.onended = audio.onerror = reset
  stop.onclick = interrupt

  return {
    interrupt,
    dispose() {
      cancelAnimationFrame(raf)
      audio.onplaying = audio.onpause = audio.onseeked = null
      audio.onended = audio.onerror = stop.onclick = null
      audio.pause()
      player.dispose()
      canvas.remove()
      audio.remove()
      stop.remove()
    }
  }
}
```

在应用入口或页面挂载时调用一次 `mountAvatar`。示例将画布、音频控件和打断按钮添加到页面，也可以把 `document.body` 换成自己的容器。

```ts
import { mountAvatar } from './avatar'

mountAvatar(document.body).then(avatar => {
  // 用户打断对话时可调用 avatar.interrupt()
  window.addEventListener('pagehide', event => {
    if (!event.persisted) avatar.dispose()
  })
}).catch(console.error)
```

点击播放，拖动进度条检查口型是否跟随音频，点击「打断」确认音频归零、人物闭口。如果上游直接提供实时口型参数，在 `draw()` 中改用 `player.draw({ pose: { gap: 0.18, spread: 1, teeth: 0.08 } })`，将示例数值替换为当前帧参数，省去轨迹加载。

### 6. 换成自己的数字人

1. 准备同一人物的 1–20 张照片，第一张用自然闭口正脸，或准备一段人物视频。「精细渲染」可从正面露牙照中估算牙色、前牙切缘弧度和切缘明暗。建议补充同光照下的微笑照和自然张口照，避免过曝。上下牙分别检测，无法可靠识别的部分沿用默认材质和轮廓。使用配套服务时，以 multipart 表单向 `POST /api/profile` 提交素材，字段名统一为 `files`。
2. 按返回的 ID 从 `/data/{id}/` 保存 `profile.json` 和其中 `file` 指向的图片，保留相对路径。初始化时传 `createOpenLipSync({ canvas, profile: '/people/one/profile.json' })`。
3. 视频人物还需保存自己的 `track.json` 和 `actorFile` 指定的视频，未指定时用 `clip.mp4`。透明 WebM 保留原文件。跨域视频须在设置 `src` 前设置 `crossOrigin = 'anonymous'`，资源服务器也需允许跨域读取。
4. 用人物视频的呈现时间控制头姿，用发音音频的播放时间控制嘴型。按[视频帧回调示例](docs/integration.md)构造 `actor`，调用 `player.draw({ actor, track, timeMs: audio.currentTime * 1000 })`。静音时继续调用 `player.draw({ actor })`，保持身体动作。

验收时检查暂停、跳转、倍速、打断和连续播报。若跳转时 `draw()` 返回 `false`，保留上一帧，等视频和头姿就绪后再画。若音频结束后嘴仍张开，检查是否执行了闭口复位，轨迹采样超过末帧会保留最后的姿势。

### 7. 用工作台调试动作与合成效果

首次体验可以先运行第 1 步的独立示例。视频中的三卡片工作台还需要配套工作区的 Python 环境、FFmpeg、跟踪与语音模型，以及人物和示例素材。

在仓库根目录运行 `npm run doctor -- --workbench`，按[开发与验证](docs/engineering.md#本地工作台验收)检查配套资源。配置就绪后，运行 `npm run workbench`，打开[本地工作台](http://127.0.0.1:18779/)。

如果 Windows 提示找不到 `pwsh`，可以用系统自带的 Windows PowerShell 启动同一个脚本。

```powershell
powershell.exe -NoProfile -File .\start.ps1
```

1. 默认打开「视频参考」。选择官方示例、个人动作或上传说话视频，在卡片底部查看有效跟踪比例和当前帧。右上角可独立勾选「面部」「唇缘」「牙齿」，浏览器会记住选择。浅蓝色网格跟踪面部，青色线描出内外唇缘，金色网格标出估测的可见牙面。网格线表示采样位置，不能据此判断单颗牙齿的边界。
2. 切到「音频驱动」，在可信设备上输入 MiniMax API Key 并保存。当前浏览器会记住它，页面只显示 `Key xxxx*****xxxx`。可随时更换或清除，未保存时沿用服务端配置。
3. 选择试读语言并输入文本，点「实时试读」边生成边听，或点「整句合成」回放和逐帧查看。切回视频会停止实时试读，暂停整句播放。
4. 在「口型模型」中切换网格和口腔解剖，选择三维嘴跟随参考视频、跟随合成人物或不跟随。卡片底部显示顶点数和网格偏航角。
5. 在「合成预览」中选择人物或上传素材，按空格播放或暂停。用「方案」切换合成方法，点「?」查看人物原始尺寸和嘴宽，用「嘴部特写」检查唇缘和露齿。顶部显示当前 OpenLipSync 版本。卡片下方的「绘制 FPS」统计每秒画面绘制次数，「口型采样 FPS」统计每秒实际显示的不同轨迹帧数。「首次开口」从点击播放或合成开始计时，包含等待音频的时间。
6. 在「发音演示」中选择普通话、粤语或美式英语，点发音卡片试听，勾选「慢速重播」观察口型。每种语言都附有对应的发音教材。
