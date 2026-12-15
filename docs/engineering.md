# 开发与验证

使用 Node.js 24 和仓库的 `package-lock.json`。最低版本为 22.18，命令行工具和测试使用 Node 的原生 TypeScript 类型剥离。项目浏览器代码由 TypeScript 编译为 ES2022 模块，保留 API v1 和 `openlipsync.js` 入口。

## 从空目录开始

在仓库根目录执行以下命令。`npm run check` 需要本机 Chrome，单元测试和构建无需浏览器。

```sh
npm ci
npm run check
npm run preview
```

打开 http://127.0.0.1:8080/embed.html 验证默认人物。`npm run dev` 启动 Vue 和 React 同屏示例。独立 SDK 与框架测试会自行启动临时静态服务器，不读取语音凭据。

| 路径 | 职责 |
| --- | --- |
| `src/web/openlipsync.ts` | SDK 公共接口、输入校验和生命周期 |
| `src/web/profile.ts`、`capture.ts` | 轨迹采样、插值和缺帧处理 |
| `src/web/render.ts`、`anatomy.ts` | WebGL 合成、嘴唇曲面、口腔解剖和材质 |
| `src/web/app.ts`、`demo.ts`、`stream.ts` | 工作台、发音教学与实时播放 |
| `src/bindings/`、`examples/` | 宿主组件、挂载会话和接入示例 |
| `web/` | 页面模板、样式和静态素材 |
| `scripts/`、`tests/` | 构建、资产导出、语音桥接和测试 |
| `server.py`、`tracking.py`、`speech_pose.py` | 本地 API、视频跟踪和音频特征推理 |

## 编译与发布

- `npm run build:web` 编译浏览器和组件，生成 `dist/web/`、`dist/bindings/` 及声明。`npm run build` 还会构建 `examples/dist/`。
- `npm run watch` 持续编译 TypeScript。修改静态素材时重新运行 `npm run build:web`。业务端使用 `node scripts/assets.mts <目标静态目录>` 导出 SDK。保留模型署名文件。
- `npm run typecheck` 分别检查浏览器、Node 工具和测试，使用严格模式。`npm run lint` 执行 ESLint。`npm run format` 统一源码格式。提交前运行 `npm run check`。
- `npm pack --dry-run` 可核对包清单。发布白名单包含 SDK、默认人物、模型与组件。工作台教学录音的用途限制见[录音说明](../web/voices/README.md)。
- 编译结果不入库。导入 SDK 时使用构建出的 `.js` 路径。类型声明由同一份源代码生成。应用控制音频时钟、播放器释放及跨域资源授权。

## 本地工作台验收

配套实验工作区还需 Python 运行环境、FFmpeg、跟踪与语音模型、发音词典以及独立保存的参考素材。`npm run workbench` 会先检查编译结果，再运行本机服务。工作台地址为 http://127.0.0.1:18779/ 。打开另一终端运行 `npm run test:lab`，检查三语画面、例音、牙齿与连续跟踪。`node tests/verify.ts --layout` 另外覆盖移动端和宽屏工作台。`node scripts/realtime.ts` 测量播放性能，显式添加 `--speech` 会请求外部语音服务并可能计费。

语音密钥仅由本地进程读取。测试素材、运行日志、模型权重以及服务生成的数据保留在实验工作区。对比截图或性能时固定浏览器、画布分辨率、人物、轨迹、起止时间和画质，并区分软件渲染与显卡实测。
