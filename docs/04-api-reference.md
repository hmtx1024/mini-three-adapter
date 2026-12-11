# 04 · API 参考

> 版本：0.1.13。所有签名以 `src/**` 与 `npm run build` 生成的 `dist/*.d.ts` 为准。
> 子路径导入可最大化 tree-shaking；`mini-three-adapter` 是汇总入口。

## 4.1 子路径

| 子路径 | 内容 |
| --- | --- |
| `mini-three-adapter` | 全部公开 API |
| `mini-three-adapter/core` | 平台无关运行时 |
| `mini-three-adapter/scope` | `getActiveScope()` 等（**构建插件注入的 import 目标**） |
| `mini-three-adapter/wechat-game` | 小游戏入口 |
| `mini-three-adapter/wechat-miniprogram` | 小程序入口 |
| `mini-three-adapter/browser` | 浏览器 / H5 / Node 测试 |
| `mini-three-adapter/polyfills` | 独立 polyfill |
| `mini-three-adapter/vite` | Vite 插件 |
| `mini-three-adapter/rollup` | Rollup 插件 + 高级 API |
| `mini-three-adapter/plugin` | `vite` 的别名 |
| `mini-three-adapter/package.json` | 读取包元信息（`version`、`exports`） |

---

## 4.2 生命周期

### `createRuntime(platform, options?) => Promise<MiniThreeRuntime>`

平台无关的总装配入口。通常不直接调用，而用下面的平台快捷函数。

```ts
function createRuntime(
  platform: PlatformBinding | PlatformFactory,
  options?: RuntimeOptions,
): Promise<MiniThreeRuntime>;
```

### `createWeChatGameRuntime(options?) => Promise<MiniThreeRuntime>`

```ts
interface WeChatGameOptions {
  wx?: WxLike;                       // 注入 wx（测试/非微信宿主）
  canvas?: WxCanvas;                 // 复用已有上屏画布
  capabilities?: Partial<Capabilities>;
  diagnostics?: Diagnostics;
  preferredFps?: number;             // wx.setPreferredFramesPerSecond
  createImage?: () => WxImage;       // 替换原始取图（默认 wx.createImage → OffscreenCanvas.createImage）
}
type WeChatGameRuntimeOptions = WeChatGameOptions & RuntimeOptions;
```

另有 `createWeChatGameBinding(options) => PlatformBinding`（同步）、`getScreenCanvas(wx, supplied?)`、`resetScreenCanvasCache()`（测试用）。

### `createWeChatMiniProgramRuntime(options) => Promise<MiniThreeRuntime>`

```ts
interface WeChatMiniProgramOptions {
  wx?: WxLike;
  selector: string;                  // 例如 '#gl'
  selectorCtx?: SelectorCtx;         // 自定义组件内传 this
  queryDelay?: number;               // 等待布局的毫秒数
  capabilities?: Partial<Capabilities>;
  diagnostics?: Diagnostics;
  createImage?: () => WxImage;       // 同 WeChatGameOptions
}
```

另有 `createWeChatMiniProgramBinding(options) => Promise<PlatformBinding>`。

### `createBrowserRuntime(options?) => Promise<MiniThreeRuntime>`

```ts
interface BrowserPlatformOptions {
  canvas?: HTMLCanvasElement;
  capabilities?: Partial<Capabilities>;
  diagnostics?: Diagnostics;
}
```

---

### `RuntimeOptions`

