# Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 与语义化版本。

## [0.1.15] - 2026-12-11

0.1.14 的补丁：为 `MiniAbortSignal` 补上 Web 标准子集 `any()`，让 three 的 `LoadingManager.abort()` 能中断 `FileLoader`。**无破坏性变更**：`MiniAbortSignalLike` 只新增可选只读 `reason`，`MiniAbortSignal` 新增静态 `any()`。

### Added

- **`MiniAbortSignal.any()`（`AbortSignal.any` 的 Web 标准子集）**。three r0.187 的 `FileLoader` 只在 `typeof AbortSignal.any === 'function'` 时，才把 loader 自身的 `AbortController.signal` 与 `LoadingManager.abortController.signal` 合并；作用域里的 `AbortSignal` 指向 `MiniAbortSignal` 但没有静态 `any()`，条件为假，`LoadingManager.abort()` 只中止 manager 自己的 controller，在途 fetch 仍会完成并触发 `onLoad`。现在：任一输入 signal 已 abort → 返回的 signal 立即带同一 `reason`；任一输入后续 abort → 返回的 signal 同步 abort 并移除其余监听；空数组 → 返回永不 abort 的 signal。`MiniAbortSignalLike` 补可选只读 `reason`，`FileLoader.abort()` 等既有路径不变。

### Tests

- 用例从 161 增至 164：`tests/polyfills.test.ts` 覆盖 `MiniAbortSignal.any([])` 永不 abort、任一输入已 abort 时立即继承 `reason`、任一输入后续 abort 时同步传播并清理全部监听（含 `LoadingManager` / `FileLoader` 的 signal 合并形态）。

### Docs

- `docs/03`、`docs/04`、`docs/06`、`docs/11` 同步 `AbortSignal.any()` 与 `LoadingManager.abort()` 行为；新增 [ADR-0017](./docs/adr/0017-abortsignal-any.md)，并把 ADR-0014 的「不实现 `AbortSignal.any`」标记为已取代。

## [0.1.14] - 2026-12-11

0.1.13 的补丁版本：包内文件错误提示与 XHR 重复回调。**无公开 API 签名变化**；`MiniXMLHttpRequest` 行内 `onerror` 从收到裸 `Error` 改为收到事件对象（保留 `error` / `message`），与 `onload` / `onabort` 的行内语义一致。

### Fixed

- **包内文件缺失时错误提示不完整**。`localReadError()` 此前只在 `errno === 1300002` 时追加「包内路径从项目根写起、`./` / `../` 不合法」；开发者工具只返回 `{ errMsg }`、部分 Android 直接返回字符串，`errno` 缺失导致提示丢失，甚至把原因显示成 `unknown error`。现在归一 `errno` / `errMsg` / `Error.message` / 裸字符串四种宿主形态，并在 `errno 1300002` 或消息命中 not-found 文案时追加提示；`permission denied` 等无关错误不会误加提示。
- **`MiniXMLHttpRequest` 行内 `onload` / `onabort` / `onerror` 触发两次**。`MiniEventTarget.dispatchEvent()` 末尾已经调用行内 `on<type>`，XHR 又手动调用了一次；现在删除手动调用，所有终态事件统一由 `dispatchEvent` 投递一次。`abort()` 之后迟到的 `load` / `error` 仍被 `settled` 拦截；行内 `onerror` 的事件对象保留 `error` 与 `message`，读取 `event.message` 的既有代码不受影响。

### Tests

- 用例从 156 增至 161：`tests/polyfills.test.ts` 覆盖宿主省略 `errno`、宿主传裸字符串、非 not-found 错误不误加提示，以及 XHR 行内 / `addEventListener` 的 `load`、`error`、`abort` 恰好一次（`progress` 一次、abort 后无迟到 `load`）。原 abort 用例由「大于 0」收紧为「恰好 1 次」。

### Docs

- `docs/03`、`docs/04`、`docs/06`、`docs/11` 同步宿主 `readFile` 失败形态差异、XHR 行内回调单发与 `onerror` 事件形状。

## [0.1.13] - 2026-12-10

批次 B：包内 / 本地文件 fetch。**无破坏性变更**：新增能力默认关闭（`fetchLocalFiles: false`），公开接口只新增可选参数与可选类型。

### Added

- **包内本地文件可被 `fetch` / `XMLHttpRequest` 读取（opt-in）**。`RuntimeOptions.fetchLocalFiles`（`boolean | { base?: string }`，默认 `false`）与 `CreateFetchOptions.localFiles` 让非网络 URL 改走 `wx.getFileSystemManager().readFile`，`loader.load('assets/a.glb')` 直接可用（此前必须业务侧 `readFile` + `loader.parse()`）。认作本地的只有「无 scheme 的包内路径、`wxfile://`、开发者工具形态的 `http://usr/` 与 `http://tmp_*`」；其它 `http(s)://`、协议相对 `//host/path`、`data:`、`blob:` 仍走 `wx.request` / 原生 `fetch`，行为不变。新增 [ADR-0016](./docs/adr/0016-local-file-fetch.md)。
- `src/platforms/wx-types.ts` 新增 `WxFileSystemManager` / `WxReadFileOptions` / `WxFileSystemError`（`WxLike.getFileSystemManager?()`），`src/index.ts` 同步导出；`src/polyfills/index.ts` 导出 `CreateFetchOptions` / `LocalFileOptions`。
- 路径归一：丢弃 `?query` / `#fragment`、解码百分号转义、折叠 `.` 与空段；`localFiles.base` 只作用于相对路径，以 `/` 开头的路径仍从项目根读；含 `..` 的路径以可操作错误拒绝（宿主规则：包内路径从项目根写起）。
- 只支持 GET（`readFile` 没有上传语义，非 GET 以 `TypeError` 拒绝）；成功响应是 `200 OK` + 按扩展名推断的 `content-type` + `content-length`；宿主 `fail` 映射为 rejected promise，`errno 1300002` 附带「包内路径从项目根写起、`./` 与 `../` 不合法」的提示；宿主没有文件系统管理器时不拦截并 `warnOnce` 一次。

