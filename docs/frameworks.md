# Vue 3 和 React 组件

两个入口共享 [浏览器 API v1](integration.md)，按项目框架选择一个即可。组件管理画布，宿主管理播放时间。仅在客户端挂载后才加载 WebGL。

## 在已有项目中使用

假设应用和 OpenLipSync 在同一父目录，先在应用根目录执行下列命令。换成自己的相对路径即可。

```sh
npm --prefix ../OpenLipSync ci
npm --prefix ../OpenLipSync run build:web
npm install ../OpenLipSync
node ../OpenLipSync/scripts/assets.mts public/openlipsync
```

脚本将运行时、舌体模型和默认人物复制到指定的静态目录。更新版本后重新复制。子路径部署时设置 sdkUrl，例如 `/museum/openlipsync/openlipsync.js`。仅使用可信的本地模块地址。服务需提供静态文件，不能把脚本、模型或 JSON 路径重写成应用首页。

## Vue 3.3+

```vue
<script setup>
import { ref } from 'vue'
import { OpenLipSync } from 'openlipsync-browser/vue'
const gap = ref(0)
</script>

<template>
  <OpenLipSync :input="{ pose: { gap } }" quality="balanced" @error="console.error" />
  <input v-model.number="gap" type="range" min="0" max="0.32" step="0.01" />
</template>
```

## React 18.2 / 19

```jsx
import { useState } from 'react'
import { OpenLipSync } from 'openlipsync-browser/react'

export default function Avatar() {
  const [gap, setGap] = useState(0)
  return <>
    <OpenLipSync input={{ pose: { gap } }} quality="balanced" onError={console.error} />
    <input type="range" min="0" max="0.32" step="0.01"
      value={gap} onChange={e => setGap(e.target.valueAsNumber)} />
  </>
}
```

## 共同约定

| 属性或事件 | 用法 |
| --- | --- |
| profile | 人物 profile.json 的 URL。省略时使用内置阿央。变更后重新创建实例 |
| sdkUrl | 默认 /openlipsync/openlipsync.js，变更后重新加载 |
| quality | basic、balanced 或 detail，默认 balanced |
| input | 每次更新传新对象。支持 pose、track、timeMs、source 和 actor。详见 [类型](../src/web/openlipsync.ts) |
| @ready / onReady | 初始化后收到 Player。高频播放可直接调用 player.draw，避免每帧更新组件树 |
| @error / onError | 加载或绘制失败时收到错误，宿主可切换回原画 |

组件自动释放实例。使用命令式 draw 时省略 input，切换人物和卸载前取消宿主的帧回调，避免旧回调继续绘制。若使用响应式轨迹，Vue 建议用 shallowRef 保留大型轨迹。示例验证使用锁文件中的 Vue 3 和 React 19，未对所有兼容版本逐一测试。