| 选项 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `pixelRatioCap` | `number` | `2` | 限制 DPR，`0` 表示不封顶 |
| `propagatePointerEvents` | `boolean` | `true` | 是否同时派发到 `document` / `window` |
| `emitMouseEvents` | `boolean` | `true` | 是否额外发 `mouse*` / `click` |
| `defaultContextType` | `'webgl2' \| 'webgl' \| '2d'` | `'webgl2'` | `document.createElement('canvas')` 的默认上下文 |
| `cacheContexts` | `boolean` | `true` | 缓存 `getContext()` 结果，保证上下文身份稳定 |
| `normalizeWebGL` | `boolean` | `true` | 修正 `getExtension` 返回值、`drawingBufferWidth/Height` |
| `fpsCap` | `number` | `0` | 逻辑帧率上限 |
| `slowFrameThreshold` | `number` | `0` | 慢帧告警阈值（ms） |
| `logLevel` | `'silent' \| 'error' \| 'warn' \| 'info' \| 'debug'` | `'warn'` | 日志级别 |
| `reporter` | `Reporter` | console | 自定义日志出口 |
| `capabilities` | `Partial<Capabilities>` | — | 覆盖探测结果（`webgl2` 被覆盖时 `webgl2Source` 记为 `'override'`） |
| `installGlobals` | `boolean` | `false` | 启动时立即注入全局（可逆） |
| `diagnostics` | `Diagnostics` | 由 `logLevel` / `reporter` 新建 | 与平台层共享同一个日志实例（内置入口自动创建；直接调 `createRuntime` 时可显式传入） |
| `autoResizeRect` | `boolean` | `true` | 窗口尺寸变化时自动重测画布 rect（同步绑定在 `resize` 事件之前生效；异步绑定稍后落地）。`false` 恢复旧行为：只有 `runtime.resize()` 会刷新 rect |
| `fetchLocalFiles` | `boolean \| { base?: string }` | `false` | 非网络 URL（无 scheme 的包内路径、`wxfile://`、`http://usr/`、`http://tmp_*`）改走 `wx.getFileSystemManager().readFile`，让 `loader.load('assets/a.glb')` 直接可用。只支持 GET；`base` 只作用于相对路径，以 `/` 开头的路径仍从项目根读。宿主没有文件系统管理器时保持旧路径并 `warnOnce` 一次。见 [ADR-0016](./adr/0016-local-file-fetch.md) |

### `MiniThreeRuntime`

| 成员 | 类型 | 说明 |
| --- | --- | --- |
| `canvas` | `HTMLCanvasElement` | 已就地补丁的上屏/节点画布 |
| `scope` | `MiniThreeScope` | 三方代码可见的作用域对象 |
| `document` | `DocumentLike` | `createElement` / `createElementNS` / `body` / `defaultView` |
| `capabilities` | `Capabilities` | 探测结果 |
| `diagnostics` | `Diagnostics` | 日志与报告 |
| `frames` | `FrameScheduler` | rAF / delta / fps |
| `bridge` | `PointerBridge` | 事件桥 |
| `windowInfo` | `WindowInfo` | 实时尺寸与 DPR（getter） |
| `rendererHints` | `RendererHints` | 可直接展开给 `new THREE.WebGLRenderer()` |
| `disposed` | `boolean` | 是否已释放 |
| `handleTouch(event, opts?)` | `(TouchLikeEvent, {propagate?, computeRect?}) => void` | 手动转发触摸（小程序必需） |
| `resize()` | `() => Promise<void>` | 重新测量并广播 `resize`：窗口尺寸变了由 `WindowInfoStore` 广播；只有画布 rect 变了（窗口没变）时由这里补发 |
| `installGlobals(opts?)` | `() => Disposer` | 显式全局注入并返回还原函数 |
| `createCanvas(w?, h?, type?)` | `() => HTMLCanvasElement` | 额外的离屏画布 |
| `on(event, listener)` | `() => Disposer` | 见下表 |
| `report()` | `() => string` | 能力报告文本 |
| `dispose()` | `() => void` | 释放全部副作用 |

`RuntimeEvents`：

| 事件 | 回调 |
| --- | --- |
| `resize` | `(info: WindowInfo) => void` |
| `visibilitychange` | `(visible: boolean) => void` |
| `contextlost` | `() => void` |
| `dispose` | `() => void` |
| `error` | `(error: Error) => void` |

