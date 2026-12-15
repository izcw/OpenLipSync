# OpenLipSync 1.0.0

## 介绍

OpenLipSync 是面向数字人的实时口型同步引擎。它从语音或参考视频中提取口型动作，通过三维口腔模型调整唇形、牙齿和舌头的位置，再按目标人物的头姿合成画面。

<video controls playsinline preload="metadata" width="100%" src="docs/OpenLipSync-1.0.0.mp4"></video>

演示依次切换普通话、粤语和美式英语官方示例，展示唇缘跟踪、嘴部特写与口腔半剖，再慢放「八、他、诗」，最后由合成语音驱动人物。

## 特点

- **三维口腔联动**：嘴唇、下颌、牙齿、舌头和口周肌肉随发音一起运动，可切换嘴部特写和半剖视图。
- **人物素材适配**：支持照片和透明 WebM 视频，可用同一人物的多张口型照片改善唇部纹理。
- **多语言发音演示**：支持普通话、粤语和美式英语，可慢速重播或逐帧对比。
- **浏览器实时合成**：通过 WebGL 绘制人物，提供 TypeScript SDK 和框架组件。构建后可在浏览器中直接加载 ES 模块。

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

### 2. 准备运行文件

假设业务项目和 OpenLipSync 在同一父目录，业务项目将 `public/` 发布到站点根目录。完成前一步的构建后，在**业务项目根目录**执行以下命令。

```sh
node ../OpenLipSync/scripts/assets.mts public/openlipsync
```

脚本会复制渲染模块、舌体模型和默认人物。升级时重新复制，保留子目录和素材署名。通过 HTTP(S) 访问，确认 `/openlipsync/openlipsync.js` 返回 JavaScript，`/openlipsync/materials/profile.json` 返回 JSON。若部署在子路径下，同步修改下文的导入路径和配置中的资源地址。

### 3. 按 API v1 准备输入

| 输入 | 接入标准 |
| --- | --- |
| 人物 | 每个实例使用独立的空 Canvas。省略 `profile` 时使用内置阿央，自定义人物传入 `profile.json` 地址。 |
| 实时口型 `pose` | 每帧传完整参数。`gap` 为内唇间距与基准嘴宽之比，范围 0–0.55。`spread` 为宽度倍率，范围 0.65–1.4，默认 1。 |
| 预生成轨迹 `track` | `times` 是递增的毫秒时间数组，与 `frames` 等长。`neutral` 和每帧的 `p` 各含 40 个局部三维点，先外唇后内唇。建议直接使用跟踪服务的输出。 |
| 驱动时间 `timeMs` | 取实际播放位置，单位为毫秒。语音使用 `source: 'speech'` 插值，参考视频使用 `source: 'video'` 采样。 |
| 画质 `quality` | `basic` 基础、`balanced` 融合（默认）、`detail` 精细。精细档增强唇纹、唇缘融合和牙齿反光，按开口大小调整口腔光照，多图时还会校正混合权重。可调用 `player.setQuality('detail')`，下一次绘制生效。 |

每次绘制从 `pose` 和 `track` 中选一种。SDK 不直接解析文本或音频，接入现有语音服务时，需要上游同时提供匹配的口型轨迹或实时参数。详见[参数范围与轨迹格式](docs/integration.md)和 [TypeScript 类型](src/web/openlipsync.ts)。

### 4. 配置人物和语音资源

在业务项目的 `public/` 下新建 `avatar.json`。这是示例应用约定的配置文件，由下文的 TypeScript 模块读取。SDK 只接收传给它的选项。

```json
{
  "apiVersion": 1,
  "profile": "/openlipsync/materials/profile.json",
  "quality": "balanced",
  "audio": "/demo/speech.mp3",
  "track": "/demo/track.json"
}
```

| 文件 | 生成方式与用途 |
| --- | --- |
| `avatar.json` | 业务侧手写。换人物时改 `profile`，换台词时成对更换 `audio` 和 `track`。 |
| `profile.json` | 人物校准工具生成的非空数组。每项包含相对图片路径 `file`、40 个三维唇点 `p`、9 个旋转矩阵数值 `r` 和正数 `scale`。保留其他校准字段及图片目录结构。 |
| `track.json` | 语音或视频跟踪服务生成。`frames[i]` 对应 `times[i]`，有效帧包含 `p`、`r`、二维原点 `origin` 和 `scale`。人物视频的头姿轨迹和台词的发音轨迹分别保存。 |

