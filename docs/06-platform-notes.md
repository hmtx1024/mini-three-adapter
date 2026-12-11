# 06 · 微信小游戏平台差异、已知坑与诊断

> 平台规范：[微信开放文档 · Adapter](https://developers.weixin.qq.com/minigame/dev/guide/runtime/adapter.html)、[渲染](https://developers.weixin.qq.com/minigame/dev/guide/base-ability/render.html)、[WXWebAssembly](https://developers.weixin.qq.com/minigame/dev/guide/performance/perf-webassembly.html)、[iOS 高性能模式](https://developers.weixin.qq.com/minigame/dev/guide/game-engine/unity-webgl-transform/Design/iOSOptimization.html)，以及小游戏配置（game.json）说明。

## 6.1 运行时基本事实

| 事实 | 对本适配层的约束 |
| --- | --- |
| iOS = JavaScriptCore，Android = V8；**无 DOM/BOM**，无全局 `document`/`window` | 必须由 `MiniThreeScope` 提供 shim |
| 基础库不附带 DOM 兼容层，需由应用自行引入 | 适配层不假设宿主已存在任何兼容对象 |
| 首次 `wx.createCanvas()` 得到唯一**上屏画布**，后续均为离屏 | `getScreenCanvas()` 必须只调用一次并缓存；能力探测只能用 `createOffscreenCanvas` |
| `Canvas.getContext('webgl2')` 返回标准 WebGL2 上下文 | three ≥ r163 需要 WebGL2；默认 `defaultContextType: 'webgl2'` |
| `wx.setPreferredFramesPerSecond` 可锁帧 | `createWeChatGameRuntime({ preferredFps })` |
| 基础库 2.13.0+ `WXWebAssembly`，2.15.0+ Worker 内可用；支持 `.wasm` / `.wasm.br` | 插件 `brotli` 选项、资产分包 |
| Worker 并发上限 **1**，目录只能放 JS，分包需先 `preDownloadSubpackage` | 所有 worker/wasm 输出到一个 `outputDir` |
| iOS 高性能+ 建议用于 WebGL2 / 内存压力大的游戏 | `game.json` 的 `iOSHighPerformance+`；见 §6.5 |

## 6.2 导入顺序（最容易踩的坑）

ESM 静态导入会在模块体执行之前求值。若入口文件顶部写了 `import * as THREE from 'three'`，而 `createRuntime()` 在下面才执行，则 three 模块初始化期间读到的仍是占位作用域。

**推荐**：入口只导入适配层，用动态 import 加载场景：

```ts
import { createWeChatGameRuntime } from 'mini-three-adapter/wechat-game';
const runtime = await createWeChatGameRuntime();
const { startScene } = await import('./scene.js'); // scene.js 里才 import three
```

**兜底**：`createWeChatGameRuntime({ installGlobals: true })`，把 shim 显式挂到 `globalThis`（可逆），适合无法改导入结构的老项目。

诊断：占位作用域里 `document` / `navigator` / `screen` / `location` / `history` 读作 `undefined`（`typeof` 永不抛错），其余键真正取值时会抛
`Scoped global "xxx" was read before a runtime was created`，直接提示上述两种解法。早读过的环境全局会被记录下来，`createRuntime()` 启动时 `warnOnce` 汇总一次，指向「three 求值过早」。

## 6.3 已知坑位与处理

| 症状 | 原因 | 本项目处理 |
| --- | --- | --- |
| `createImageBitmap` 相关报错 | PC 小程序提供了该函数却没有原生 `Blob` | `scope.createImageBitmap = undefined`，插件 `forceUndef` 保证 three 走降级分支 |
| `PMREMGenerator.fromScene` 返回纯黑贴图 | 部分设备 WebGL 深度缓冲未清除 | 不在运行时改写 `WebGLRenderer.render`。应用层按需：每次 render 后 `renderer.clearDepth()`，或配置 `renderer.autoClearDepth`。见下方代码 |
| 开发者工具报 `Unexpected token` | `node_modules` 里用了较新语法 | 构建 `target: 'es2019'`（消除 `?.` / `??`）；必要时开发者工具开启「将 JS 编译成 ES5」或加 Babel |
| 多指触摸卡死 / 包围盒历史数据报错 | 事件桥缓存的包围盒在多指场景失效 | `PointerBridge` 用 pointerId 状态机 + 单一缓存 rect，`touchcancel` 会清理指针 |
| `getExtension` 返回数字而非对象 | 部分 Android 基础库 | `normalizeWebGL: true`（默认）把数值/布尔归一成对象或 `null`，并补 `drawingBufferWidth/Height` |
| `instanceof HTMLCanvasElement` 为 false | wx canvas 不是 DOM 类实例 | `Symbol.hasInstance` + `WeakSet` 注册表 |
| 用 `new Proxy(canvas)` 后渲染异常 | 微信内部 WeakMap 按对象身份校验 | **禁止** Proxy / 克隆 / 改原型，只 `defineProperty`（ADR-0004） |
| 重复调用 `wx.createCanvas()` 导致黑屏 | 第二个画布是离屏的，不显示 | `getScreenCanvas()` 缓存；额外画布一律走 `createOffscreenCanvas` / `runtime.createCanvas()` |
| WebGPU 相关 API 报错 | 小游戏无 WebGPU | 插件 `webgpu` 策略；默认告警 |
| three 版本升级后控件失效 | r170+ 用 `three/addons/`，`outputColorSpace` 取代 `outputEncoding` | 示例与 `rendererHints` 使用新 API；插件 include 覆盖两种路径 |
| `img.onload` / `addEventListener('load')` 永不触发，纹理靠超时兜底 | 图片 shim 只建了「合成事件 → 用户回调」这条边，没有「原生 load → 合成事件」；部分宿主的 `onload`/`onerror` 读不到描述符，但支持直接赋值 | `createImageFactory` 在 patch 前抓原生入口，按「原生 `addEventListener` → `onload` 赋值 → `wx.getImageInfo` 诊断 → 2s watchdog」四级兜底；宿主形态写入 `image-native-events` 告警的 payload |
| 真机纹理全部空白/超时，模拟器正常且**无报错** | 真机宿主在**事件触发时读 `image.onload`** 并调用读到的值；shim 访问器的 getter 只回用户回调登记表，把 Tier-2 写入的桥接函数遮蔽成 `undefined`（three 只用 `addEventListener`，从不赋 `onload`） | getter 非派发期间恒回桥接函数、`dispatchEvent` 行内派发期间回用户回调（[ADR-0011](./adr/0011-host-callback-slot-bridging.md)）；看门狗超时 `warnOnce('image-events-timeout')`，不再静默 |
| 真机图片 `width/height` 恒 0、`complete` 恒 false、无任何事件（0.1.8 后仍不出图） | `src` 读取为**数据属性**但写入经宿主 interceptor 触发加载；`defineProperty` 接管（含 0.1.5 的「还原描述符写一次」）把原生加载钩子换成死的普通属性——图片从未开始加载。且真机 `addEventListener` 是空壳，else-if 导致 `onload` 槽位没接线 | `src` 为数据属性时完全直通、绝不 `defineProperty`；`addEventListener` 与 `onload`/`onerror` 并行接线，watchdog `path` 报组合值（[ADR-0012](./adr/0012-host-data-property-boundary.md)） |
| 纹理是 `.webp` 但真机加载失败 | 该设备的图片解码器不支持 WebP | 纹理改用 PNG / JPEG；`wx.getImageInfo` 失败时告警会点名格式与路径 |
| `canvas.onpointerdown = fn` 之类行内处理器不触发 | 事件方法被绑定到内部对象，`this['on'+type]` 查找落空 | `patchEventTarget` 把宿主对象作为行内处理器宿主传入 |
| `texture.image` 是个没有 `src` 的空壳，贴图不显示 | 监听器里的 `this` 是内部 `MiniEventTarget`，three `ImageLoader` 把它当成 `<img>` 存进 `Texture.source.data` | `dispatchEvent` 把 `this`、`event.target`、`currentTarget` 全部转发到宿主元素；`event.target` 不再暴露内部监听表 |
| 预置 `GameGlobal.screencanvas` 的宿主偶发黑屏 | 探测回退拿到的正是上屏画布，`getContext` + `WEBGL_lose_context` 把它废掉 | 无 `createOffscreenCanvas` 时干脆不兜底；兜底时按 `reservedCanvases`（本次使用的画布 + 缓存画布 + `GameGlobal.screencanvas` + `globalThis.canvas`）逐个比对身份，命中任一即放弃并退回 `webgl2Source: 'inferred'`（ADR-0008） |
| H5 上 canvas 收不到 `pointer` / `wheel`，或 `canvas.dispatchEvent(realEvent)` 抛 `Cannot set property target` | 真实 `HTMLCanvasElement` 的事件方法被 `MiniEventTarget` 覆盖，浏览器内部派发绕过了 JS 侧的私有监听表 | 0.1.7 起 `browser` 绑定声明 `nativeEventTarget: true`，事件方法与 DOM 成员不再被覆盖（ADR-0010）。升级前的旧版本只能把监听挂到真实 `document` 上绕开 `runtime.canvas` |
| `ReferenceError: Request is not defined`，栈顶 `FileLoader.load` 的 `new Request(url, {` | three r152+ 的 `FileLoader` 先构造 `Request` / `Headers` 再 `fetch(req)`；小游戏没有这些全局，旧版作用域里也没有 | 含 [ADR-0014](./adr/0014-fetch-api-shims.md) 的版本在作用域里提供 `Request` / `Headers` / `Response`，`fetch` 接受 Request。**包内本地文件**见下一行 |
| `loader.load('assets/a.glb')` 失败，`wx.request` 报 url 不合法 / `request:fail` | `wx.request` 不接受本地路径；包内文件从项目根读（`/a/b/c`、`a/b/c` 合法，`./`、`../` 不合法），本地文件是 `wxfile://…`（开发者工具里是 `http://usr/…`、`http://tmp_xxx/…`） | 显式开启 `fetchLocalFiles`（默认 `false`），`scope.fetch` / `scope.XMLHttpRequest` 改走 `wx.getFileSystemManager().readFile`（[ADR-0016](./adr/0016-local-file-fetch.md)）。只支持 GET，单文件上限 100 MB，无流式进度；含 `..` 的路径会被拒绝并提示改用根相对路径或 `localFiles.base` |
| 缺失包内文件时错误没有「包内路径从项目根写起」提示，reason 甚至显示 `unknown error` | 宿主 `readFile` 的 `fail` 形态不一致：开发者工具只给 `{ errMsg }`（无 `errno`），部分 Android 直接给裸字符串，`errno === 1300002` 判定落空 | `localReadError` 归一 `errno` / `errMsg` / `Error.message` / 裸字符串，not-found 同时按 `errno 1300002` 与消息文案判定；`permission denied` 等无关错误不误加提示 |
| XHR 的 `onload` / `onabort` / `onerror` 触发两次 | `MiniEventTarget.dispatchEvent()` 末尾已经调用行内 `on<type>`，`MiniXMLHttpRequest` 又手动调用了一次 | 删除手动调用，终态事件统一由 `dispatchEvent` 投递一次；`onerror` 的事件对象保留 `error` / `message` |
| 横竖屏切换后 OrbitControls 旋转 / 缩放错位 | 画布 rect（`clientHeight` / `getBoundingClientRect()`）与 `PointerBridge` 的缓存 rect 只在 `runtime.resize()` 里刷新，`wx.onWindowResize` 不触发它 | 窗口变化时自动重测（`autoResizeRect`，默认开；同步绑定在 `resize` 事件之前生效）。`resize()` 在「只有画布 rect 变了」时也会补发 `resize` |
| 双击触发三次 `click` | 旧逻辑在 `tap` 之后 350ms 内的 `touchend` 再补一次 `click`；同时转发 `bindtouchend` 与 `bindtap` 的页面会叠加 | `click` 只由 `tap` 产生 |
| `logLevel: 'silent'` / 自定义 `reporter` 下仍有能力探测、图片桥告警 | 平台层与 runtime 各自 `createDiagnostics` | 内置入口共享同一个实例；`RuntimeOptions.diagnostics` 可显式传入 |
| 预置 `GameGlobal.screencanvas` + 无 `createOffscreenCanvas` 时 `document.createElement('canvas')` 抛错 | 离屏兜底调用的 `wx.createCanvas()` 交回了上屏画布，适配层拒绝把它当离屏画布发出去（[ADR-0015](./adr/0015-offscreen-canvas-identity-guard.md)） | 升级基础库，或显式传 `canvas` 让首次 `createCanvas()` 已被消耗。旧版本在这个组合下会静默把上屏画布当离屏画布用，症状是黑屏 |
| XHR 文本响应里的中文变成乱码 | 旧实现把 wx 返回的字符串按 `charCodeAt & 255` 转字节再 UTF-8 解码 | 文本响应直接使用宿主字符串 |
| `LoadingManager.abort()` 后 `FileLoader` 仍触发 `onLoad`，在途请求不中断 | three r0.187 只在 `typeof AbortSignal.any === 'function'` 时合并 `FileLoader` 与 `LoadingManager` 的 signal；作用域里的 `MiniAbortSignal` 没有静态 `any()`，条件为假 | `MiniAbortSignal.any()` 合并信号并传播 abort（已 abort 的输入立即继承 `reason`，后续 abort 同步传播并清理监听）；`FileLoader.abort()` 等既有路径不变（[ADR-0017](./adr/0017-abortsignal-any.md)） |

深度缓冲补丁（应用层显式启用）：

```ts
renderer.setAnimationLoop(() => {
  renderer.render(scene, camera);
  // 仅当遇到 PMREM / 后处理黑屏时开启，会有额外开销
  if (needsDepthWorkaround) renderer.clearDepth();
});
```

### 6.3.1 图片事件桥接的宿主形态

`wx.createImage()` 返回的对象在模拟器与不同真机 / 基础库上形状不一致。「能读描述符」只是其中一种形态，
所以 `createImageFactory` 在 `patchElement` **之前**按顺序抓取四种入口：

| 宿主形态 | 抓取方式 | 结果 |
| --- | --- | --- |
| 原生 `addEventListener('load'/'error')` | patch 前 `bind` 保存，patch 后直接调用原生方法 | 最优；`onload` 描述符是否存在都不影响 |
| `onload` / `onerror` 可赋值，宿主**赋值时存回调**（模拟器形态） | 在定义 shim 访问器**之前**直接 `img.onload = forward` | 正常出图 |
| `onload` / `onerror` 可赋值，宿主**事件触发时读属性**（真机形态，0.1.7 空白根因） | 同上 + shim 访问器 getter **非派发期间恒回桥接函数**，宿主读到的永远是函数 | 已修；`finish` 幂等，宿主「既存又读」也不会双发 |
| 宿主 `addEventListener` 是**空壳**（注册后从不派发图片事件，0.1.9 真机探针） | 槽位接线不再 else-if：`addEventListener` 与 `onload`/`onerror` **并行**挂，`finish` 幂等保证单次收敛 | 已修；watchdog 超时 `path` 报组合值（如 `addEventListener+onload`） |
| `src` 读取为**数据属性**（真机形态，写入经 interceptor 触发原生加载，0.1.9 根因） | **不安装** shim 访问器，普通写入直达宿主；有界轮询（100ms × ≤120）侦测首次写入后触发兜底 | 已修；`defineProperty` 接管（含「还原描述符」）会把原生加载钩子换成死属性，已删除（ADR-0012） |
| 接受赋值但**永远不调用** | 无法从形状上识别 | 由 watchdog 兜底：2s 后按 `complete` 判定，见下 |
| 只能读描述符、且不可赋值 | — | 走下一级 |
| 只有 `wx.getImageInfo` | `src` 赋值时调用 `getImageInfo({ src })` | **不出图**：`getImageInfo` 只解码元数据、不填充图片像素，合成 `load` 会让 three 上传空纹理，因此改为派发带 `reason` 的 `error` |
| 以上都没有 | 2s watchdog | 派发 `error`（`reason: 'image-events-timeout'`），不再静默挂到业务自己的超时 |

**watchdog 无条件生效**：只要 `src` 被赋值就上闹钟，与宿主形态无关。原因是「槽被填上了」证明不了宿主会调用它，
而这种宿主在 2s 之前与正常加载完全无法区分。到点时：

- 宿主 `complete` 为真 → 派发 `load`（浏览器语义下 `complete` 就意味着 `load` 已经发生过），`reason: 'watchdog-complete'`；
- 否则派发 `error`，`reason: 'image-events-timeout'`，`detail.path` 指认是哪一级入口「看起来挂上了」，同时 `warnOnce('image-events-timeout', …, { path, src })`——超时不再只存在于 error detail 里，裸 console 也看得见。

真实 `load`/`error` 永远优先：终态只派发一次，闹钟在事件到达时被清掉。

> 2s 是按「纹理在包内、本地解码」设定的。若业务确实用 `img.src` 直接加载**网络大图**，2s 可能不够——
> 那种场景建议先 `wx.downloadFile` 再指向本地路径，或自己预加载后交给 `new THREE.Texture(image)`。

要点：

- 描述符不是唯一入口：有的宿主 `Object.getOwnPropertyDescriptor(img, 'onload')` 返回 `undefined`，但 `img.onload = fn` 仍然有效并能触发。
- 「能赋值」也分两种**消费时序**：模拟器在赋值那一刻把回调存进宿主内部、事件时直接调用存值；真机在事件触发时读 `image.onload` 属性并调用读到的值。shim 的 `onload` / `onerror` getter 因此在非派发期间**永远返回桥接函数**，只有 `dispatchEvent` 行内派发期间返回登记的用户回调——前者保证真机读到的不是 `undefined`（0.1.7 真机空白根因），后者防止行内派发递归回桥接、用户回调双发（[ADR-0011](./adr/0011-host-callback-slot-bridging.md)）。
- **`addEventListener` 与槽位并行接线**（0.1.9）：真机的 `addEventListener` 可能是只注册不派发的空壳，不能因为它「挂上了」就跳过 `onload`/`onerror`；`finish` 幂等，双通道也只收敛一次。
- **`src` 同样要按形态分流**：accessor 宿主（模拟器 / H5）才安装拦截访问器；读取为**数据属性**的宿主（真机）写入经 interceptor 触发加载，`defineProperty` 接管——包括「还原捕获的描述符再写一次」——会把原生加载钩子换成死的普通属性，图片从未开始加载。数据属性宿主完全直通，兜底由有界轮询触发（[ADR-0012](./adr/0012-host-data-property-boundary.md)）。对象 URL 已改为 `createObjectURL` 直接返回 `data:`（0.1.10，[ADR-0013](./adr/0013-object-url-data-uri.md)），这类宿主无需任何拦截即可加载。
- 「能赋值」还不等于「会触发」：这是 0.1.6 修的边界；不要用 `typeof img.onload === 'function'` 判断宿主是否健康。
- `patchElement` 在**没有原生事件系统**的宿主上会覆盖 `addEventListener`（小程序 / 小游戏），任何「用原生事件」的方案都必须在它之前保存引用，否则拿到的是 shim。浏览器 canvas 例外：`nativeEventTarget: true` 时事件方法与 DOM 成员一律不动（[ADR-0010](./adr/0010-native-event-target-boundary.md)）。
- `src` 为**可写数据属性**的宿主完全直通：适配层不安装访问器，也不做「还原描述符再写一次」（0.1.5 的做法已删除，那会把宿主的加载钩子换成死属性），兜底由有界轮询触发（[ADR-0012](./adr/0012-host-data-property-boundary.md)）。
- `complete` 在 `load` 与 `error` 后都为 `true`，`decode()` 在 `error` 时 reject（与浏览器一致）。
- 退化路径的告警 payload 带宿主形状（`onload: 'missing' | 'data' | 'data-readonly' | 'accessor'`、`addEventListener`、`getImageInfo`、`ownNames`），可直接贴进 issue。
- 工厂级的 watchdog / 轮询定时器登记在一处，`ImageFactory.dispose()`（由 `runtime.dispose()` 调用）统一清空——运行时销毁后不会再有事件迟到触发。

真机自证（避免把宿主问题误判成路径或打包问题）：

```js
const img = wx.createImage()
console.log({
  ownOnload: Object.getOwnPropertyDescriptor(img, 'onload'),
  hasAddEventListener: typeof img.addEventListener,
  onloadType: typeof img.onload,
  ownNames: Object.getOwnPropertyNames(img).slice(0, 16),
})
const probe = wx.createImage()
probe.onload = () => console.log('native onload fired')
probe.onerror = (e) => console.log('native error', e)
probe.src = 'textures/normal.png'
```

## 6.4 尺寸 / DPR / 安全区

- `windowInfo.pixelRatio = min(rawPixelRatio, pixelRatioCap)`，默认上限 2（避免 3~4 倍 DPR 造成 GPU 压力）。
- `runtime.on('resize', ...)` 里同步更新 `camera.aspect`、`renderer.setSize(w, h, false)`、`renderer.setPixelRatio(...)`。
- 窗口尺寸变化（`wx.onWindowResize`）时运行时会**自动重测画布 rect** 并刷新 `PointerBridge` 的缓存（`autoResizeRect`，默认开），因此 `resize` 回调里读到的 `canvas.getBoundingClientRect()` / `clientWidth` 已是新值；异步绑定（小程序的选择器查询）稍后落地。
- 小程序里 `getCanvasRect()` 通过 `createSelectorQuery().fields({node, rect, size})` 异步获取；`runtime.resize()` 会重新查询并更新事件桥的 rect 缓存——画布在窗口没变的情况下移动时，`resize()` 也会补发一次 `resize`。
- 若基础库没有 `wx.onWindowResize`，`WindowInfoStore` 会告警，业务需主动 `await runtime.resize()`。
- `safeArea` 在 `WindowInfo.safeArea` 中透出（若平台提供）。
- 前后台切换会同步 `document.visibilityState` / `document.hidden` 并在 `document` 上派发 `visibilitychange`（three 的 `Timer.connect(document)` 依赖它重置 delta）。

## 6.5 包体、分包与高性能模式

- 官方文档标注单个主包/分包 ≤ 4MB、总包 ≤ 8MB（**以控制台当前额度为准**）。
- three 本体建议用 `manualChunks` 拆成独立 chunk 并放入分包；示例见 [`examples/wechat-minigame/vite.config.ts`](../examples/wechat-minigame/vite.config.ts)。
- `mini-three-assets.json` 会给出 `game.json` 建议：worker 目录设为 `{ path: 'assets/three', isSubpackage: true }`，并在创建 Worker 前调用 `wx.preDownloadSubpackage({ packageType: 'workers' })`。
- `.wasm.br` + Brotli 是官方推荐的减包手段。
- iOS 高性能模式（`iOSHighPerformance: true`）下内存限制更严，代码分包基本是必须的；高性能+（`iOSHighPerformance+: true`）把渲染移回微信进程，官方明确建议使用 WebGL2 且内存压力大的游戏开启，开启后需验证进程内存、渲染兼容性与帧耗时。

## 6.6 能力探测与降级

`runtime.report()` 输出：

```
mini-three-adapter capability report
  platform            : wechat-game
  baseLibraryVersion  : unknown
  WebGL2 / WebGL1     : true / true
  WebGL2 source       : probe
  offscreenCanvas     : true
  worker / wasm       : false / true (brotli: true)
  nativeImage         : true
  triggerGC           : true
  getWindowInfo       : true (resize events: true)
```

- `probeContext()` 优先用 `wx.createOffscreenCanvas({type:'webgl2'})` 探测并主动 `WEBGL_lose_context` 释放，**不会**占用上屏画布。
- 只有离屏 API **存在**但答不出 WebGL2 时，小游戏绑定才会回退到第二次 `wx.createCanvas()` 实测；离屏 API 完全不存在时直接放弃兜底——因为那时无法判断「首次 `createCanvas()`」是否已被消耗，兜底等于掷硬币。小程序绑定从不回退：它的画布节点来自选择器查询，直接探测会用默认属性抢先创建真实上下文。决策见 [ADR-0007](./adr/0007-capability-probe-fallback.md)、[ADR-0008](./adr/0008-probe-fallback-boundary.md)。
- 回退有一道身份守卫：调用方传入 `reservedCanvases`（本次使用的画布、缓存的上屏画布、`GameGlobal.screencanvas`、`globalThis.canvas` 的并集），`createCanvas()` 返回其中**任一对象**就立刻放弃，既不 `getContext` 也不 `WEBGL_lose_context`。基准必须是「所有可能的上屏画布」而不是「本次使用的画布」：宿主既预置 `screencanvas` 又显式传 `canvas` 时，两者不是同一个对象。
- 两者都无法判定时返回 `undefined`，`webgl2` 按基础库版本推断，`webgl2Source` 标为 `'inferred'` 并告警一次。**「探测不到」不等于「不支持」**。
- 探测结果可用 `capabilities` 选项覆盖（用于测试或已知机型分级），此时 `webgl2Source` 为 `'override'`。
- 实测 `webgl2: false` 时会告警，但**不会静默降级到 WebGL1**——three ≥ r163 本来就要求 WebGL2，静默降级只会延后报错。
- `wx.createImage` 不存在时回退 `OffscreenCanvas.createImage()`；`triggerGC` 存在与否会影响 image 创建路径的选择。

## 6.7 诊断命令 / 日志

```ts
const runtime = await createWeChatGameRuntime({
  logLevel: 'debug',
  reporter: (level, message, payload) => myLogger(level, message, payload),
});
console.log(runtime.report());
runtime.on('contextlost', () => console.warn('WebGL context lost, rebuild resources'));
```

`warnOnce(key, ...)` 保证每帧的重复问题只报一次；`plugin.api.report()` 给出构建期统计。