`RendererHints`：`{ canvas, antialias: false, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: false, outputColorSpace: 'srgb' }`。

---

## 4.3 作用域

```ts
function createScope(overrides?: Partial<MiniThreeScope>): MiniThreeScope;
function getActiveScope(): MiniThreeScope;         // 未初始化时返回占位对象，见下
function setActiveScope(scope: MiniThreeScope | null): () => void;
function hasActiveScope(): boolean;
function installGlobals(scope, options?): () => void;
function getEarlyScopeReads(): readonly string[];  // 未初始化时被读过的全局名
function clearEarlyScopeReads(): void;
```

未初始化时的占位对象有两条不同策略：

- `window` / `self` / `globalThis` 指向自身，`typeof window === 'object'`，与 three 的特性检测假设一致；
- `document` / `navigator` / `screen` / `location` / `history` 读作 `undefined`，等价于「这个宿主没有 DOM」。`typeof` 对这些键永不抛错，包括构建插件无法守卫的 `typeof window.document` 形态；
- 其余键（`HTMLCanvasElement`、`TextDecoder`、`Blob` …）读取即抛错，因为那不是探测而是真实使用，静默 `undefined` 只会在几帧之后以无关的形式爆掉。

这些「读作 `undefined`」的早读会被记录，`createRuntime()` 启动后 `warnOnce` 汇总一次（提示 `three` 求值过早），随后清空。

`MiniThreeScope` 同时扮演 `window` / `self` / `globalThis`（三者指向自身），并包含：

- 领域对象：`document`、`navigator`、`screen`、`performance`、`getComputedStyle`、`matchMedia`；
- 尺寸：`innerWidth`、`innerHeight`、`outerWidth`、`outerHeight`、`devicePixelRatio`、`pageXOffset`、`pageYOffset`（均为 live getter）；
- 事件：`Event`、`EventTarget`、`CustomEvent`、`PointerEvent`、`MouseEvent`、`TouchEvent`、`MessageEvent`、`ProgressEvent`、`KeyboardEvent`、`DOMException`；
- DOM：`HTMLElement`、`HTMLCanvasElement`、`HTMLImageElement`、`OffscreenCanvas`、`Image`、`ImageData`、`DOMRect`、`WebGLRenderingContext`、`WebGL2RenderingContext`、`AudioContext`；
- 网络/编码：`Blob`、`URL`、`TextEncoder`、`TextDecoder`、`fetch`、`XMLHttpRequest`、`AbortController`、`AbortSignal`、`Request`、`Headers`、`Response`、`atob`、`btoa`；
- 帧：`requestAnimationFrame`、`cancelAnimationFrame`；
- 明确不可用：`createImageBitmap`、`FileReader`、`WebSocket` 为 `undefined`（让 three 走降级分支）。

`Request` / `Headers` / `Response` 是 three `FileLoader` 的硬依赖（`new Request(url, { headers: new Headers(...) })` → `fetch(req)`），见 [ADR-0014](./adr/0014-fetch-api-shims.md)。它们**不在 `GLOBAL_KEYS` 里**：`installGlobals()` 不会覆盖 H5 的原生构造器；未改写的库需要时传 `extraKeys: ['Request', 'Headers', 'Response']`。

`installGlobals(scope, { target?, skipExisting?, extraKeys? })` 把上述键定义为 `globalThis` 上的 getter；返回的 disposer 会精确还原原有 descriptor。

---

## 4.4 core 子路径

