# 开发与验证

使用 Node.js 24 和仓库的 `package-lock.json`。最低版本为 22.18，命令行工具和测试使用 Node 的原生 TypeScript 类型剥离。项目浏览器代码由 TypeScript 编译为 ES2022 模块，保留 API v1 和 `openlipsync.js` 入口。

## 从空目录开始

在仓库根目录执行以下命令。`npm run check` 需要本机 Chrome，单元测试和构建无需浏览器。

```sh
npm ci
npm run doctor
npm run check
npm run preview
```

打开 http://127.0.0.1:8080/ 验证默认人物。静态预览的首页指向 `embed.html`。`npm run dev` 启动 Vue 和 React 同屏示例。独立 SDK 与框架测试会自行启动临时静态服务器，不读取语音凭据。

| 路径 | 职责 |
| --- | --- |
| `src/web/openlipsync.ts` | SDK 公共接口、输入校验和生命周期 |
| `src/web/profile.ts`、`capture.ts`、`speech.ts` | 轨迹校验、采样、缺帧处理和发音动作 |
| `src/web/retarget.ts`、`geometry.ts` | 口型重定向、轮廓插值和坐标投影 |
| `src/web/surface.ts`、`anatomy.ts` | 唇部网格、口腔内壁、舌体、牙冠和下颌 |
| `src/web/material.ts` | 人物专属材质、牙色校准、人物唇缘和光照估计 |
| `src/web/portrait-light.ts` | 按人物头姿投影内唇轮廓，估算牙列与舌面受光 |
| `src/web/portrait-resolve.ts` | 口周局部超采样、按人物像素重采样和清晰度匹配 |
| `src/web/render.ts`、`webgl.ts` | 解算同一帧的模型与人物姿态，管理着色器、纹理和缓冲区 |
| `src/web/app.ts`、`stream.ts` | 工作台和实时播放 |
| `src/web/demo.ts`、`timing.ts`、`articulation.ts` | 例音选择、录音对齐和三维发音演示 |
| `src/bindings/`、`examples/` | 宿主组件、挂载会话和接入示例 |
| `web/` | 页面模板、样式和静态素材 |
| `scripts/`、`tests/` | 构建、资产导出、语音桥接和测试 |
| `config/` | 应用、命令行、测试和工具的 TypeScript 配置，继承根目录的 `tsconfig.json` |
| `backend/__main__.py`、`backend/server.py` | 工作台启动、HTTP 接口和本地静态资源 |
| `backend/paths.py`、`backend/media.py` | 项目路径、外部资源、媒体解码和时间对齐 |
| `backend/tracking.py`、`backend/speech_pose.py`、`backend/reference_audio.py` | 视频跟踪、语音特征推理与参考原声识别 |
| `backend/phonetics/` | 普通话、粤语、美式英语的发音规则和独立音素进程 |
| `backend/tools/` | 离线校准、逐帧分析、声学评估和基准测试 |
| `tests/python/` | Python 服务、发音和流式协议的离线测试 |

## 人物画质适配

`quality` 只控制材质和光照的生成方式。三维观察窗单独绘制。合成人物使用同一条处理流程。

1. 按素材中嘴部的像素宽度选择口型素材的纹理采样密度，缓存展开后的唇纹。沿人物上唇外缘与内缘的法线估计清晰度，按头部倾斜校正取样方向，忽略透明像素。视频中复用相邻帧的测量结果，人物切换、尺寸变化或大幅跳转后重新取样。
2. 按人物头姿投影解算后的内唇缘。沿左右嘴角的连线取九列，上下唇高度以静息嘴宽归一化。牙齿和舌面按所在列的开口、遮挡和深度受光。只压缩叠加到人物嘴唇上的高光，保留面颊明暗和模型观察窗的独立照明。
3. 在投影后的口周区域绘制唇部、内壁、牙列与舌体，共用深度和模板缓冲。通常小嘴部用每轴 4 倍采样，其余用 2 倍。按 GPU 视口和局部纹理上限减到 1 倍。离屏缓冲不可用或区域超限时回退到原尺寸直接绘制。
4. 先积分到人物原始像素，再按测得的边缘宽度分两次滤波。离屏层以覆盖率和合成范围区分口腔、唇纹及周围皮肤。最终只混合颜色，保留人物画面原有的透明度。局部缓冲按需增长并复用，调试特写只使用 CSS 放大。