### 5. 用 TypeScript 播放第一句话

准备同一次合成生成的 `speech.mp3` 和 `track.json`，放入 `public/demo/`。已有配套服务时，可通过 [POST /api/speech](docs/integration.md#assets) 获取 ID，再从 `/data/{id}/` 取这两个文件。静态示例不包含语音服务。

将上一步导出的 `public/openlipsync/openlipsync.d.ts` 复制到业务项目的 `src/openlipsync.d.ts`。下例保存为 `src/avatar.ts`，类型导入会在编译时移除，运行时仍从静态目录加载同一份 SDK。使用支持 ES 模块的构建配置。

```ts
import type { Quality, Track, Player } from './openlipsync'

interface AvatarConfig {
  apiVersion: 1
  profile: string
  quality: Quality
  audio: string
  track: string
}

export async function mountAvatar(container: HTMLElement) {
  const url = '/openlipsync/openlipsync.js'
  const sdk: typeof import('./openlipsync') = await import(/* @vite-ignore */ url)
  const res = await fetch('/avatar.json')
  if (!res.ok) throw Error('配置加载失败 HTTP ' + res.status)
  const cfg: AvatarConfig = await res.json()
  if (cfg.apiVersion !== sdk.apiVersion) throw Error('SDK 版本不匹配')
  const track: Track = await sdk.loadTrack(cfg.track)
  const canvas = document.createElement('canvas')
  canvas.style.width = 'min(100%, 420px)'
  const player: Player = await sdk.createOpenLipSync({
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

const avatar = await mountAvatar(document.body)
// 用户打断对话时调用 avatar.interrupt()
// 页面卸载时调用 avatar.dispose()
```

点击播放，拖动进度条检查口型是否跟随音频，点击「打断」确认音频归零、人物闭口。如果上游直接提供实时口型参数，在 `draw()` 中改用 `player.draw({ pose: { gap: 0.18, spread: 1, teeth: 0.08 } })`，将示例数值替换为当前帧参数，省去轨迹加载。

### 6. 换成自己的数字人

1. 准备同一人物的 1–20 张照片，第一张用自然闭口正脸，或准备一段人物视频。精细档可从正面露牙照中估算牙色、前牙切缘弧度和切缘明暗。建议补充同光照下的微笑照和自然张口照，避免过曝。上下牙分别检测，无法可靠识别的部分沿用默认材质和轮廓。使用配套服务时，以 multipart 表单向 `POST /api/profile` 提交素材，字段名统一为 `files`。
2. 按返回的 ID 从 `/data/{id}/` 保存 `profile.json` 和其中 `file` 指向的图片，保留相对路径。初始化时传 `createOpenLipSync({ canvas, profile: '/people/one/profile.json' })`。
3. 视频人物还需保存自己的 `track.json` 和 `actorFile` 指定的视频，未指定时用 `clip.mp4`。透明 WebM 保留原文件。跨域视频须在设置 `src` 前设置 `crossOrigin = 'anonymous'`，资源服务器也需允许跨域读取。
4. 用人物视频的呈现时间控制头姿，用发音音频的播放时间控制嘴型。按[视频帧回调示例](docs/integration.md)构造 `actor`，调用 `player.draw({ actor, track, timeMs: audio.currentTime * 1000 })`。静音时继续调用 `player.draw({ actor })`，保持身体动作。

验收时检查暂停、跳转、倍速、打断和连续播报。若跳转时 `draw()` 返回 `false`，保留上一帧，等视频和头姿就绪后再画。若音频结束后嘴仍张开，检查是否执行了闭口复位，轨迹采样超过末帧会保留最后的姿势。

### 7. 用工作台调试动作与合成效果

视频中的工作台还需要配套工作区的 Python 环境、FFmpeg、跟踪与语音模型，以及人物和示例素材。仅克隆本仓库可运行上面的独立示例。

在已配置配套资源的工作区中，从 OpenLipSync 仓库根目录执行 `npm run workbench`，打开[本地工作台](http://127.0.0.1:18779/)。

1. 在「动作参考」中选择示例或上传说话视频。
2. 在「合成预览」中选择人物或上传自己的素材，按空格播放或暂停。
3. 在「口型模型」中切换网格和口腔解剖，配合「嘴部特写」逐帧查看合成效果。