| API | 签名 / 说明 |
| --- | --- |
| `patchElement(instance, options)` | 就地补 DOM 属性，返回 `{ element, updateRect, disposers }`。`options.nativeEventTarget: true` 表示目标自带原生事件系统：跳过 `patchEventTarget`，且只补**缺失**的成员（`style` / `getBoundingClientRect` / `setPointerCapture` 等留给宿主），见 [ADR-0010](./adr/0010-native-event-target-boundary.md) |
| `createMockClass(name)` | 生成带 `Symbol.hasInstance` + `WeakSet` 的构造器 shim |
| `markAs(ctor, obj)` / `isMarked(ctor, obj)` | 注册 / 查询 instanceof 关系 |
| `*Shim` | `HTMLCanvasElementShim`、`HTMLImageElementShim`、`HTMLElementShim`、`OffscreenCanvasShim`、`ImageDataShim`、`WebGLRenderingContextShim`、`WebGL2RenderingContextShim`、`DOMRectShim` |
| `patchCanvas(raw, options)` | 返回 `{ canvas, contexts, updateRect, element, disposers }`。`nativeEventTarget` 透传给 `patchElement`；无论哪种模式都接管 `getContext`（上下文缓存 + WebGL 归一化） |
| `createOffscreenCanvas(wx, w?, h?, options?)` | 直接创建并补丁离屏画布 |
| `createImageFactory(wx, diagnostics?, options?)` | `{ Image, HTMLImageElement, ImageData, createImage, createImageData, createImageBitmap: undefined, dispose?() }`。`dispose()` 清空工厂里所有未触发的 watchdog / `src` 轮询定时器，`createRuntime()` 会把它登记到 `disposers`（可选成员，自定义 `ImageFactory` 不实现也合法）。`options.createImage?: () => WxImage` 只替换**原始取图**（默认 `wx.createImage()` → `OffscreenCanvas.createImage()`），事件桥接、`src` 分流与兜底照常就地补丁——用于宿主取图语义不同的场景（ADR-0004 / ADR-0012）。工厂按「原生 `addEventListener` → `onload`/`onerror` 赋值 → `wx.getImageInfo` → 2s watchdog」四级兜底把宿主事件桥接成合成事件：`img.onload = fn` 与 `addEventListener('load', fn)` 都能收到通知，`complete` 在成功/失败后都为 `true`，`decode()` 据此 resolve/reject。宿主两种消费时序都覆盖：**赋值即存**（模拟器）与**事件触发时读属性**（真机）——`onload`/`onerror` 访问器在非派发期间永远返回可调用的桥接函数，只有 `dispatchEvent` 行内派发期间返回登记的用户回调，见 [ADR-0011](./adr/0011-host-callback-slot-bridging.md)。`addEventListener` 与回调槽位**并行接线**（真机的 `addEventListener` 可能是空壳），watchdog 超时 `path` 报组合值（如 `addEventListener+onload`）。`src` 按描述符分流：accessor 宿主安装拦截（对象 URL 已直返 `data:`，见 [ADR-0013](./adr/0013-object-url-data-uri.md)，拦截只用于兜底触发点）；**数据属性宿主完全直通**、绝不 `defineProperty`，兜底由有界轮询（100ms × ≤120）触发，见 [ADR-0012](./adr/0012-host-data-property-boundary.md)。watchdog 对所有宿主无条件生效：`src` 后 2s 内没有真实事件时，`complete` 为真则派发 `load`，否则派发带 `reason` 的 `error` 并 `warnOnce('image-events-timeout', …, { path, src })`，不会无限 pending 也不会无告警 |
| `createDocument(options)` / `createScreen(w, h)` / `ShimDOMRect` | 伪 DOM 容器 |
| `PointerBridge` | `dispatch(event, opts?)`、`dispatchMouse(event)`、`setRect`、`refreshRect`、`setPointerCapture`、`releasePointerCapture`、`activePointerCount`、`dispose`。构造选项 `createEvent(type, init)` 存在时派发**真实 DOM 事件**而不是 `MiniEvent`；`nativeEventTarget: true` 时不再向 `document` / `window` 转派（浏览器自己冒泡），见 [ADR-0010](./adr/0010-native-event-target-boundary.md) |
| `createFrameScheduler(raf, caf, options)` | `request` / `cancel` / `loop(cb)` / `setFpsCap` / `fps` / `dispose` |
| `createWindowInfoStore(wx, options)` | `info` / `refresh()` / `onChange()` / `setPixelRatioCap()` / `dispose()` |
| `detectCapabilities(wx, platform, options)` / `versionAtLeast(a, b)` | 能力探测。`options.probeContext(type)` 返回 `true` / `false` / `undefined`，**`undefined` 表示「探测不到」而不是「不支持」**，此时 `webgl2` 按基础库版本推断并在 `webgl2Source` 里标记为 `'inferred'` |
| `createDiagnostics(level, reporter)` / `capabilityReport(caps)` | 日志与报告 |
| `currentScope()` | 返回当前作用域或 `null` |