`npm run test:sdk` 的 `tests/portrait-matching.ts` 用同一人物、姿态和多种像素密度做浏览器回读，检查软焦输入、画布留白、透明度、特写、上下门牙与侧牙的明暗和方案切换。图像边缘指标用于发现退化，不能单独证明写实程度。

## 编译与发布

每个发布批次在仓库根目录运行一次 `npm run version:next`，再运行 `npm run check`。补丁位和次版本位按十进制进位，例如 `1.0.9` 之后为 `1.1.0`。命令会先检查清单、锁文件、SDK、示例和安装文档中的版本一致性。独立工作台和浏览器使用 SDK 导出的 `version`，本地推理进程从同一份 `package.json` 读取版本。宿主重新构建舞台并重启旧的推理进程后，核对两者显示的版本。协议兼容号 `apiVersion` 独立维护。

- `npm run build:web` 使用 TypeScript 增量编译生成 `dist/web/`、`dist/bindings/`、声明文件和 Node 工具。`dist/bidi.mjs` 由本地语音服务使用，不会放入浏览器目录或 SDK 包。裸模块导入使用 `dist/sdk/`，与静态部署共用同一个 TypeScript 入口。Vite 将舌体模型打包到模块内，默认人物单独分包，传入自定义 `profile` 时无需加载。静态目录中的原始素材可独立缓存。`npm run build` 还会构建 `examples/dist/`。
- `npm run watch` 持续编译 TypeScript。修改静态素材时重新运行 `npm run build:web`。业务端使用 `node scripts/assets.mts <目标静态目录>` 导出 SDK。安装 npm 包后可执行 `npm exec -- openlipsync-assets public/openlipsync`。两种导出方式都读取 `package.json` 的 `files` 白名单。新增浏览器运行时模块时将编译路径加入白名单，保留模型署名文件。
- `npm run typecheck` 分别检查浏览器、Node 工具和测试，使用严格模式。`npm run lint` 执行 ESLint。`npm run format` 统一源码格式。提交前运行 `npm run check`。
- `npm run test:package` 会把本地打包产物离线装到空的测试项目，检查 README 教程、Node 导入、框架类型、资源导出、开发服务器和生产构建。测试将业务页面部署在 `/avatar/` 子路径，并用 Chrome 验证 WebGL 画面。`npm pack --dry-run` 可核对包清单。发布白名单包含 SDK、默认人物、模型与组件。工作台教学录音的用途限制见[录音说明](../web/voices/README.md)。
- 编译结果不入库。导入 SDK 时使用构建出的 `.js` 路径。类型声明由同一份源代码生成。应用控制音频时钟、播放器释放及跨域资源授权。

### 持续集成

提交到 `main` 或创建拉取请求时，[SDK 检查](../.github/workflows/check.yml) 在 Linux 的 Node 22.18 和 Windows 的 Node 24 上分别安装锁定的依赖，并运行 `npm run doctor` 与 `npm run check`。检查任务只读仓库，使用公开的示例人物和本地 Chrome，不访问配套工作区或语音服务。

## 本地工作台验收

独立 SDK 只需要仓库里的素材。调试工作台还需要外部模型和媒体。Windows 下可在 PowerShell 中通过以下环境变量指定这些路径。建议使用绝对路径，确保在不同的启动目录中读取同一份数据。

| 变量 | 用途与默认值 |
| --- | --- |
| `OPENLIPSYNC_WORKSPACE` | 配套工作区根目录。仓库位于 `<根目录>/experiments/OpenLipSync` 时使用该根目录。独立克隆默认使用仓库下的 `.local/` |
| `OPENLIPSYNC_PYTHON` | Python 解释器，默认取工作区内的 `tools/py-VideoMatting/.venv/Scripts/python.exe` |
| `OPENLIPSYNC_FFMPEG` | FFmpeg 可执行文件，默认取工作区内的 `tools/ffmpeg/ffmpeg.exe` |
| `OPENLIPSYNC_ESPEAK` | 包含 `espeak-ng.dll` 和 `espeak-ng-data/` 的目录，默认取仓库下的 `.deps/espeakng_loader/` |
| `MINIMAX_API_KEY` | 可选，仅本地服务的语音合成使用。若未设置，启动脚本会尝试读取已有的 Windows 加密配置 |

