# 03 · 模块地图（AI 修改入口索引）

> **给 AI 用**：动手前先在这张表里定位目标文件；「改这里」列给出常见需求的最小改动面，「会影响」列给出必须同步检查的下游。
> 依赖层级：`types → scope / polyfills → core → platforms`；`build` 是独立分支。

## 3.1 根与协议层

| 文件 | 职责 | 关键导出 | 改这里 | 会影响 |
| --- | --- | --- | --- | --- |
| `src/types.ts` | 全部公开类型，纯 type-only | `Rect`、`WindowInfo`、`Capabilities`、`PatchedCanvas`、`TouchLikeEvent`、`FrameScheduler`、`RuntimeEvents` 等 | 新增平台能力字段、事件名称 | `core/*`、`platforms/*`、`dist/*.d.ts`、`docs/04` |
| `src/scope.ts` | 作用域协议：`MiniThreeScope`、活动作用域单例、显式全局注入、未初始化占位对象 | `createScope`、`getActiveScope`、`setActiveScope`、`hasActiveScope`、`installGlobals`、`getEarlyScopeReads`、`clearEarlyScopeReads` | 新增三方代码可能访问的浏览器全局；`UNDEFINED_BEFORE_RUNTIME` 里「探测型全局」的取舍 | **构建插件注入的 import**、[ADR-0001](./adr/0001-scoped-globals.md)、`docs/04`、`tests/scope.test.ts` |
| `src/index.ts` | 汇总导出 | 全部公开 API | 新增公共入口 | `package.json` `exports`、`docs/04` |
| `src/core/index.ts` | core 子路径导出 | core API | 同上 | `docs/04` |
| `src/polyfills/index.ts` | polyfills 子路径导出 | polyfill API | 同上 | `docs/04` |

## 3.2 polyfills（自包含，无平台知识）

| 文件 | 职责 | 关键导出 | 改这里 | 会影响 / 测试 |
| --- | --- | --- | --- | --- |
| `src/polyfills/event.ts` | W3C 事件系统，`patchEventTarget` 把方法绑到内部载体但把 `this` / `event.target` / `currentTarget` 转发给宿主元素；`dispatchEvent` 只对 `MiniEvent` 写 `target`（真实 DOM 事件只读，ADR-0010）；`addEventListener` 按 `(type, listener, capture)` 去重 | `MiniEvent`、`MiniPointerEvent`、`MiniMouseEvent`、`MiniEventTarget`、`patchEventTarget`、`MiniDOMException` | 事件字段缺失（如 controls 读 `movementX`）、`onxxx` 内联处理器、监听器拿不到事件目标 | `pointer.ts`、`dom.ts`；`tests/polyfills.test.ts`、`tests/event-dispatch.test.ts` |
| `src/polyfills/blob-url.ts` | Blob / URL / base64 / URL 相对解析；`createObjectURL` 直接返回 `data:` URI（[ADR-0013](./adr/0013-object-url-data-uri.md)） | `MiniBlob`、`MiniURL`、`bytesToBase64`、`resolveUrl` | `createObjectURL` 的返回格式（`data:` 直返）、URL 解析边界 | `image.ts`（不再消费对象 URL）、`tests/polyfills.test.ts` |
| `src/polyfills/text-encoding.ts` | `atob`/`btoa`/`TextEncoder`/`TextDecoder` | 同名 | 编码边界、BOM、utf-16 | `network.ts`、`blob-url.ts`；`tests/polyfills.test.ts` |
| `src/polyfills/network.ts` | `fetch`、`XMLHttpRequest`、`AbortController`，以及 Fetch API 三件套 `MiniHeaders` / `MiniRequest` / `MiniResponse`；`createFetch` 接受 `string \| MiniRequest \| { url, method, headers, body, signal }`（[ADR-0014](./adr/0014-fetch-api-shims.md)）；`localFiles` 开启后非网络 URL 走 `wx.getFileSystemManager().readFile`（URL 分类、路径归一、GET-only、abort、宿主 `fail` 形态归一，[ADR-0016](./adr/0016-local-file-fetch.md)）；XHR 行内 `onload` / `onabort` / `onerror` 统一由 `dispatchEvent` 单次投递；`MiniAbortSignal.any()` 合并 loader / manager 信号（[ADR-0017](./adr/0017-abortsignal-any.md)） | `createFetch`、`createXMLHttpRequestFactory`、`MiniAbortController`、`MiniHeaders`、`MiniRequest`、`MiniResponse`、`CreateFetchOptions`、`LocalFileOptions` | `wx.request` 返回结构差异、进度事件、loader 的 `new Request(...)` 形态、包内 / 本地文件读取 | `runtime.ts` 的 scope 组装（`fetchLocalFiles`）、`scope.ts`（三个名字不进 `GLOBAL_KEYS`）、`scope-rewrite.ts`（改写名单）、`platforms/wx-types.ts`（文件系统类型）；`tests/polyfills.test.ts` |