### `PlatformBinding`（新增平台时实现）

```ts
interface PlatformBinding {
  readonly kind: 'wechat-game' | 'wechat-miniprogram' | 'browser' | 'unknown';
  readonly wx?: WxLike;
  readonly rawCanvas: WxCanvas;
  readonly capabilities: Capabilities;
  readonly imageFactory: ImageFactory;
  /** true = rawCanvas 自带原生事件系统（浏览器）。缺省 false（微信裸对象）。 */
  readonly nativeEventTarget?: boolean;
  /** nativeEventTarget 为真时构造真实 DOM 事件。 */
  createEvent?(type: string, init: NativeEventInit): unknown;
  getCanvasRect(): Rect | Promise<Rect>;
  createOffscreenCanvas(w: number, h: number, type: ContextType): WxCanvas;
  watchTouch(handler: (e: TouchLikeEvent) => void): Disposer;
  watchVisibility(handler: (visible: boolean) => void): Disposer;
  requestAnimationFrame(cb: (time: number) => void): number;
  cancelAnimationFrame(id: number): void;
  now(): number;
  dispose(): void;
}
```

`nativeEventTarget` 决定的是**归属**而不是能力：为真时 `addEventListener` / `dispatchEvent` / `style` / `getBoundingClientRect` 全部留给宿主，适配层只在缺失时补；为假时按 [ADR-0004](./adr/0004-in-place-patching.md) 用 `MiniEventTarget` 接管。自己实现新平台时，如果宿主是裸对象（小程序、小游戏、原生渲染层）就保持缺省；只有目标本身就是标准 DOM 元素时才置真。

---

## 4.5 polyfills 子路径