### Fixed

- `MiniXMLHttpRequest` 的终态只发生一次：`abort()` 之后迟到的 `load` / `error` 不再补发（网络路径同样受益）。
- `createFetch` 的原生 `fetch` 兜底路径现在也会先检查已 abort 的 `signal`。

### Tests

- 用例从 138 增至 156：`tests/polyfills.test.ts` 新增 `local file fetch`（opt-in 读取与响应头、默认仍走 `wx.request`、本地 / 网络 URL 分类表、路径归一、`base`、`..` 拒绝、缺失文件文案、非 GET、abort 之前 / 之中、`MiniRequest` 输入、无文件系统管理器回落、XHR 文本 / 二进制 / 失败 / 非 GET / abort）；`tests/runtime.test.ts` 新增 `package file fetch`（`fetchLocalFiles` 生效、默认不变、缺管理器时 `warnOnce` 一次）；`tests/helpers/mock-wx.ts` 增加模拟文件系统管理器（`__files` / `__reads`）与请求记录（`__requests`）。新增用例在旧实现上 14 条失败。

### Docs

- 新增 [ADR-0016](./docs/adr/0016-local-file-fetch.md)，`docs/adr/README.md`、`llms.txt` 同步索引。
- `docs/01` §1.5、`docs/03`（`network.ts` / `runtime.ts` / `wx-types.ts` 职责与速查表）、`docs/04`（`RuntimeOptions.fetchLocalFiles`、`createFetch` / `createXMLHttpRequestFactory` 签名）、`docs/06`（本地文件坑位）、`docs/11`（`fetch` 行、`loader_*` 行、已知限制 11）同步。
- 文档里的用例数统一到 156。

## [0.1.12] - 2026-12-10

缺陷修复批次 A。**无破坏性变更**：公开接口只新增可选字段 / 可选成员 / 新作用域键；行为修复默认开启并提供关闭开关；会改变特性检测结果的东西一个都没加。

### Fixed

- **three 的 `FileLoader` 在小游戏里必然抛 `ReferenceError: Request is not defined`（P0，所有 loader 不可用）**。r152+ 的 `FileLoader` 先 `new Request(url, { headers: new Headers(...) })` 再 `fetch(req)`，而这三个名字既不在改写名单也不在作用域里。新增 `MiniHeaders` / `MiniRequest` / `MiniResponse`（`MiniHeaders` / `MiniResponse` 由 `createFetch` 内部的接口与工厂升级为可构造的类，形状不变）；`createFetch` 接受 Request 形态的输入、方法名统一大写、已 abort 的 `signal` 直接以 `AbortError` 拒绝；三个名字加入 `DEFAULT_GLOBAL_NAMES`，作用域里赋值为 shim，**不进 `GLOBAL_KEYS`**（`installGlobals()` 不会覆盖 H5 的原生构造器，需要时用 `extraKeys: ['Request', 'Headers', 'Response']`）。`browser` 绑定的 `wx.request` 顺带透传 body 并返回可 `abort()` 的句柄。新增 [ADR-0014](./docs/adr/0014-fetch-api-shims.md)。
- **窗口尺寸变化后画布 rect 与指针 rect 不刷新；`resize()` 不一定发 `resize`（P0，横竖屏切换后控件错位）**。`windowInfo.onChange` 现在会重测画布 rect 并刷新 `PointerBridge` 的缓存（`RuntimeOptions.autoResizeRect`，默认 `true`，`false` 恢复旧行为）；`resize()` 在「只有画布 rect 变了、窗口没变」时补发 `resize`。
- **离屏画布兜底可能把上屏画布当离屏画布交出去（P0，黑屏）**。宿主预置 `GameGlobal.screencanvas`（首次 `createCanvas()` 未被消耗）且基础库没有 `createOffscreenCanvas` 时，`createOffscreenCanvasRaw` 的兜底拿回的就是上屏画布。函数新增可选 `reservedCanvases`，命中任一候选即抛可操作错误。新增 [ADR-0015](./docs/adr/0015-offscreen-canvas-identity-guard.md)。
- `defaultContextType` 此前被 `createElement('canvas')` 里硬编码的 `'webgl2'` 忽略；`RuntimeOptions.capabilities` 此前在 `createRuntime` 里被忽略（只有平台入口的同名选项生效，`webgl2` 被覆盖时 `webgl2Source` 记为 `'override'`）。
- 平台层与 runtime 各自创建 `Diagnostics`，`logLevel` / `reporter` 对能力探测与图片桥告警无效。内置入口现在共享同一个实例，`RuntimeOptions` 新增可选 `diagnostics`。
- `scope.AudioContext` 此前是 `wx.createWebAudioContext` 工厂本身，`new AudioContext()`（three `AudioListener`）抛「is not a constructor」；现在包装为构造器，浏览器平台优先用宿主原生 `AudioContext` / `webkitAudioContext`。
- 双击多发一次 `click`：`tap` 之后 350ms 内的 `touchend` 不再补发（同时转发 `bindtouchend` 与 `bindtap` 的页面不再叠加）。
- `MiniEventTarget.addEventListener` 按 `(type, listener, capture)` 去重，与 DOM 一致（控件 `connect()` 调两次不再双发）。
- `rewriteGlobals` 开启 `errorRecovery` 却不检查 `ast.errors`，而作用域分析在残缺 AST 上抛错（重复声明的 `let`）时异常会逃出 `transform` 中断构建。现在：可恢复错误记入 `RewriteResult.recoveredErrors` → `BuildReport.recoveredParseErrors` 并告警一次；`rewrite.strictParse` 改为跳过；作用域分析抛错时记录 `parseFailures` 并原样返回；解析器不认识的新语法在报错里点名 `missing parser plugin`，可用 `rewrite.parserPlugins` 追加。
- 图片 watchdog / `src` 轮询定时器未纳入生命周期：`ImageFactory` 新增可选 `dispose()`，`runtime.dispose()` 清空所有未触发的定时器（不变量 7）。
- `browser` 绑定挂在宿主 `window` 上的 `resize` 监听此前从不移除（每次创建 runtime 泄漏一个），原生画布上的 `webglcontextlost` 监听同样如此；`dispose()` 现在移除。
- XHR 文本响应此前按 `charCodeAt & 255` 转字节再 UTF-8 解码，非 ASCII 字符被破坏；现在直接使用宿主字符串。`fetch` / `Response` 的字符串 body 改为按 UTF-8 编码。
- 前后台切换现在同步 `document.hidden` 并在 `document` 上派发 `visibilitychange`（three `Timer.connect(document)` 此前永不触发）。
- `detectCapabilities` 在 WebGL2 实测为真时不再探测 WebGL1：启动少建一个离屏画布 + 上下文，离屏不支持时也不会多调一次 `createCanvas()`。
- `runtime.createCanvas()` 现在遵循 `normalizeWebGL`（与主画布一致）。

