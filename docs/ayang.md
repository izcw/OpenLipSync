# 一体机服务端 · 阿央调试适配计划

本次只提供 OpenLipSync 接口。下述接线尚未应用到管理后台、API 服务或一体机。

## 当前数据流

管理后台 `src/views/ai/digital/detail/GuideDebugPanel.vue` 调用 `use-ayang-mouth.ts`，通过同源 iframe 消息 `museum-guide-mouth` 传递 value、clock 和 turnId。当前调度按 25 帧/秒处理 pts（秒）。`scripts/client-preview/Preview.vue` 在 zhi-jin 角色挂载 MouthOverlay.vue。它使用 png 贴片或 refPose 和 aperture 近似开口，首次开口后回传 museum-mouth-painted。现有贴片不能直接还原 40 点三维轨迹。

## 建议迁移顺序

1. 先在预览 iframe 内增加可切换的渲染组件，保留原语音播放器、问答、打断和录制。将 [静态模块](integration.md) 部署到管理后台同源目录。每个动作绑定自己的 profile、video、motion，按原视频哈希和裁剪版本匹配。待机和讲解不能共用一条头姿轨迹。compact 裁剪版要重新校准或精确转换坐标。
2. 新增可选消息 `museum-guide-mouth-v1`，保留 turnId 和 run。建议 value 使用下方结构。只接受来自父窗口且 origin 匹配的消息。以当前有效轮次为准，丢弃被中断会话的迟到帧。

```json
{"type":"museum-guide-mouth-v1","turnId":"turn-1","run":3,"value":{"timeMs":120,"pose":{"gap":0.16,"spread":1.02,"purse":0.01}}}
```

3. 先用参数模式验证动作切换。旧 aperture 只有开口强度，需按阿央实测最大开口换算成 gap。没有有效参数或只有 PNG 时沿用旧组件。高质量接入建议让服务端从现有播报音频输出 neutral 与时间戳轨迹，避免再次请求语音合成。当前 OpenLipSync 没有对外的任意 PCM 上传推理接口，该部分需后续适配。
4. 按音频实际播放进度选口型，按 video.requestVideoFrameCallback 的 mediaTime 选头姿，两者分别乘 1000 转毫秒。新轨迹按时间检索，绕过旧的 25 FPS 索引及两帧预移。已有录制回放应按协议版本分流。
5. 画布输出整个人物。保留视频作为解码源，在原人物位置等比显示画布，避免叠加两个人物或重复绘嘴。首个有效开口提交后按原 run 回传一次 museum-mouth-painted 与绝对时间。暂停、打断、切换动作和卸载时分别冻结、复位、重新绑定、取消回调并释放实例。

## 联调验收

- 待机、讲解、透明 WebM 循环和裁剪版本分别检查嘴角定位、黑边及闪烁。
- 连续两轮对话，中途打断第一轮。检查闭口、旧帧隔离、首开口回执及录制回放。
- 在相同音频、分辨率和设备上对照旧版，记录首开口、音画偏差和丢帧。模型或 WebGL 初始化失败时回退旧组件。