| API | 说明 |
| --- | --- |
| `MiniEvent` / `MiniCustomEvent` / `MiniPointerEvent` / `MiniMouseEvent` / `MiniMessageEvent` / `MiniProgressEvent` / `MiniDOMException` | 事件对象 |
| `MiniEventTarget` / `patchEventTarget(obj)` | 事件目标；`patchEventTarget` 不改变对象身份。监听器被调用时 `this`、`event.target`、`event.currentTarget` 都是**宿主元素**而不是内部载体——three 的 `ImageLoader` 用 `this` 取 `<img>` 当纹理源，拿错对象就等于没有像素。`dispatchEvent()` 只对 `MiniEvent` 实例写 `target` / `currentTarget`：真实 DOM `Event` 的这两个字段是只读访问器，写入会在严格模式下抛错（见 ADR-0010）。`addEventListener` 按 `(type, listener, capture)` 去重（与 DOM 一致） |
| `MiniBlob` | `bytes()`、`arrayBuffer()`、`text()`、`slice()`、`dataURL()`、`size`、`type` |
| `MiniURL` | `createObjectURL` / `revokeObjectURL` / `resolveObjectURL` / `clearObjectURLs`；构造器支持相对路径解析 |
| `MiniURLSearchParams` | `get` / `set` / `toString` |
| `bytesToBase64` / `base64ToBytes` / `resolveUrl` | 编码与 URL 工具 |
| `atob` / `btoa` / `MiniTextEncoder` / `MiniTextDecoder` | 编码 |
| `MiniHeaders` | `append` / `set` / `get` / `getAll` / `has` / `delete` / `forEach` / `keys` / `values` / `entries` / `[Symbol.iterator]` / `toRecord()`；构造参数可以是普通对象、另一个 `MiniHeaders`、宿主 `Headers` 或键值对序列 |
| `MiniRequest` | `url` / `method`（大写）/ `headers` / `body` / `signal` / `credentials` / `mode` / `cache` / `redirect` / `priority` …，`clone()` 与 `text()` / `json()` / `arrayBuffer()` / `blob()` |
| `MiniResponse` | `new MiniResponse(body?, { status, statusText, headers, url })`；`ok` / `status` / `statusText` / `url` / `headers` / `bodyUsed` / `clone()` 与 `arrayBuffer()` / `text()` / `json()` / `blob()`。`body` 恒为 `undefined`（无流式 body） |
| `createFetch(wx, options?)` / `MiniXMLHttpRequest` / `createXMLHttpRequestFactory(wx, options?)` / `MiniAbortController` / `MiniAbortSignal` | 网络。`createFetch` 接受 `string \| MiniRequest \| { url, method, headers, body, signal }`，见 [ADR-0014](./adr/0014-fetch-api-shims.md)。`options: CreateFetchOptions` 的 `localFiles?: boolean \| LocalFileOptions`（默认 `false`）让非网络 URL 走 `wx.getFileSystemManager().readFile`：`fetch` 与 XHR 都生效，只支持 GET，成功响应是 `200` + 按扩展名推断的 `content-type` + `content-length`，宿主 `fail` 映射为 rejected promise；`..` 路径以可操作错误拒绝。宿主 `readFile` 失败形态不统一时（`{ errno, errMsg }`、只有 `errMsg` 的开发者工具、部分 Android 的裸字符串、`Error`），错误原因统一归一，not-found 同时按 `errno 1300002` 与消息文案判定，`permission denied` 等无关错误不追加路径提示。XHR 的 `abort()` 之后不再补发 `load` / `error`；行内 `onload` / `onabort` / `onerror` 与 `addEventListener` 一样由 `dispatchEvent` 恰好投递一次（`onerror` 收到事件对象，`event.error` / `event.message` 保留错误信息）。`MiniAbortSignal` 提供静态 `any(signals)`（`AbortSignal.any` 的 Web 标准子集：任一输入已 abort 时立即继承 `reason`，后续 abort 时同步传播并移除其余监听，空数组永不 abort），用于 three 的 `LoadingManager.abort()` 合并 loader 与 manager 的 signal；`MiniAbortSignalLike` 因此新增可选只读 `reason`。见 [ADR-0016](./adr/0016-local-file-fetch.md) / [ADR-0017](./adr/0017-abortsignal-any.md) |

> 注意：`URL.createObjectURL` 直接返回 `data:` URI（同步、无注册表、`revokeObjectURL` 为 no-op），而不是浏览器 `blob:`——微信 image loader 原生可读 `data:`（真机 Android / 基础库 3.18.0 验证至 1.77 MB URI），见 [ADR-0013](./adr/0013-object-url-data-uri.md)。

---

## 4.6 构建插件

### Vite

```ts
import miniThree from 'mini-three-adapter/vite';
plugins: [miniThree(options)];
```

插件额外提供 `config()`，设置 `optimizeDeps.exclude: ['three', 'three-stdlib', 'three/examples/jsm']`，确保 AST 重写见到原始 ESM 模块图。

### Rollup

```ts
import { miniThree } from 'mini-three-adapter/rollup';
plugins: [miniThree(options)];
```

### `MiniThreePluginOptions`