> 约束：polyfills 不得 import `core/*`，不得读取 `globalThis.wx`。

## 3.3 core（平台无关运行时）

| 文件 | 职责 | 关键导出 | 改这里 | 会影响 / 测试 |
| --- | --- | --- | --- | --- |
| `src/core/platform.ts` | **平台契约**（结构化接口，替代抽象基类）；`nativeEventTarget` / `createEvent` 声明宿主是否自带原生事件系统 | `PlatformBinding`、`PlatformFactory` | 平台要新增能力时**先改这里** | 所有 `platforms/*`、`runtime.ts` |
| `src/core/runtime.ts` | **总装配**：画布补丁、scope 组装、订阅、生命周期；窗口变化时自动重测画布 rect（`autoResizeRect`）、`visibilitychange` 同步 `document.hidden` 并派发 DOM 事件、`createRuntime` 级 `capabilities` / `diagnostics` 覆盖、`fetchLocalFiles` 透传给 `scope.fetch` / `scope.XMLHttpRequest` | `createRuntime`、`MiniThreeRuntime`、`RuntimeOptions`、`RendererHints` | 新增 runtime API、新增/移除全局项、调整启动顺序 | 几乎所有模块；`tests/runtime.test.ts`、`tests/native-events.test.ts` |
| `src/core/element.ts` | 就地 DOM 属性补丁 + `Symbol.hasInstance` 注册表。原生事件目标上**只补缺失成员**，不覆盖宿主的 `style` / `getBoundingClientRect` / 事件方法 | `patchElement`、`createMockClass`、`*Shim`、`normalizeRect` | three 报「DOM 属性缺失」、`instanceof` 失败、H5 上原生成员被覆盖 | `canvas.ts`、`image.ts`、`dom.ts`；`tests/native-events.test.ts` |
| `src/core/canvas.ts` | canvas 补丁：getContext 缓存、WebGL 归一化、离屏画布 | `patchCanvas`、`createOffscreenCanvas` | 上下文丢失、扩展返回值异常、`canvas.canvas` 指向 | `dom.ts`、`runtime.ts`；`tests/runtime.test.ts` |
| `src/core/image.ts` | Image / ImageData 工厂，对象 URL 直返 `data:`（ADR-0013），**原生事件 → 合成事件桥接（四级兜底）**；`onload`/`onerror` 访问器不遮蔽原生槽位（非派发期间 getter 恒回桥接，ADR-0011）；`addEventListener` 与槽位并行接线、`src` 按描述符分流（数据属性直通 + 有界轮询兜底，ADR-0012）；工厂级定时器登记 + 可选 `dispose()` 清空 watchdog / 轮询 | `createImageFactory`、`ImageFactoryOptions`、`ShimImageData` | 图片加载、crossOrigin、`complete` / `decode`、事件不触发、WebP 解码失败、`createImage` 取图入口注入 | `platforms/*`、`dom.ts`；`tests/image-events.test.ts` |
| `src/core/dom.ts` | `document` / `body` / `screen` / `DOMRect` / `OffscreenCanvas` 构造器；`createElement('canvas')` 遵循 `defaultContextType` | `createDocument`、`createScreen`、`ShimDOMRect`、`createOffscreenCanvasCtor` | `document.createElement` 新标签、`visibilityState` | `runtime.ts` |
| `src/core/pointer.ts` | **touch → pointer/mouse 状态机**；`createEvent` 存在时派发真实 DOM 事件，`nativeEventTarget` 为真时不向 scoped `document` / `window` 转派；`click` 只由 `tap` 产生 | `PointerBridge` | 多指、capture、`tap` 无 touches、坐标换算、H5 事件对象形态 | `runtime.ts`、`examples/*`；`tests/runtime.test.ts`、`tests/native-events.test.ts` |
| `src/core/frames.ts` | rAF 包装、delta、fpsCap、FPS 测量 | `createFrameScheduler` | 帧率限制、慢帧告警 | `runtime.ts` |
| `src/core/window-info.ts` | 窗口信息 + DPR 封顶 + resize 广播 | `createWindowInfoStore`、`readWindowInfo` | 新 API 替代 `getWindowInfo`、安全区 | `runtime.ts`；`tests/runtime.test.ts` |
| `src/core/capabilities.ts` | 能力探测（离屏优先，主画布回退；**不消费上屏画布**）；WebGL2 实测为真时不再探测 WebGL1 | `detectCapabilities`、`versionAtLeast`、`webgl2Source` | 新增探测项、「探测不到」的语义 | 所有 `platforms/*`、`runtime.report()`；`tests/capabilities.test.ts` |
| `src/core/diagnostics.ts` | 分级日志、`warnOnce`、能力报告 | `createDiagnostics`、`capabilityReport` | 日志格式、报告字段 | 全局；`tests/runtime.test.ts` |