### Tests

- 用例从 107 增至 138：`tests/polyfills.test.ts`（Request/Headers/Response、接受 Request 的 fetch、已 abort 拒绝、UTF-8、XHR 文本、监听器去重）、`tests/runtime.test.ts`（rect 自动重测与 `autoResizeRect`、`resize()` 补发、`createRuntime` 级 `capabilities`、共享 reporter、可构造的 `AudioContext`、`visibilitychange`、`defaultContextType`、作用域里的 Fetch API 三件套、click 去重、图片工厂随 runtime 释放）、`tests/capabilities.test.ts`（WebGL1 探测跳过、离屏兜底身份守卫）、`tests/scope-rewrite.test.ts`（Fetch API 改写、可恢复解析错误、作用域分析失败、缺失插件点名）、`tests/plugin.test.ts`（`recoveredParseErrors` / `strictParse` / 不中断构建）、`tests/native-events.test.ts`（宿主 `resize` 监听随 dispose 移除）、`tests/image-events.test.ts`（`dispose()` 清空定时器）。
- `tests/helpers/mock-wx.ts` 的 `onShow` / `onHide` 现在保存监听器（`__visibility`），供可见性用例驱动。

### Docs

- 新增 [ADR-0014](./docs/adr/0014-fetch-api-shims.md)、[ADR-0015](./docs/adr/0015-offscreen-canvas-identity-guard.md)，`docs/adr/README.md` 同步索引。
- `docs/03`（模块职责）、`docs/04`（`RuntimeOptions` / polyfills / `createImageFactory` / `RewriteOptions` / `BuildReport`）、`docs/05`（改写边界与报错反查）、`docs/06`（新增 6 条报错对照、§6.3.1 过期条目、§6.4 rect 行为）、`docs/11`（Fetch API 三件套、loader 现状、已知限制）同步。
- `docs/01` §1.5「three 的 FileLoader 与 addons 可直接工作」现在成立（网络 URL）；**包内本地文件仍需业务侧 `wx.getFileSystemManager().readFile` + `loader.parse()`**，`docs/11` 已写明。
- 文档里的用例数统一到 138（`README.md`、`AGENTS.md`、`docs/03`、`docs/09`、`docs/10`、`docs/11`）。

## [0.1.11] - 2026-11-22

### Added

- **`createImage` 取图入口注入（P3，纯加法）**。`WeChatGameOptions` / `WeChatMiniProgramOptions` 新增可选 `createImage?: () => WxImage`，`createImageFactory` 新增可选第三参 `options`。它只替换**原始取图**（默认仍是 `wx.createImage()` → `OffscreenCanvas.createImage()`），事件桥接、`src` 分流、兜底与轮询照常就地补丁；返回对象必须是宿主自己的 image（禁止包装/克隆，ADR-0004 / ADR-0012），抛错不被吞。不传时默认路径逐字节不变，对本仓库与业务侧代码零影响。
- `createImageFactory` 报错文案修正：此前的「inject an `imageFactory` in options」指向一个不存在的选项；现在指向 `createImage` 选项或自定义 `PlatformBinding`。

### Tests

- `tests/image-events.test.ts` 26 → 28 例：工厂级注入生效且不再触达 `wx.createImage`；`createWeChatGameBinding` 透传 `createImage`。
- 用例从 105 增至 107。

### Docs

- `docs/04`（`WeChatGameOptions` / `WeChatMiniProgramOptions` / `createImageFactory` 签名）、`docs/03`、`docs/08`（自定义平台的取图逃生舱）同步。

## [0.1.10] - 2026-11-22

0.1.9 把「`src` 为数据属性」的真机宿主改为完全直通后，对象 URL 成为该类宿主唯一读不了的东西（旧实现靠「写入 `img.src` 时改写」）。重新评估后放弃「落盘文件桥」，改为**对象 URL 直接返回 `data:` URI**：同步、无注册表、无生命周期，正好回到项目最初的设计表述（docs/01）。

### Changed

- **`URL.createObjectURL` 直接返回 `data:` URI（不再产生 `mini-three-blob:` 句柄）**。真机探针（Android / 基础库 3.18.0）确认原生 image loader 可直接解码 `data:`：1×1 PNG、1080×1912 JPEG、197 KB 与 **1.77 MB** 的 768×768 PNG 均出图（≤ 174 ms）。`revokeObjectURL` 变为 no-op（API 兼容保留），`MiniURL.resolveObjectURL` 恒返回 `null`，注册表与 `objectUrls` 映射删除——同时消除「未被 revoke 的对象 URL 让 `MiniBlob` 常驻」的既有泄漏。新增 [ADR-0013](./docs/adr/0013-object-url-data-uri.md)。
- `image.ts` 不再消费对象 URL：删除 `resolveSrc` 与对 `MiniURL` 的依赖；0.1.9 的 `image-src-object-url` 告警随之移除——该状态已不可能出现。
- watchdog 告警 payload 的 `src` 对超长 `data:` URI 做截断描述（`data:image/png;base64,…(1772874 chars)`），避免兆字节级日志。

