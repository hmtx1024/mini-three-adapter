# ADR-0016 · 非网络 URL 走宿主文件系统：`fetchLocalFiles`（opt-in）

- 状态：Accepted
- 日期：2026-12-10
- 影响模块：`src/polyfills/network.ts`、`src/polyfills/index.ts`、`src/core/runtime.ts`、`src/platforms/wx-types.ts`、`src/index.ts`

## 背景

[ADR-0014](./0014-fetch-api-shims.md) 补齐了 `Request` / `Headers` / `Response`，three 的 `FileLoader` 不再在第一行崩溃——但只对**网络 URL** 成立：`wx.request` 不接受本地路径，`loader.load('assets/a.glb')` 依旧失败，业务只能自己 `wx.getFileSystemManager().readFile` 再 `loader.parse()`（`docs/01` §1.5、`docs/06` §6.3、`docs/11` 都记着这个缺口）。

微信文件系统对「代码包文件」的约定（[文件系统](https://developers.weixin.qq.com/minigame/dev/guide/base-ability/file-system.html)）：

- 路径从项目根目录写起，`/a/b/c` 与 `a/b/c` 都合法，`./a/b/c`、`../a/b/c` 不合法；代码包文件只读；
- 本地文件是 `{{协议名}}://文件路径`，iOS / Android 上协议名是 `wxfile`，开发者工具上是 `http`（即 `http://usr/…`、`http://tmp_xxx/…`）；
- `readFile` 不传 `encoding` 时返回 `ArrayBuffer`，单个文件上限 100 MB，`fail` 回调**通常**带 `errMsg` / `errno`（`1300002` = 文件不存在）。实测宿主并不统一：开发者工具只给 `{ errMsg }`（无 `errno`），部分 Android 直接给裸字符串，个别版本给 `Error`。

## 决策

1. **哪些 URL 算本地**：无 scheme（`assets/a.glb`、`/assets/a.glb`、`./a.glb`）、`wxfile:`，以及开发者工具形态的 `http://usr/…` / `http://tmp_xxx/…`。其它 `http(s)://` 主机、协议相对的 `//host/path`、`data:`、`blob:` 与任何其它 scheme 一律留在原来的 `wx.request` / 原生 `fetch` 路径——它们今天怎么失败，改动后还怎么失败。
2. **opt-in，默认 `false`**：`RuntimeOptions.fetchLocalFiles` / `CreateFetchOptions.localFiles`。开启后 `scope.fetch` 与 `scope.XMLHttpRequest` 都走文件系统；宿主没有 `wx.getFileSystemManager()`（H5、自定义平台）时不拦截、保持旧路径，并 `warnOnce` 一次说明开关没生效。
3. **路径归一**：丢弃 `?query` / `#fragment`、解码百分号转义、折叠 `.` 与空段；`..` 在「从项目根算起」的规则下无法解析，直接以可操作错误拒绝（提示改用根相对路径或 `localFiles.base`），绝不静默换成别的路径。`localFiles.base` 只作用于相对路径，以 `/` 开头的路径仍从项目根读。
4. **只支持 GET**：`readFile` 没有上传语义，非 GET 以 `TypeError` 拒绝。成功响应是 `200 OK` + `content-type`（按扩展名推断，未知为 `application/octet-stream`）+ `content-length`；宿主 `fail` 映射为 rejected promise；错误原因按 `errno` / `errMsg` / `Error.message` / 裸字符串归一，not-found（`errno 1300002` 或文案命中）时附带「包内路径从项目根写起、`./` 与 `../` 不合法」的提示，`permission denied` 等无关错误不误加。
5. **abort**：`readFile` 不可取消，因此 signal 已 abort 时直接以 `AbortError` 拒绝；读取过程中 abort 则以 `AbortError` 结算并丢弃迟到的结果。XHR 的 `abort()` 之后不再补发 `load` / `error`（`settled` 闸门，网络路径同样受益）。

## 理由

- 「loader 能不能用」级别的缺口：`FileLoader` 是 three 全部资源加载的底座，包内资源是最常见的部署方式。
- 默认 `false`：这是**新增能力**而不是缺陷修复，读的是宿主文件系统；不变量 10 的取向是「破坏性 / 越界行为显式 opt-in」，这里照做，代价只是业务多传一个选项。
- 只认「无 scheme + 两种本地协议」：把 `//host/path`、`data:`、`blob:` 留在旧路径，保证任何今天能成功的请求在改动后仍走同一条路。
- `..` 拒绝而不是猜：宿主明文规定不支持，猜错会读到另一个文件，比报错更难查。

## 后果

正面：

- `loader.load('assets/a.glb')`、`loader.load('/assets/a.glb')`、GLTF 引用的外部 `.bin` / 贴图路径（`LoaderUtils.resolveURL` 拼出来的相对路径）直接可用；r151 及更早走 XHR 的 `FileLoader` 同样受益；
- 下载到 `wx.env.USER_DATA_PATH` 的资源可以用 `wxfile://usr/…` 路径或 `localFiles.base` 直接喂给 loader；
- `fetch` / XHR 的 abort 语义收紧：终态只发生一次。

负面 / 风险：

- `readFile` 一次读进内存，单文件上限 100 MB；大文件应改用 `wx.downloadFile` + 业务侧流式处理；
- 响应没有流式 `body`（与 ADR-0014 一致），下载进度回调不触发；
- `content-type` 是按扩展名推断的，宿主不提供真实 MIME；
- 误判风险只存在于「主机名恰好是 `usr` 或 `tmp_*` 的 http URL」——这两者都不是可路由主机。

## 被否决的备选方案

| 方案 | 否决理由 |
| --- | --- |
| 默认开启（`fetchLocalFiles: true`） | 这些请求现在只会失败，开启属于纯增益；但它让适配层在未 opt-in 时读宿主文件系统，与不变量 10 的取向不符，且 AGENTS.md 要求「改变默认行为先问」。需要时一行可改 |
| 用同步 `readFileSync` | 大文件阻塞主线程；`readFile` 的回调形态足够 |
| 把本地路径塞给 `wx.request` 兜底 | 宿主直接拒绝，且错误信息不含可操作提示 |
| 顺带支持 `data:` / `blob:` URL | 不在「包内本地文件」范围内；`blob:` 在小游戏里不存在，`data:` 由 image 桥接处理（ADR-0013）。留给后续单独评估 |
| 解析 `..`（配合 `base` 做栈式回退） | 宿主规则是「从项目根写起」，自行回退等于替业务猜路径 |

## 验证方式

- `tests/polyfills.test.ts`（`local file fetch`）：opt-in 读取与响应头、默认仍走 `wx.request`、本地 / 网络 URL 分类表、路径归一、`base`、`..` 拒绝、缺失文件的错误文案（含宿主省略 `errno`、传裸字符串、无关错误不误加提示）、非 GET 拒绝、abort（之前 / 之中）、`MiniRequest` 输入、无文件系统管理器时回落、XHR 文本 / 二进制 / 失败 / 非 GET / abort、行内与 `addEventListener` 回调恰好一次、默认 XHR 仍走 `wx.request`。
- `tests/runtime.test.ts`（`package file fetch`）：`fetchLocalFiles: true` 时 `scope.fetch(new scope.Request('assets/a.glb'))` 读包内文件；默认仍走 `wx.request`；宿主缺 `getFileSystemManager` 时 `warnOnce` 一次并保持旧路径。
- `tests/helpers/mock-wx.ts`：模拟文件系统管理器（`__files` / `__reads`）与请求记录（`__requests`）。
- 真机：包内 GLB + 外部贴图 / `.bin` 的 loader 回归仍待做，见 `docs/11` 的 `loader_*` 行。