在工作区的 `experiments/musetalk15/` 下放置 `face_landmarker.task`，语音编码器读取 `experiments/DH_live/` 的模型定义和权重。跟踪、音频分析和服务端的 Python 依赖包括 MediaPipe、PyTorch、kaldi-native-fbank、OpenCV、NumPy、SciPy、Requests、FastAPI、python-multipart 和 Uvicorn。部分扩展依赖由该工作区的 `landmark-libs` 与 `driver-extra/driver-libs` 提供。

运行 `npm run doctor -- --workbench` 核对配套路径。此命令只检查文件是否存在，不读取密钥、不启动服务。三语视频与轨迹保存在 `output/口型网格实验/<示例 ID>/`，ID 见 [references.ts](../src/web/references.ts)。缺少人物或动作缓存时，启动服务会尝试从工作区内的原始素材生成。`npm run test:workbench` 一次执行以下工作台检查和布局回归。

Windows 下的 `npm run workbench` 使用系统自带的 Windows PowerShell 5.1（`powershell.exe`），无需另装 PowerShell 7（`pwsh`）。如果终端限制运行 `npm.ps1`，可使用 `npm.cmd run workbench`。

`npm run workbench` 和 `./start.ps1` 都会先构建前端，再在仓库根目录运行 `python -m backend`。直接用 Python 启动时，请先执行 `npm run build:web`，并自行设置所需环境变量。离线命令也从仓库根目录以 `python -m backend.tools.<模块名>` 运行，避免依赖当前脚本目录或手动修改 `PYTHONPATH`。工作台地址为 http://127.0.0.1:18779/ 。打开另一终端运行 `npm run test:lab`，检查三语画面、例音、牙齿与连续跟踪。`node tests/verify.ts --layout` 另外覆盖移动端和宽屏工作台。`node scripts/realtime.ts` 测量播放性能，显式添加 `--speech` 会请求外部语音服务并可能计费。用 `--lang=zh-CN`、`--lang=yue-HK` 或 `--lang=en-US` 选择测试短句。请分别记录收到首个 PCM 包、浏览器安排播放以及预览首次开口的时间。安排播放时间不包含实际扬声器的输出延迟。

工作台的「音频驱动」允许在当前浏览器保存个人 MiniMax API Key。浏览器用 AES-GCM 加密后将密文、不可导出的密钥和遮罩存入当前站点的 IndexedDB。页面只展示首尾各四位，过短的值全部隐藏。点击「清除」后，后续试读会恢复使用服务端配置。保存本身不会调用语音服务，也不验证额度。

只有实时试读和整句合成会把已保存的 Key 通过 `Authorization: Bearer …` 发给本地服务。请求凭据优先于服务端配置，仅供本次调用使用。同源脚本仍可使用浏览器保存的凭据，请只在可信的本地工作台中保存。产品接入应由业务服务管理密钥。

测试素材、运行日志、模型权重以及服务生成的数据保留在实验工作区。对比截图或性能时固定浏览器、画布分辨率、人物、轨迹、起止时间和合成方案，并区分软件渲染与显卡实测。

### 视频人物的跟踪中断

工作台只在前后帧间隔不超过 100 毫秒、位置与头姿接近时，按时间戳补一个漏检帧。连续漏检或镜头突变时，保留当前视频画面和嘴部特写位置，暂停叠加口型。跟踪恢复后继续合成。`tests/verify-capture.ts` 会模拟这两种中断，并核对视频像素和特写位置。SDK 调用方仍可按 `draw()` 的返回值决定如何处理无有效姿态的帧。

### 语音和参考视频的离线验证