### Tests

- `tests/polyfills.test.ts`：`createObjectURL` 返回可加载的 `data:`、`resolveObjectURL` 恒 `null`、revoke no-op。
- `tests/image-events.test.ts`：删除 `mini-three-blob:` 告警用例，新增「对象 URL 是 `data:`，数据属性宿主直通加载」；用例数保持 105。

### Docs

- `docs/01` / `docs/03` / `docs/04` / `docs/06` / `docs/11` 同步对象 URL 语义；ADR-0012 的对应待办标注为已由本版解决。

## [0.1.9] - 2026-11-21

0.1.8 只修了第一层（`onload` 访问器遮蔽，ADR-0011）。真机探针（消消乐小游戏 2026-11-21 报告更新）确认还有独立的第二层：真机 `wx.createImage()` 的 `src` 读取为**可写数据属性**，写入经宿主 interceptor 触发原生加载，而适配层的 `src` 访问器（连同 0.1.5 的「还原描述符写一次」舞蹈）会把拦截器换成死的普通属性——图片**根本没有开始加载**（`width/height` 恒 0、`complete` 恒 false）；同时真机的 `addEventListener` 是**空壳**（注册后从不派发图片事件），旧代码 else-if 互斥导致 `onload` 槽位从未接线。两条通道一条被替换、一条没接上。

### Fixed

- **`src` 为原生数据属性时不再安装访问器（P0，真机所有 `TextureLoader` 纹理不出图）**。按捕获的描述符分流：accessor（模拟器 / H5）宿主照旧安装，`mini-three-blob:` → `data:` 改写与兜底触发点不变；**数据属性宿主完全直通**——普通写入直达宿主 interceptor、原生加载钩子完好。0.1.5 的「还原描述符→写一次→装回」舞蹈删除：interceptor 宿主上它写的是死属性，一直只被普通对象的单测掩护。新增 [ADR-0012](./docs/adr/0012-host-data-property-boundary.md)。
- **事件绑定由 else-if 改为并行**。真机 `addEventListener` 可能是空壳；现在无论 Tier-1 是否挂上，`onload`/`onerror` 槽位一律接线，`finish` 幂等保证双通道只收敛一次。watchdog 超时的 `path` 改报组合值（`addEventListener+onload`），超时能指认全部已挂通道。
- **数据属性宿主的兜底由有界轮询驱动**。100ms × 120 次封顶（12s）侦测首次 `src` 写入后触发 `startFallback`（看门狗 / `wx.getImageInfo`）；终态或封顶自动停表，未赋值的图片不保留定时器。检测到 `mini-three-blob:` 对象 URL 时 `warnOnce('image-src-object-url', …, { src })` 给出指向性告警——数据属性宿主读不了对象 URL，落盘 `wx.env.USER_DATA_PATH` 的文件桥列为后续待办。
- `hostShape` 补 `src: describeSlot(findDescriptor(raw, 'src'))`——本次定位正是靠 `branch=data` 与 `branch=set` 的分野。

### Tests

- `tests/image-events.test.ts` 21 → 26 例：新增 Proxy 复刻真机语义的宿主（数据描述符 + 写入副作用 + `defineProperty` 计数 + 空壳 `addEventListener` + 读属性槽位）——端到端出图、`src` 永不被 defineProperty、轮询 + 组合 path 超时、双通道单次收敛、getImageInfo 兜底经轮询、对象 URL 告警各一条。
- `mock-wx` 的 `fakeImage.src` 改为访问器（模拟器形态），主套件继续钉住访问器分支。
- 用例从 100 增至 105。

### Docs

- `docs/06` §6.3.1 增「数据属性 src 直通」一行与真机探针结论，报错对照表新增「真机 width/height 恒 0」一行；`docs/03` / `docs/04` / `docs/09` / `docs/11` 同步。
- 新增 [ADR-0012](./docs/adr/0012-host-data-property-boundary.md)。

## [0.1.8] - 2026-11-21

### Fixed

- **真机宿主「事件触发时读 `image.onload`」，桥接被用户访问器遮蔽成 `undefined`（P0，真机所有 `TextureLoader` 纹理静默超时；模拟器正常，掩盖两个版本）**。0.1.5 的四级兜底把转发器写进了原生 `onload` 槽位，随后安装的用户访问器却把同一属性覆盖成登记表，getter 只回「消费者显式 `img.onload = fn`」的值。模拟器的 `wx.createImage()` 在**赋值那一刻**把回调存进宿主内部、事件时直接调用存值，所以看不见这个 bug；真机在**事件触发时读属性**并调用读到的值——three 的 `ImageLoader` 只用 `addEventListener`，从不赋 `onload`，宿主读到 `undefined` → 桥接永不执行 → 2s 看门狗判超时 → 启动页插图 / UI 位图全部不出图。现在 getter 在**非派发期间永远返回桥接函数**（`finish` 幂等，宿主「既存又读」也不会双发），只有 `dispatchEvent` 行内派发期间回登记的用户回调（否则行内派发会递归回桥接、用户回调双发）。新增 [ADR-0011](./docs/adr/0011-host-callback-slot-bridging.md) 把「访问器不得遮蔽宿主回调槽位」定为硬规则。
  - 来自业务侧真机对照报告（消消乐小游戏 `docs/adapter-image-events.md`）：`bc52e3f`（无位图）真机正常 → `e59bf80`（首次引入 `boot-bg.jpg`）真机空白；应用层直连 `wx.createImage()` + `onload` 正常，证明宿主事件本身可用、坏在包装顺序。
  - 报告方案 A 的「组合 getter」（bridge + user 一起调）会让 `dispatchEvent` 的行内派发再次读到组合函数、用户回调双发，故用 `dispatchDepth` 区分「宿主读」与「自家派发读」两种读者，各自恰好送达一次。