> 约束：`core/*` 不得 import `platforms/*`，不得 import `three`，不得直接写 `globalThis`。

## 3.4 platforms（平台差异收敛点）

| 文件 | 职责 | 关键导出 | 改这里 | 会影响 |
| --- | --- | --- | --- | --- |
| `src/platforms/wx-types.ts` | 手写最小 `wx` 结构化类型（不依赖官方 typings），含文件系统管理器 `WxFileSystemManager` / `WxReadFileOptions` / `WxFileSystemError` | `WxLike`、`WxCanvas`、`WxTouchEvent`、`resolveWx` | 用到新的 `wx.*` API 时补类型 | 所有平台；`docs/04` |
| `src/platforms/wechat-common.ts` | rAF / now / touch / visibility / 离屏画布 / 能力探测共用实现 | `watchWxTouch`、`createRafPair`、`probeContext`（返回 `boolean \| undefined`；无 `createOffscreenCanvas` 时不兜底，兜底时按 `reservedCanvases` 身份拒绝探测任何候选上屏画布）、`createOffscreenCanvasRaw`（兜底到 `createCanvas()` 时同样按 `reservedCanvases` 拒绝上屏画布，ADR-0015） | 微信 API 变更、探测回退策略（ADR-0007、ADR-0008、ADR-0015） | `wechat-game.ts`、`wechat-miniprogram.ts` |
| `src/platforms/wechat-game.ts` | 小游戏绑定 + 入口（入口与 runtime 共享同一个 `Diagnostics`） | `createWeChatGameRuntime`、`createWeChatGameBinding`、`getScreenCanvas` | **上屏画布获取顺序**、锁帧 | `examples/wechat-minigame` |
| `src/platforms/wechat-miniprogram.ts` | 小程序绑定（`createSelectorQuery`） | `createWeChatMiniProgramRuntime` | 选择器查询、组件作用域 `selectorCtx` | `examples/wechat-miniprogram` |
| `src/platforms/browser.ts` | 浏览器 / Node 测试平台；`nativeEventTarget: true` + 真实 `Event` 构造器（ADR-0010）；`dispose()` 移除挂在宿主 `window` 上的 `resize` 监听；`wx.request` 透传 body 并返回可 `abort()` 的句柄 | `createBrowserRuntime`、`createBrowserBinding` | H5 双端能力、原生事件目标 | `examples/h5`；`tests/native-events.test.ts` |

## 3.5 build（Node 侧，不进小游戏 bundle）

| 文件 | 职责 | 关键导出 | 改这里 | 会影响 / 测试 |
| --- | --- | --- | --- | --- |
| `src/build/scope-rewrite.ts` | **AST 全局重写**，`@babel/parser` + `path.scope.hasBinding`；可恢复解析错误记入 `recoveredErrors`，`strictParse` 时跳过；作用域分析抛错（如重复 `let`）时报告并原样返回，绝不让异常逃出 `transform` | `rewriteGlobals`、`DEFAULT_GLOBAL_NAMES`（含 `Request` / `Headers` / `Response`）、`DEFAULT_FORCE_UNDEF` | 需要改写的全局清单、访问器名、注入的 import、解析插件 | 所有三方模块；`tests/scope-rewrite.test.ts`、[ADR-0003](./adr/0003-ast-rewrite.md)、[ADR-0014](./adr/0014-fetch-api-shims.md) |
| `src/build/assets.ts` | worker/wasm 引用扫描、解析、拷贝、manifest | `collectAssetReferences`、`collectAssets`、`copyAssets`、`AssetManifest` | 新 decoder 类型、输出目录、`game.json` 建议 | `plugin-core.ts`；`tests/plugin.test.ts` |
| `src/build/plugin-core.ts` | Rollup/Vite 兼容插件核心 | `miniThreePlugin`、`BuildReport`（含 `recoveredParseErrors`） | include 规则、WebGPU 策略、构建报告 | `vite.ts`、`rollup.ts`；`tests/plugin.test.ts` |
| `src/build/vite.ts` | Vite 入口 + `optimizeDeps.exclude` 配置 | `miniThree`（default） | Vite 版本兼容 | `examples/*/vite.config.ts` |
| `src/build/rollup.ts` | Rollup 入口 + 高级 API 再导出 | `miniThree`、`rewriteGlobals` 等 | Rollup 集成 | `docs/05` |