在能运行本地工作台的 Python 环境里执行 `python -m unittest discover -s tests/python -v`。测试使用临时文件和内存音频，覆盖拟合缓存失效、流式分包、末帧补齐、连接清理和发音失败。`node tests/verify-stream.ts` 在已启动的工作台中拦截试读请求，检查驱动切换、三语试读、音画时钟、错序恢复和手动停止。`node tests/verify-settings.ts` 在独立浏览器环境使用模拟凭据检查本地保存、清除、请求头、三张卡片的指标和分语言教材。工作台默认打开「视频参考」。切换到「音频驱动」后视频暂停，整句合成可以用共用时间轴回放。离开该标签会停止实时试读，未完成的合成结果不会抢回播放。

`python -m backend.tools.reference_metrics <素材目录> [更多目录] --output metrics.json` 会依次读取每个素材目录内的 `clip.mp4` 与 `track.json`，核对帧数并输出头姿、按静止嘴宽归一化的开口和嘴角高度。上、下亮带是基于亮度和色度的估计值，会受到背光、口红、压缩和牙齿遮挡的影响。分析正面样片时单独筛选 `abs(yaw) <= 12` 的帧，并检查开口像素数。缺少观测的帧不能按零露齿量处理。

流式驱动保留 2 秒历史和 240 毫秒前瞻。每 20 毫秒输出一帧，双相推理始终以 40 毫秒为一个周期。服务端仅缓存不可变的拟合参数，每个请求独立生成发音引导并跟踪对齐进度。浏览器用单声道 PCM16 的样本编号定位帧，遇到网络缓冲中断时保持对应的口型。

### 参考视频捕捉图层

「面部」使用 468 个实测人脸点。新上传的视频在提取口型时同步保存 `face-mesh-v1.bin`，旧视频在首次请求 `GET /data/{id}/face-mesh.bin` 时生成缓存，已有的 `track.json` 和手工校对结果会保留。浏览器仅在启用图层时请求网格，并逐项核对帧时间。跟踪缺失时隐藏网格。

「牙齿」沿内唇轮廓分析唇间的亮度、色偏和相邻采样列的连续性。金色格线展示可见牙面的采样区域。低分辨率、反光和遮挡可能造成误判或漏检。三项开关都只影响参考视频的显示，SDK 不需要额外加载网格文件。

三种合成方案共用口周形变。鼻翼旁的面颊根据人物头部局部坐标中的嘴角、上唇和下颌位移分侧驱动。离唇缘越远，动作逐步减弱，鼻尖和外圈保持稳定。视频人物按当前帧的口型计算相对位移，避免叠加原有动作。

### 渲染回归测试

`node tests/verify-capture.ts` 在本地工作台检查分层开关、嘴部特写、闭口和露齿帧、音频标签切换、设置持久化及窄屏布局。此项已纳入 `npm run test:lab`。

`npm run test:sdk` 在四个角度逐点对照人物贴图坐标与完整唇面投影，交替使用不同下颌角度检查牙齿遮挡是否串帧。测试还会使用 Chrome 模拟 WebGL 上下文丢失和恢复，逐像素核对暂停与中断后的口型，分别测试模型和人物画布。工作台的 `test:playback` 还检查恢复时视频帧与头姿是否匹配。

工作台启动后，`node tests/verify-mesh.ts` 会读取 324 帧样片，直接从 WebGL 模板缓冲测量正面口裂，并用嘴宽归一化。`npm run test:playback` 会固定解码图像，用不同头姿逐帧更新人物。每档预热 8 帧、测量 100 帧，依次输出提交和同步读回的 P50、P95 毫秒数，以及两次回收后的数组缓冲区增量。读回会让显卡和 CPU 同步等待。实际播放帧率请用 `node scripts/realtime.ts` 测量。以上两项回归测试也在 `npm run test:lab` 内执行。

### 声学拟合与时间轴

驱动从有停顿的词首估计字幕时间与录音的局部偏差。连续的词、时长过短的词和远离实测起点的位置降低校正权重。前瞻区内的起音可以参与计算，只有已输出的帧会更新计时状态。流式缺少可靠时标时，短暂停顿允许停留在当前发音，减少提前跳到下一字的情况。验证时可对同一录音分别提前、延后、压缩或移除时标，检查声峰采用的发音和有声区内的开口。