- **看门狗超时在裸 console 上不可见**。超时除派发带 `reason` 的 `error` 外补一条 `warnOnce('image-events-timeout', …, { path, src })`，文案带 reason 标识便于真机日志 grep，不再是「无报错、只是没图」。
- 预置 `fetchPriority`（three 的 `ImageLoader` 创建元素后会写入），避免给宿主对象新增未知成员的平台差异；`crossOrigin` 已同理预置。

### Tests

- `tests/image-events.test.ts` 16 → 21 例，新增「真机形态」宿主矩阵，报告的回归清单全部落地：事件触发时读属性仍能桥接 `addEventListener` 消费者、`onload` / `onerror` 槽位始终可调用、业务 `img.onload = fn` 恰好派发一次（不再被宿主直调绕过终态）、「既存又读」宿主只收敛一次、看门狗超时告警恰好一条（带 `path` / `src`）。
- 用例从 95 增至 100。

### Docs

- `docs/06` §6.3.1 宿主形态表拆分「赋值即存」与「触发时读属性」两种时序，报错对照表新增真机空白一行，watchdog 段落补告警说明；`docs/03` / `docs/04` / `docs/11` 同步。
- 新增 [ADR-0011](./docs/adr/0011-host-callback-slot-bridging.md)。

## [0.1.7] - 2026-11-13

### Fixed

- **浏览器 / H5：真实 canvas 的 DOM 事件被适配层吞掉（P0）**。`createRuntime()` 对 `binding.rawCanvas` 无条件 `patchCanvas()`，而 `patchElement()` 又无条件执行 `patchEventTarget()`，把 `addEventListener` / `removeEventListener` / `dispatchEvent` 写在真实 `HTMLCanvasElement` 实例上，遮蔽了原生实现。后果：浏览器派发的真实 `pointer` / `touch` / `wheel` / `webglcontextlost` 不触发任何监听器；`canvas.dispatchEvent(realEvent)` 抛 `TypeError: Cannot set property target of #<Event> which has only a getter`；`canvas.style` / `getBoundingClientRect()` / `setPointerCapture()` 也被替换成非原生实现。
  - `PlatformBinding` 新增 `nativeEventTarget` 与 `createEvent`；`browser` 绑定声明 `nativeEventTarget: true` 并提供真实 `PointerEvent` / `MouseEvent` / `Event` 构造器。
  - `patchElement()` 在原生事件目标上跳过 `patchEventTarget()`，并按「补缺不覆盖」处理 DOM 成员：宿主已有的 `style`、`getBoundingClientRect`、`setPointerCapture`、`nodeType` 一律不动（[ADR-0010](./docs/adr/0010-native-event-target-boundary.md)）。
  - `PointerBridge` 通过 `createEvent` 派发真实 DOM 事件；`nativeEventTarget` 为真时不再向 scoped `document` / `window` 转派（浏览器自己冒泡），`dispatchMouse({ type: 'wheel' })` 现在产出真正的 `wheel` 事件并携带 `deltaY`。
  - `MiniEventTarget.dispatchEvent()` 只对 `MiniEvent` 实例写 `target` / `currentTarget`，真实事件不再触发只读赋值异常。
  - `browser` 的 `watchTouch` 在宿主支持 `PointerEvent` 时不再合成触摸事件，避免每次手势被投递两遍；无 `PointerEvent` 的旧内核仍走 touch 兜底。
  - 微信两平台行为不变：`nativeEventTarget` 缺省为 `false`，`patchEventTarget` 照旧。
- **`mini-three-adapter/vite` 的 `transform` 返回类型与 Vite 6 不兼容（P1，示例 `vite.config.ts` 直接报 TS2769）**。`MiniThreePlugin.transform` 把 `map` 声明为 `unknown`，无法赋给 Vite 的 `SourceMapInput`。现在改用具名结构类型 `BuildSourceMap`（`src/build/scope-rewrite.ts` 导出，`magic-string` 的 `SourceMap` 结构上满足），`dist/*.d.ts` 保持自包含，不引入 `rollup` 类型依赖。
- **示例依赖 `workspace:*` 在任何 npm 安装下都无法解析（仓库没有 workspace 配置）**。`examples/h5` 与 `examples/wechat-minigame` 改为 `"mini-three-adapter": "file:../.."`，`npm install` 会建立指向仓库根的软链接，改源码后重新 build 即可联调。

### Tests

- 新增 `tests/native-events.test.ts`（13 例）与 `tests/helpers/mock-native-canvas.ts`：断言原生 `addEventListener` / `dispatchEvent` / `style` / `getBoundingClientRect` 未被覆盖、宿主事件可达应用监听器与 `runtime.on('contextlost')`、bridge 派发真实 `Event`、wheel 携带 `deltaY`、不向 scoped `document` / `window` 转派，以及微信侧 shim 行为不回退。
- 用例从 82 增至 95。

### Examples

- `examples/h5` 补齐 `package.json` / `vite.config.ts` / `tsconfig.json`（此前文档里的 `npm install && npx vite` 实际跑不通），并接上 `OrbitControls`：拖动旋转与滚轮缩放直接由浏览器原生事件驱动，顺带成为 ADR-0010 的可视回归入口。
  - 已在示例目录实跑：`npm install`（24 包）→ `npm run typecheck` → `npm run build`（插件改写 69 处全局引用）→ 真实 Chromium 打开产物，球体正常渲染，鼠标拖拽产生 `pointerdown → pointermove × N → pointerup`，滚轮产生 `wheel` 且视角被 dolly 拉近。
- 新增 `npm run verify:h5`（`scripts/verify-h5-events.mjs`）：在真实 Chromium 里给真实 `<canvas>` 打补丁，断言 13 项事件行为（原生方法未被覆盖、真实事件转发不抛错、`contextlost` 到达 runtime、bridge 派发真实 `PointerEvent`、`style` 生效）。Playwright 是可选依赖，未安装时脚本给出安装命令；`--serve-only` 只起验证页便于手动检查。