| 选项 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `include` | `(id: string) => boolean` | 匹配 `three` / `three-stdlib` / `@react-three` / `@tresjs` / `.vite/deps/three*` | 需要重写的模块 |
| `exclude` | `(id: string) => boolean` | `() => false` | 排除 |
| `includeUserCode` | `boolean` | `false` | 是否也改写应用代码 |
| `rewrite` | `RewriteOptions` | — | 高级重写配置 |
| `webgpu` | `'warn' \| 'error' \| 'rewrite' \| 'ignore'` | `'warn'` | 遇到 `three/webgpu` 的策略 |
| `roots` | `string[]` | three jsm/libs、`three-stdlib`、`public`、`static` | 资源搜索目录 |
| `outputDir` | `string` | `'assets/three'` | 资源输出目录 |
| `brotli` | `boolean` | `true` | 同时拷贝 `.wasm.br` |
| `manifest` | `boolean` | `true` | 输出 `mini-three-assets.json` |
| `cwd` | `string` | `process.cwd()` | 解析 roots 的根目录 |
| `report` | `boolean` | `true` | 打印构建摘要 |
| `debug` | `boolean` | `false` | 逐模块日志 |

### `RewriteOptions`

| 选项 | 默认 | 说明 |
| --- | --- | --- |
| `globals` | `DEFAULT_GLOBAL_NAMES` | 替换默认清单（而非追加） |
| `extraGlobals` | `[]` | 追加清单 |
| `forceUndef` | `['createImageBitmap']` | 强制走 `__m3().x`（作用域中恒为 `undefined`） |
| `accessor` | `'__m3'` | 注入的 `getActiveScope` 别名 |
| `scopeModule` | `'mini-three-adapter/scope'` | 注入的 import 路径 |
| `strictParse` | `false` | 把可恢复的解析错误（`ast.errors`）当作解析失败：报告并原样返回该模块。默认仍会改写并把错误记入 `RewriteResult.recoveredErrors` |
| `parserPlugins` | `[]` | 追加 `@babel/parser` 插件（解析失败报 `missing parser plugin: x` 时按名添加） |

`DEFAULT_GLOBAL_NAMES` 包含 `Request` / `Headers` / `Response`（three `FileLoader` 的硬依赖，ADR-0014）。作用域分析在残缺 AST 上抛错（例如重复声明的 `let`）时，`rewriteGlobals` 返回 `{ code, error }` 而不是让异常逃出 `transform`。

### 高级导出（`mini-three-adapter/rollup`）

`rewriteGlobals(code, id, options)`、`DEFAULT_GLOBAL_NAMES`、`DEFAULT_FORCE_UNDEF`、`collectAssetReferences`、`collectAssets`、`copyAssets`、`miniThreePlugin`。

`plugin.api.report()` → `BuildReport`：`modulesScanned`、`modulesRewritten`、`rewrites`、`globalsSeen`、`assetReferences`、`missingAssets`、`webgpuWarnings`、`parseFailures`、`recoveredParseErrors`（可恢复解析错误；默认只告警，`rewrite.strictParse` 才进 `parseFailures`）。

---

## 4.7 类型速查

```ts
interface Capabilities {
  platform: 'wechat-game' | 'wechat-miniprogram' | 'browser' | 'unknown';
  webgl2: boolean;
  /** 'probe' 实测 / 'inferred' 版本推断 / 'override' 调用方覆盖 */
  webgl2Source?: 'probe' | 'inferred' | 'override';
  webgl1: boolean; offscreenCanvas: boolean;
  worker: boolean; wasm: boolean; brotliWasm: boolean; nativeImage: boolean;
  triggerGC: boolean; getWindowInfo: boolean; windowResizeEvent: boolean;
  baseLibraryVersion: string;
}

interface WindowInfo {
  width: number; height: number; pixelRatio: number; rawPixelRatio: number;
  safeArea?: Rect;
}

interface Rect { top: number; left: number; width: number; height: number; right: number; bottom: number; }

interface TouchLikeEvent {
  type: string; touches?: ArrayLike<TouchPoint>;
  changedTouches?: ArrayLike<TouchPoint>; timeStamp?: number;
  [key: string]: unknown;
}
```
