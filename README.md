# OpenLipSync 1.0.0

## 介绍

OpenLipSync 是面向数字人的实时口型同步引擎。它从语音或参考视频中提取口型动作，通过三维口腔模型调整唇形、牙齿和舌头的位置，再按目标人物的头姿合成画面。

<video src="https://github.com/user-attachments/assets/6fc98094-670e-4d3f-b699-a16f6c5d6dcd" controls muted playsinline preload="metadata" width="100%" aria-label="从左到右依次为动作参考、口型模型和合成预览"></video>

## 特点

- **三维口腔联动**：嘴唇、下颌、牙齿、舌头和口周肌肉随发音一起运动，可切换嘴部特写和半剖视图。
- **人物素材适配**：支持照片和透明 WebM 视频，可用同一人物的多张口型照片改善唇部纹理。
- **多语言发音演示**：支持普通话、粤语和美式英语，可慢速重播或逐帧对比。
- **浏览器实时合成**：通过 WebGL 绘制人物，提供 JavaScript SDK、TypeScript 类型及 Vue 3 和 React 组件。

## 使用教程

### 运行独立示例

安装 Python 3，在仓库根目录启动静态服务器。

```sh
python -m http.server 8080 --bind 127.0.0.1 --directory web
```

打开[独立示例](http://127.0.0.1:8080/embed.html)，拖动滑块控制开口，点击「复位」恢复闭口。示例使用内置人物，无需语音密钥。

### 接入 Vue 或 React

使用 Node.js 22 或 24，在仓库根目录运行以下命令。

```sh
npm ci
npm run dev
```

打开终端显示的地址，即可并排体验 Vue 和 React 组件。接入自己的应用时，按[组件教程](docs/frameworks.md)复制运行素材并导入对应组件。使用原生 JavaScript 时，参见[浏览器 SDK 教程](docs/integration.md)。

### 使用完整工作台

视频中的工作台还需要配套工作区的 Python 环境、FFmpeg、跟踪与语音模型，以及人物和示例素材。仅克隆本仓库可运行上面的独立示例和组件示例。

在已配置配套资源的工作区中，从 OpenLipSync 仓库根目录执行 `pwsh -File ./start.ps1`，打开[本地工作台](http://127.0.0.1:18779/)。

1. 在「动作参考」中选择示例或上传说话视频。
2. 在「合成预览」中选择人物或上传自己的素材，按空格播放或暂停。
3. 在「口型模型」中切换网格和口腔解剖，配合「嘴部特写」逐帧查看合成效果。