### Docs

- 新增 [ADR-0010](./docs/adr/0010-native-event-target-boundary.md)：原生事件目标不做 `EventTarget` 替换，限定 ADR-0004 的适用范围。
- `docs/03` 模块表、`docs/04` 的 `patchElement` / `patchCanvas` / `PointerBridge` / `PlatformBinding`、`docs/06` 报错对照表、`docs/11` 平台支持表同步。

## [0.1.6] - 2026-11-12

0.1.5 的兜底建立在「`onload` 槽被填上就说明宿主会调用它」这个假设上。宿主可能只把赋值存下来、永不调用，
此时每一级都认为已挂上，watchdog 与 `getImageInfo` 都不会启动——比 0.1.4 的静默挂起更难查，因为它连告警都没有。

### Fixed

- **宿主接受 `onload` 赋值但永不调用（P0，纹理依旧无限 pending）**。watchdog 改为**无条件**：只要 `src` 被赋值就上闹钟，与宿主形态无关；真实 `load`/`error` 到达时清掉，终态仍只派发一次。
- watchdog 到点时的判定改为看宿主 `complete`：为真则派发 `load`（`reason: 'watchdog-complete'`），否则派发 `error`（`reason: 'image-events-timeout'`，`detail.path` 指认是哪一级入口看起来挂上了）。慢但成功的加载只要在 2s 内落了 `complete` 就不会被误判。

### Tests

- `tests/image-events.test.ts` 13 → 16 例：新增「接受赋值但不调用」「`complete` 但静默」「真实 load 赢过 watchdog」三条宿主形态。
- 用例从 79 增至 82。

### Docs

- `docs/06` §6.3.1 增加「接受赋值但永不调用」形态与 watchdog 判定规则，并说明 2s 只针对包内纹理、网络大图需预下载。
- `docs/11` 已知限制第 8 条同步：watchdog 对所有宿主生效，>2s 的网络大图会被判失败。

## [0.1.5] - 2026-11-11

图片事件桥接在部分真机上没有入口：0.1.4 只认 `getOwnPropertyDescriptor`，宿主把回调放在原生槽里时读不到，
`TextureLoader` 永远不 settle，启动被业务侧超时拖长。同时补齐 `complete` / `decode()` 的失败语义。

### Added

- `WxLike.getImageInfo`（`WxGetImageInfoOptions` / `WxImageInfo`）：声明宿主的元数据解码能力，供图片桥接的兜底与格式诊断使用。

### Fixed

- **图片事件桥接只认描述符（P0，真机上所有 `TextureLoader` 纹理静默超时）**。`createImageFactory` 改为在 `patchElement` 之前抓四类入口，按「原生 `addEventListener` → 直接赋值 `onload`/`onerror` → `wx.getImageInfo` → 2s watchdog」逐级兜底：描述符是否存在不再是前提，`img.onload = fn` 能触发的宿主也能出图。
- **`src` 为可写数据属性时写入被吞掉（P1）**。shim 的 `src` 访问器会挡住宿主自己的属性，图片永远不开始加载；现在临时还原宿主描述符写一次再装回访问器，且后续写入仍生效。
- **退化宿主静默挂起（P1）**。三种入口都没有时不再等业务侧 8 秒超时：有 `wx.getImageInfo` 就先判定资源是否可读，再派发带 `reason` 的 `error`（`image-events-unavailable` / `getImageInfo-failed`），否则 2s 后由 watchdog 派发 `error`。`wx.getImageInfo` 不解码像素，因此**不**合成 `load`——那会让 three 上传空纹理。
- **`complete` / `decode()` 语义（P2）**。`complete` 在 `error` 后也为 `true`；`decode()` 在失败时 reject、成功时 resolve，且不再依赖覆写用户 `onload`（之前用户在 `decode()` 之后设置 `onload` 会让它永远 pending）。同一次加载只派发一个终态事件。
- 退化路径的 `warnOnce` 带上宿主形状快照（`onload: accessor | data | data-readonly | missing`、`addEventListener`、`getImageInfo`、`ownNames`），可直接贴进 issue。

### Tests

- `tests/image-events.test.ts` 从 5 例扩到 13 例，改用宿主矩阵：描述符宿主、仅原生 `addEventListener`、仅 `getImageInfo`（成功 / 失败）、三者皆无（watchdog）、`src` 数据属性、重复 `load` 去重、`error` 后 `complete`。
- 用例从 71 增至 79。

### Docs

- `docs/06` 新增 §6.3.1「图片事件桥接的宿主形态」：四级兜底表、真机自证脚本、WebP 单独归因。
- `docs/11` 增加图片事件与纹理格式两行，并把「WebP 在部分真机不可解码」写进已知限制。

## [0.1.4] - 2026-11-10

0.1.3 复核报告里的两个遗留项：探测兜底的窄口子（重后果）与占位作用域的 `typeof` 抛错（潜伏）。

### Added

- 新增 `getEarlyScopeReads()` / `clearEarlyScopeReads()`：查询「runtime 创建之前被读过的环境全局名」，便于排查求值过早。
- 新增 `tests/scope.test.ts`（6 例）：占位作用域的两条边界与早读点名。
- 新增 [ADR-0008](./docs/adr/0008-probe-fallback-boundary.md)（探测兜底的边界）、[ADR-0009](./docs/adr/0009-placeholder-scope-environment-globals.md)（占位作用域的环境全局）。
- `tests/capabilities.test.ts` 增加三条用例：无离屏 API 时 `createCanvas()` 零调用、`GameGlobal.screencanvas` 预置 + 显式传 `canvas` 时零触碰、离屏存在但回退拿到预置画布时零触碰。

### Changed