粤语里单独成音节的「唔」和「五」都可能有连续的低频声音。驱动会结合音标与当前 20 毫秒的频带能量区分这两种发音。「唔」保持双唇闭合，「五」保留小开口。元音出现后解除限制，普通的 m 声母、韵尾仍沿用短时闭唇处理。

整句和实时路径均按每 320 个单声道 16 kHz 样本生成一帧。带词时标的请求先将每次分句的相对时间加上已收样本的时长，再用发音词典和实测频谱校正音节位置。没有时标、时标在句尾挤成一团或文本归一化对不上时，按声学特征匹配。流式只使用编码器已有的 240 毫秒前瞻。连续分片不能重置计时器，已提交的帧不会被后到的词时标改写。

可选的 `phonation` 依次表示语音活动、元音强度、双唇闭合和时标支持程度，范围均为 0 到 1。采样器据此区分停顿、带声闭唇和元音开口。省略这个字段时沿用原轨迹的合成方法。验收时应对照真实音频检查停顿、轻声、连续闭唇音与句尾。语音能量峰只能帮助定位节奏偏差，不能单独作为逐字口型准确率。

工作台与 SDK 共用 `sampleSpeech`。在带发音引导的 40 点语音轨迹中，如果单帧张嘴前后各有两帧完全回到静止口型，采样间隔为 16–25 毫秒，且相邻的发音引导未要求闭唇，采样器将这一帧及其进出插值保持为静止。连续发音、遮挡、显式包络和缺少后续帧的流式片段会跳过此处理，无需等待新数据。视频参考和原始轨迹保持不变。

`python -m backend.tools.evaluate_speech <参考目录> [更多目录] --output folds.json` 比较旧版与当前的声学拟合。每个目录提供 `track.json`、`audio.pcm` 和 `clip.mp4`。原始采样长度与跟踪时长相差超过 64 毫秒时，服务尝试用 FFmpeg 根据音频时间戳修正累计偏差。只有时长更接近视频才采用新样本。拟合按时间采样当前特征和前 40 毫秒的特征，连同逐通道乘积预测嘴部坐标。已有的 `speech-fit.npz` 会保留，新参数存入 `speech-fit-v2.npz`。

每段划分为五个连续时间区间。每轮保留一个区间作验证，训练时再排除相邻 240 毫秒的样本。数据标准化和回归权重都只在该轮训练段拟合。编码器固定，整条录音共享时钟。开口和嘴宽的平均绝对误差以静止嘴宽为单位。该测试用来比较同段录音内的动作预测，不能衡量跨人物泛化、牙齿观感或真实感。

### 三语发音依据与适用范围

- [《普通话教程》第四版第二章](https://www.tup.tsinghua.edu.cn/upload/books/yz/073508-01.pdf#page=2)用于区分双唇闭合、送气释放和唇齿接触。`b/p/m` 先合唇，`f` 由下唇接近上齿。例字包含声母和韵母两段动作。
- [《跟我說廣東話》附录一](https://hkupress.hku.hk/talk_to_me_in_cantonese)公开的练习分组用于区分长短韵母、鼻尾和入声尾。`-p` 收唇，`-t/-k` 分别改变舌尖与舌后部动作。入声尾的时间从前面的元音中分配。
- [Oral Communication for Non-Native Speakers of English 第二版](https://s3.amazonaws.com/files.commons.gc.cuny.edu/wp-content/blogs.dir/39475/files/2026/04/Oral-Communication-for-Non-Native-Speakers-of-English-2nd-Edition-1742218240-3.pdf#page=71)用于区分英语的齿间音、唇齿音和双唇音。`/θ ð/` 在齿间形成舌尖动作，`/f v/` 提前建立下唇与上齿的接触。

教材指导发音部位和动作顺序。动画的时长、开口和露齿幅度来自录音、三语示例和渲染测试的联合调整。`backend/tools/reference_metrics.py` 的明亮低饱和度区域仅用于估计牙齿可见度，受光线、视角和分辨率影响。正面数据按偏航角绝对值不超过 12° 统计。当前粤语样片为偏侧视角，不用它推断正脸的露齿比例。
