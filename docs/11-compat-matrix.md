# 11 · 兼容矩阵

> 状态说明：✅ 已验证 / 🟡 理论支持或单元测试覆盖，待真机 / ⚠️ 有限制 / ❌ 不支持。
> 每次发布前更新；真机验收清单见 [`docs/09`](./09-testing-and-release.md#97-真机验收清单发布前)。

## 11.1 three.js 版本

| three 版本 | 状态 | 说明 |
| --- | --- | --- |
| `>= 0.163.0`（r163+） | ✅ 目标区间 | r163 起 `WebGLRenderer` 要求 WebGL2，与本适配层默认一致 |
| `0.187.0` | 🟡 单元级 | 2026-11-08 npm 最新版；已按 Migration Guide 检查 `three/addons`、`outputColorSpace`、`setAnimationLoop`；待真机全量回归 |
| `0.151.0 ~ 0.162.x` | ⚠️ | 未针对 WebGL1 路径做专门适配，建议升级到 r163+ |
| `< 0.151.0` | ❌ | 不提供保证 |
| `three/webgpu` + TSL / NodeMaterial | ❌ | 小游戏无 WebGPU；插件默认告警，可选 `webgpu:'rewrite'` 仅适用于纯 WebGLRenderer 的简单场景 |

### 每次 three 升级需要复核的点

1. `DEFAULT_GLOBAL_NAMES`（`src/build/scope-rewrite.ts`）是否覆盖新增浏览器全局。
2. `patchElement` / `patchCanvas`（`src/core/element.ts`、`canvas.ts`）是否覆盖新增 DOM 属性。
3. import 路径：`three/addons/*` 与旧 `three/examples/jsm/*` 都要在插件 include 规则里。
4. `RGBELoader → HDRLoader`、`EffectComposer → PostProcessing` 等破坏性改名（r180+）。
5. `three/webgpu` 使用比例上升时，插件 `webgpu` 默认策略是否需要调整。
6. 用 `examples/` 的三个平台工程对 controls / loaders / postprocessing 类别做增量回归。

## 11.2 微信基础库 / 平台

| 能力 | 最低基础库 | 状态 | 依据 / 处理 |
| --- | --- | --- | --- |
| `wx.createCanvas` / `getContext('webgl2')` | — | ✅ | [渲染文档](https://developers.weixin.qq.com/minigame/dev/guide/base-ability/render.html) |
| 唯一上屏画布规则 | — | ✅ | `getScreenCanvas()` 单次缓存 |
| `wx.createOffscreenCanvas` | 2.7.0（小程序）/ 小游戏同期 | ✅ | 离屏画布首选来源；**API 完全不存在时不做回退**，退回版本推断（[ADR-0008](./adr/0008-probe-fallback-boundary.md)） |
| WebGL2 能力判定 | — | ✅ | 顺序：离屏实测 → 主画布实测 → 按基础库版本推断；`capabilities.webgl2Source` 标明来源，`'inferred'` 表示未实测 |
| 回退探测与上屏画布的身份冲突 | — | ✅ | `probeContext` 接收 `reservedCanvases`（本次画布 + 缓存画布 + `GameGlobal.screencanvas` + `globalThis.canvas`），`createCanvas()` 返回其中任一对象即放弃、不 `getContext`（含宿主显式传 `canvas` 的窄口子） |
| `wx.getWindowInfo` | 较新版本 | ✅ | 回退 `getSystemInfoSync` |
| `wx.onWindowResize` | — | 🟡 | 不可用时告警，需手动 `runtime.resize()` |
| `WXWebAssembly` | 2.13.0（Worker 内 2.15.0） | 🟡 | [官方文档](https://developers.weixin.qq.com/minigame/dev/guide/performance/perf-webassembly.html)；插件按引用拷贝 wasm |
| `.wasm.br` Brotli | — | 🟡 | `assets.brotli: true` |
| Worker（分包） | 2.0.10 | 🟡 | 需 `wx.preDownloadSubpackage({packageType:'workers'})`；并发上限 1 |
| 分包加载 | 2.1.0 | 🟡 | `game.json` 建议由 manifest 生成 |
| iOS 高性能 / 高性能+ | 需后台开通 | 🟡 | `game.json` 的 `iOSHighPerformance` / `iOSHighPerformance+`；官方建议 WebGL2 场景开启高性能+ |
| `wx.triggerGC` | — | ✅ | 影响 image 创建路径判定 |

## 11.3 平台支持

| 平台 | 入口 | 状态 | 备注 |
| --- | --- | --- | --- |
| 微信小游戏 | `mini-three-adapter/wechat-game` | ✅ 单元级 | 自动订阅 `wx.onTouch*`；完整示例 |
| 微信小程序（`<canvas type="webgl2">`） | `mini-three-adapter/wechat-miniprogram` | 🟡 | 需 WXML 转发 `bindtouch*`；`selectorCtx` 传组件实例 |
| 浏览器 / H5 双端 | `mini-three-adapter/browser` | ✅ 单元级 | `globalThis` 不被覆盖；canvas 的原生事件目标与 DOM 成员同样保留（ADR-0010，`nativeEventTarget`） |
| 其他小程序 / 小游戏平台 | 自定义 `PlatformBinding` | 🟡 框架就绪 | 按 [`docs/08`](./08-extension-guide.md#81-新增一个平台) 实现 |
| WebView 套壳 | 不在范围内 | ❌ | 本方案用于非 WebView 原生渲染 |

## 11.4 Web / DOM API 覆盖

| API | 提供方式 | 状态 |
| --- | --- | --- |
| `window` / `self` / `globalThis`（作用域内） | `MiniThreeScope` 自引用 | ✅ |
| `document.createElement('canvas' \| 'img')` | `createDocument` | ✅ |
| `document.createElementNS` / `body` / `visibilityState` | `createDocument` | ✅ |
| `HTMLCanvasElement` / `HTMLImageElement` / `HTMLElement` / `OffscreenCanvas` / `ImageData` / `DOMRect` 的 `instanceof` | `Symbol.hasInstance` 注册表 | ✅ |
| `Event` / `EventTarget` / `CustomEvent` / `PointerEvent` / `MouseEvent` / `MessageEvent` / `ProgressEvent` | `polyfills/event.ts` | ✅ |
| `Blob` / `URL.createObjectURL` / `URL.revokeObjectURL` | 直接返回 `data:` URI（无注册表，`revoke` 为 no-op） | ✅ 真机验证（Android / 基础库 3.18.0，1.77 MB URI） |
| `URL` 构造 / 相对路径解析 | `MiniURL` | ✅ |
| `TextEncoder` / `TextDecoder` / `atob` / `btoa` | `polyfills/text-encoding.ts` | ✅ |
| `fetch` / `XMLHttpRequest` / `AbortController` / `AbortSignal.any()` | `wx.request` 桥接；`fetchLocalFiles`（opt-in）让非网络 URL 走 `wx.getFileSystemManager().readFile`（[ADR-0016](./adr/0016-local-file-fetch.md)）；宿主 `fail` 形态归一，XHR 行内回调单次投递；`MiniAbortSignal.any()` 合并信号，`LoadingManager.abort()` 可中断 `FileLoader`（[ADR-0017](./adr/0017-abortsignal-any.md)） | 🟡 网络待真机验证；本地文件错误归一、XHR 回调单发与 `LoadingManager.abort()` 已通过开发者工具 + Android 真机（2026-12-11，`three@0.187.0` / 基础库 `3.18.2`） |
| `Request` / `Headers` / `Response` + `fetch(Request)` | `polyfills/network.ts` 的 `MiniRequest` / `MiniHeaders` / `MiniResponse`（[ADR-0014](./adr/0014-fetch-api-shims.md)） | ✅ 单元级；three r152+ `FileLoader` 的硬依赖，缺失时所有 loader 报 `Request is not defined` |
| `AudioContext` | 宿主原生优先，其次 `wx.createWebAudioContext` 的构造器包装 | 🟡 单元级（`new AudioContext()` 可用） |
| `requestAnimationFrame` / `cancelAnimationFrame` | `FrameScheduler` | ✅ |
| `performance.now` | `wx.getPerformance` → `Date.now` 回退 | ✅ |
| `getComputedStyle` / `matchMedia` / `screen` / `navigator` | 轻量模拟 | ⚠️ 仅够 three 使用，非完整实现 |
| `createImageBitmap` | **故意为 `undefined`** | ✅ 让 three 走降级分支 |
| 图片原生事件（`img.onload` / `addEventListener('load')` / `decode()`） | 四级桥接：原生 `addEventListener` 与 `onload`/`onerror` 槽位**并行**接线 → `wx.getImageInfo` 诊断 → 2s watchdog；`onload` getter 非派发期间恒回桥接（ADR-0011）；`src` 为数据属性的真机宿主完全直通 + 有界轮询兜底（ADR-0012） | ✅ 单测 26 例覆盖「赋值即存 / 触发时读属性 / src 为 accessor 或数据属性 / 空壳 addEventListener」全部宿主形态；**真机复测通过**（0.1.9，业务侧 2026-11-22，`e59bf80` 构建对照出图） |
| 纹理格式 | PNG / JPEG | ✅ WebP 在部分真机解码失败，见 §11.6 |
| `FileReader` / `WebSocket` / `AudioContext` | 缺省或透传 | ⚠️ 业务需要时按 `docs/08` 扩展 |
| `Worker` / `WebAssembly` | 透传宿主全局（`WXWebAssembly`） | 🟡 |
| `ResizeObserver` | no-op | ⚠️ |
| 完整 DOM（布局、CSS、事件冒泡树） | 不提供 | ❌ 超出范围 |

## 11.5 场景回归记录

以 three 官方示例场景为主体建立回归集，用 `examples/` 的三个平台工程逐一接入验证。

| 类别 | 覆盖目标 | 状态 | 备注 |
| --- | --- | --- | --- |
| `controls_*` | OrbitControls / TrackballControls / TransformControls 的多指交互 | ⬜ 未回归 | 优先验证 pointerId、capture、`pointercancel` |
| `loader_*` | GLTF / DRACO / KTX2 / OBJ / FBX | ⬜ 未回归 | `FileLoader` 的 Fetch API 依赖已补齐（ADR-0014）；**包内本地文件**需显式开启 `fetchLocalFiles`（默认 `false`，ADR-0016），开启后 `loader.load('assets/a.glb')` 直接可用。DRACO / KTX2 另需 Worker（`scope.Worker` 目前为 `undefined`） |
| `postprocessing_*` | EffectComposer / bloom / SSAO | ⬜ 未回归 | 注意深度缓冲与 render target 尺寸 |
| `animation_*` / `physics_*` | 骨骼动画 / wasm 物理 | ⬜ 未回归 | 涉及 wasm 资源预下载 |
| 基础渲染 | `examples/wechat-minigame`、`wechat-miniprogram`、`h5` | ✅ 单元级 | 164 个 Vitest 用例覆盖画布、事件、作用域、插件 |

每回归一条，在本表追加：`场景 id | three 版本 | 基础库 | 设备 | 结果 | 失败原因 | 新增 polyfill`。

## 11.6 已知限制汇总

1. 不模拟 WebGPU；`three/webgpu` 项目需改用 WebGL 构建目标。
2. `createImageBitmap` 恒为 `undefined`，依赖该 API 的库需自带降级。
3. 不提供完整 DOM；DOM 密集型 UI 库应走 WebView 方案。
4. 插件默认只改写 `node_modules` 中的三方生态代码；应用代码里直接写 `window` 不会自动改写（可开 `includeUserCode`）。
5. 对象 URL 直接返回 `data:` URI，不是浏览器 `blob:`；若有库硬编码 `blob:` 前缀或期望可 `fetch` 的 URL，需要适配。
6. Worker 分包、`.wasm.br`、iOS 高性能+ 需业务按 `mini-three-assets.json` 的 `gameJsonSuggestion` 自行配置，插件不直接改 `game.json`。
7. 纹理请使用 PNG / JPEG。**WebP 在部分真机上无法解码**（`wx.createImage` 直接触发 `error`），这与适配层无关；`mini-three-adapter` 只会在 `wx.getImageInfo` 失败时给出指向格式的告警。
8. 图片事件桥接依赖宿主投递事件。真正的 `load`/`error` 拿不到时（宿主三种入口全无，或接受了 `onload` 却永不调用），一律在 **2s** 内由 watchdog 给出终态：`complete` 为真则派发 `load`，否则派发 `error` 并 `warnOnce('image-events-timeout', …, { path, src })`。这意味着 >2s 才能解码完的网络大图会被判失败，包内纹理不受影响。宿主「触发时读属性」（ADR-0011）与「`src` 为数据属性」（ADR-0012）的形态由访问器恒回桥接与完全直通分别保证。对象 URL 现为 `data:` URI，数据属性宿主可直接加载（0.1.10 真机验证）。`runtime.dispose()` 会清空所有未触发的 watchdog / 轮询定时器。
9. `scope.Worker` 为 `undefined`（小游戏只有 `wx.createWorker(path)`），且 DRACO / KTX2 用 `URL.createObjectURL` 产生 `data:` worker 源——因此这两个 decoder 目前不可用，需要后续的 Worker shim。
10. `MiniResponse` 没有流式 `body`，three `FileLoader` 的下载进度回调（依赖 `response.body.getReader()`）不会触发。
11. 包内 / 本地文件读取是 **opt-in**（`fetchLocalFiles`，默认 `false`，ADR-0016）：只支持 GET，`readFile` 一次读进内存、单文件上限 100 MB，`content-type` 按扩展名推断，含 `..` 的路径会被拒绝。`data:` / `blob:` URL 不走文件系统，仍由 `wx.request` 处理（会失败）。宿主 `readFile` 的 `fail` 形态并不统一（`{ errno, errMsg }` / 只有 `errMsg` / 裸字符串 / `Error`），适配层归一后 not-found 才稳定追加「包内路径从项目根写起」提示。