- `ProbeContextOptions.screenCanvas` → `reservedCanvases`：身份比对的基准从「本次使用的画布」扩为「所有可能的上屏画布」（显式传入 / 缓存 / `GameGlobal.screencanvas` / `globalThis.canvas`）。
- 未初始化占位作用域：`document` / `navigator` / `screen` / `location` / `history` 读作 `undefined`，其余键仍然抛带指引的错误。
- 校正文档中过期的数字与版本标注：`docs/09` 的包体描述改为 0.1.3 实测值（74 个文件 / 解包 644 KB / tarball 182 KB），`docs/04` 的版本标注同步到 0.1.3。

### Fixed

- **能力探测：宿主显式传 `canvas` 时身份比对失效（P2，后果仍是黑屏）**。`getScreenCanvas` 走 `supplied` 分支时不写缓存，比对基准取「本次使用的画布」就与 `GameGlobal.screencanvas` 对不上；`createCanvas()` 返回预置的上屏画布时，`getContext` + `WEBGL_lose_context` 照样把它废掉。现在比对基准是候选全集，命中任一即放弃探测并退回 `webgl2Source: 'inferred'`。
- **能力探测：缺 `createOffscreenCanvas` 时仍在兜底**。此时无法判断「首次 `createCanvas()`」是否已被消耗，兜底等于掷硬币，输的那一面是上屏上下文被销毁。现在离屏 API 不存在就直接返回 `undefined`，由 `webgl2Source: 'inferred'` 显式暴露不确定性。
- **`typeof document` 在 runtime 之前仍会抛（BUG-5）**。构建期守卫只覆盖 `typeof X` 这种直接操作数，`typeof window.document`（成员表达式）与未被改写的应用层代码都会落到占位对象上抛错。现在环境探测型全局读作 `undefined`，`typeof` 与真值判断都正常；真实 API 误读仍在发生的那一行报错，并由 `createRuntime()` 的 `warnOnce` 汇总早读。

### Tests

- 用例从 63 增至 71。

## [0.1.3] - 2026-11-10

0.1.2 的复核补充：两个在真机上不报错、但会让贴图静默失效 / 偶发黑屏的缺陷。

### Added

- 新增 `tests/event-dispatch.test.ts`：监听器 `this`、`event.target` / `currentTarget` 指向宿主元素，含 three `ImageLoader` 按 `this` 取 `<img>` 的真实场景。
- `tests/capabilities.test.ts` 增加两条用例：回退 `createCanvas()` 返回上屏画布时按身份放弃（`getContext` 零调用）；`GameGlobal.screencanvas` 预置时 `createWeChatGameBinding` 不触碰屏画布。
- `ProbeContextOptions.screenCanvas`：调用方把上屏画布引用传给 `probeContext`，供回退时做身份比对。

### Fixed

- **运行期：监听器里的 `this` 不是事件目标（P1）**。`patchEventTarget` 把事件方法绑到内部 `MiniEventTarget` 载体上，`dispatchEvent` 里 `record.listener.call(this, ev)` 传出去的是载体，`event.target` / `currentTarget` 同样指向载体。three 的 `ImageLoader.onImageLoad` 用 `this` 取图片存进 `Texture.source.data`，于是 `texture.image` 变成只有 `listeners` / `inlineHost` 的空壳，没有 `src`、没有宽高，`texImage2D` 拿不到像素——法线贴图这类效果静默失效。现在 `this`、`event.target`、`event.currentTarget` 一律转发到宿主元素。
- **能力探测：回退可能废掉上屏画布（P1，宿主未报错但存在黑屏路径）**。宿主若用 `GameGlobal.screencanvas` 预置了上屏画布，`getScreenCanvas()` 直接取用它、没有消耗「首次 `createCanvas()`」；回退分支再调 `createCanvas()` 仍可能拿回同一块上屏画布，`getContext('webgl2')` 抢先建上下文后被 `WEBGL_lose_context.loseContext()` 废掉。现在 `probeContext` 收到 `screenCanvas` 后按对象身份比对，命中即放弃探测并退回 `webgl2Source: 'inferred'`。

### Tests

- 用例从 55 增至 63。
- `tests/event-dispatch.test.ts` 在修复前 4 例失败、1 例通过（独立 `MiniEventTarget` 不经过 `patchEventTarget`，因此本来是对的），修复后 5 例全绿。

## [0.1.2] - 2026-11-10

适配层在小游戏真机上暴露的五个缺陷修复，其中三个 P0 会直接导致构建产物报错或纹理静默丢失。

### Added

- 新增 `tests/image-events.test.ts`（图片原生事件桥接）与 `tests/capabilities.test.ts`（探测回退与 `webgl2Source`）。
- 新增 [ADR-0007](./docs/adr/0007-capability-probe-fallback.md)：能力探测的离屏优先 / 主画布回退 / 无法判定三态策略。
- `docs/05` 新增「按报错文案反查」表，`docs/07` 新增常见报错对照（含 `Class constructor ... cannot be invoked without 'new'` 全文）。

### Changed

- `Capabilities` 新增可选字段 `webgl2Source`（`'probe' | 'inferred' | 'override'`），能力报告同步展示来源，见 [ADR-0007](./docs/adr/0007-capability-probe-fallback.md)。
- `AGENTS.md` 不变量 1 的措辞调整：能力探测默认只用 `wx.createOffscreenCanvas()`，回退到 `createCanvas()` 必须在上屏画布**已解析之后**且显式 opt-in。

### Fixed