> 约束：`build/*` 不得 import `core/*` / `platforms/*`；`node:fs` 只允许出现在这里。

## 3.6 配置与示例

| 文件 | 作用 |
| --- | --- |
| `package.json` | `exports` 子路径、`sideEffects`、peer（`three`/`vite`/`rollup` 均 optional） |
| `tsconfig.json` | strict + `noUncheckedIndexedAccess` + `verbatimModuleSyntax`；`include` 覆盖 `src/tests/config` |
| `tsup.config.ts` | 两套构建：runtime（es2019 / neutral / dts / splitting）与 build tooling（node18 / 无 splitting） |
| `vitest.config.ts` | 单 fork 执行（规避 Windows 临时目录权限），`cache: false` |
| `tests/helpers/mock-wx.ts` | 可注入的 wx 模拟器；`__setSize` 触发 resize，`__touch` 触发触摸 |
| `examples/wechat-minigame/` | 小游戏完整工程（vite + game.json + project.config.json + postbuild） |
| `examples/wechat-miniprogram/` | 小程序页面（WXML 事件转发） |
| `examples/h5/` | H5 双端 |

## 3.7 常见任务 → 文件清单（AI 速查）

| 需求 | 最小改动面 |
| --- | --- |
| three 报 `xxx is not defined` | `src/build/scope-rewrite.ts` 的 `DEFAULT_GLOBAL_NAMES` → `src/scope.ts` 的 `MiniThreeScope` → `src/core/runtime.ts` 组装 |
| `loader.load('assets/a.glb')` 读不到包内文件 | `src/polyfills/network.ts` 的 `localFiles`（URL 分类 / 路径归一）→ `src/core/runtime.ts` 的 `RuntimeOptions.fetchLocalFiles` → `src/platforms/wx-types.ts` 的文件系统类型；`tests/polyfills.test.ts`、`tests/runtime.test.ts` |
| 新 three 版本用了新的 DOM 属性 | `src/core/element.ts` `patchElement`（+ canvas 的 `extra`）→ 补 `tests/runtime.test.ts` |
| 触摸在小程序里不生效 | `src/core/pointer.ts`（`tap`/无 touches）→ `examples/wechat-miniprogram/pages/index/index.ts` 转发 |
| 新增一个平台（如抖音小游戏） | 新建 `src/platforms/xxx.ts` 实现 `PlatformBinding` → `src/index.ts` 导出 → `package.json` exports → `docs/08` |
| 新增 decoder 资源 | `src/build/assets.ts` 的 `DECODER_KEYWORDS` / `defaultRoots` → `examples/*/vite.config.ts` 的 `roots` |
| WebGPU 相关代码报错 | `src/build/plugin-core.ts` `webgpu` 策略 → `docs/06` |
| resize 后画面变形 | `src/core/window-info.ts`、`src/core/runtime.ts` 的 `resize()`、`docs/06` |
| 包体过大 | `docs/06`（分包 / Brotli / manualChunks）+ `src/build/assets.ts` |
| 发布新版本 | `docs/09-testing-and-release.md` + `CHANGELOG.md` + `package.json` |

## 3.8 修改后必做

1. `npm run check`（typecheck + 164 例单测 + tsup 构建）。
2. 更新本表（若职责变化）、`docs/04-api-reference.md`（若导出变化）、`CHANGELOG.md`。
3. 若触及架构不变量，新增或修订 `docs/adr/*.md`。
4. 若新增了平台能力，更新 `docs/11-compat-matrix.md`。