- **构建期：`new` 表达式丢失括号（P0）**。`new TextDecoder()` / `new Blob()` / `new OffscreenCanvas()` 曾被改写成 `new __m3().TextDecoder()`，被解析成 `(new __m3()).TextDecoder()`，运行期报 `Class constructor ... cannot be invoked without 'new'`；任何走 `GLTFLoader.parse()` 的项目会在第一行崩溃。现在只给 callee 成员链根加括号：`new (__m3().TextDecoder)()`。
- **构建期：对象简写属性产出语法错误（P0）**。`{ TextDecoder }` 曾被改写成 `{ __m3().TextDecoder }`，产物直接 `SyntaxError`。简写属性的 key/value 是两个区间相同的独立节点，原来的引用相等判断失效；现在改为区间比较并把简写展开成 `{ TextDecoder: (__m3().TextDecoder) }`。
- **运行期：图片 `onload` / `onerror` 永不触发（P0）**。`createImageFactory` 把用户回调存进闭包，却没有把转发器挂到底层 `wx` 图片的原生槽位，导致 `ImageLoader` 两条路径（`addEventListener('load')` 与 `onload`）一起死掉、`decode()` 永不 settle、纹理静默丢失只能靠超时。现在 patch 前先抓原生描述符并挂上转发器，用户回调只登记；宿主无法拦截时用 `warnOnce` 明确告警。
- **运行期：`patchEventTarget` 上的 `onxxx` 行内处理器不触发**。事件方法被绑定到内部对象，`this['on' + type]` 查找永远落在内部对象上，因此 `canvas.onpointerdown = fn`、`img.onload = fn` 这类写法一直无效。现在把宿主对象作为行内处理器宿主传入。
- **能力探测：把「探测不到」当成「不支持」（P1）**。`probeContext` 在缺少 `wx.createOffscreenCanvas` 时直接返回 `false`，导致支持 WebGL2 的模拟器/老基础库被误判。现在返回 `boolean | undefined`，并在上屏画布已解析后显式回退到第二次 `createCanvas()` 实测；仍无法判定才按基础库版本推断。
- **构建期：`typeof` 保护在 scope 未初始化时失效（P2）**。`typeof document` 曾因 `emptyScope` 抛错而崩溃，把本应永不抛错的运算符变成故障点。现在改写成 `typeof (__m3Has() ? __m3().document : undefined)`，runtime 未创建时得到 `'undefined'`，真实访问仍保留可读报错。

### Tests

- 用例从 32 增至 55：新增 `new` 表达式 / 对象简写 / `typeof` 守卫的改写边界用例，图片原生事件桥接（`onload`、`addEventListener`、`decode`、告警去重）用例，以及能力探测回退与 `webgl2Source` 用例。
- 对真实 `three@0.187` 产物验证：`three.module.js` 改写 16 处、`GLTFLoader.js` 改写 9 处，`new __m3().` 残留 0、简写语法错误残留 0，产物经 esbuild 解析通过。

## [0.1.1] - 2026-11-08

发布工程化：补齐 npm 元数据与发布检查流程，源码无行为变更。

### Added

- 发布准备：`package.json` 补充顶层 `types`、`./package.json` 导出、`publishConfig.access: public`。
- 新增 `clean`（清空 `dist/`）、`prepublishOnly`（发布前清理并跑 `npm run check`）与 `release:check`（`npm pack --dry-run --json`）脚本；`.gitignore` 忽略本地 `.tgz` 与 `.npmrc`。
- 新增 `scripts/clean.mjs`，避免历史 hash chunk 被带进发布包。
- `docs/09` 扩写完整的 npm 发布流程：账号与 2FA、包名检查、本地 tarball 演练、正式发布、发布后验证、版本迭代、CI 自动发布与其他分发方式。
- `README.md` 补充安装说明与 three / Node 版本要求。
- 补齐 `repository` / `homepage` / `bugs` 元数据，指向 GitHub 仓库。

### Changed

- 移除 `README.md` 中「包尚未发布到 npm 时」的条件说明，安装节只保留命令与版本要求。
- `examples/README.md` 改为以 npm 发布版本为默认，`workspace:*` 仅用于仓库内联调源码。

## [0.1.0] - 2026-11-08

首个可用版本。

### Added

- **运行时核心**：`MiniThreeScope`（显式、可逆、零全局污染）、`createRuntime()` / `MiniThreeRuntime` 单一生命周期、`PlatformBinding` 平台契约。
- **平台实现**：微信小游戏、微信小程序、浏览器（H5 双端 / Node 测试）三个 binding 与快捷入口。
- **就地画布补丁**：`patchElement` / `patchCanvas` + `Symbol.hasInstance` 注册表，WebGL2 上下文缓存、`getExtension` 归一化。
- **事件系统**：`PointerBridge` 多指状态机（pointerId、capture、pointercancel、tap 合成、document/window 冒泡）、W3C 迷你事件对象。
- **polyfill**：Blob/URL（对象 URL → data URI）、URL 相对解析、TextEncoder/Decoder、atob/btoa、fetch/XHR（`wx.request`）、AbortController、EventTarget。
- **构建插件**：Vite / Rollup 双入口，Babel AST 作用域精确重写、`three/webgpu` 策略、worker/wasm 资产收集与 `.wasm.br`、分包与 `game.json` 建议、`mini-three-assets.json` 与 `BuildReport`。
- **可观测性**：分级日志、`warnOnce`、能力报告 `runtime.report()`、构建报告 `plugin.api.report()`。
- **示例**：`examples/wechat-minigame`（含 game.json / project.config.json / postbuild）、`examples/wechat-miniprogram`（WXML 事件转发）、`examples/h5`。
- **测试**：32 个 Vitest 用例，覆盖 AST 重写、polyfill、运行时、插件与资产；可注入 `wx` 模拟器。
- **文档**：`AGENTS.md`、`llms.txt`、`docs/01`–`docs/11`、6 条 ADR、`docs/10-ai-playbook.md` 提示词库。

### Design decisions

- 显式可逆作用域，`installGlobals()` 作为可逆逃生舱（ADR-0001）。
- 单一 `createRuntime()` 生命周期与结构化 `PlatformBinding` 契约（ADR-0002）。
- AST 作用域分析只改写自由变量（ADR-0003）。
- 就地属性定义 + `Symbol.hasInstance`，不改原型（ADR-0004）。
- WebGL2 优先，能力探测不占用上屏画布；WebGPU 在小游戏不可用（ADR-0005）。
- 运行时零 `three` 依赖，构建与运行严格隔离（ADR-0006）。

### Notes

- 真机兼容矩阵与示例回归仍在进行中，见 `docs/11-compat-matrix.md`。
