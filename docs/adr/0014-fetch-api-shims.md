# ADR-0014 · Fetch API 三件套进作用域：Request / Headers / Response + 接受 Request 的 fetch

- 状态：Accepted
- 日期：2026-12-10
- 影响模块：`src/polyfills/network.ts`、`src/scope.ts`、`src/core/runtime.ts`、`src/build/scope-rewrite.ts`、`src/platforms/browser.ts`

## 背景

three r152+ 的 `FileLoader.load()` 不是 `fetch(url)`，而是

```js
const req = new Request( url, { headers: new Headers( this.requestHeader ), /* credentials / priority / cache / signal */ } );
fetch( req );
```

小游戏没有 `Request` / `Headers` / `Response`，适配层的作用域里也没有，于是**任何走 `FileLoader` 的 loader**（GLTF / OBJ / FBX / EXR / HDR / KTX2 / DRACO decoder / Audio / Font）在第一行就 `ReferenceError: Request is not defined`（three 论坛同款报错）。`docs/01` §1.5「three 的 FileLoader 与 addons 可直接工作」与实现不符；`docs/11` 把 `loader_*` 标为「未回归」，所以一直没暴露。

H5 侧同样有问题：`scope.fetch` 是 `createFetch(wx)`，只接受字符串 url；传进一个原生 `Request` 会被 `String(req)` 变成 `"[object Request]"`。

## 决策

1. `src/polyfills/network.ts` 新增 `MiniHeaders` / `MiniRequest` / `MiniResponse`。后两者此前只是 `createFetch` 内部的接口与工厂，现在升级为可构造的类，形状不变（`MiniHeaders` 仍是 `get` / `has` / `forEach` / `[Symbol.iterator]`，另补 `append` / `set` / `getAll` / `delete` / `keys` / `values` / `entries`）。`createFetch` 接受 `string | MiniRequest | { url, method, headers, body, signal }`，方法名统一大写，`signal` 已 abort 时直接以 `AbortError` 拒绝。字符串 body 按 UTF-8 编码（原来是 `charCodeAt & 255`）。
2. 三个名字加入 `DEFAULT_GLOBAL_NAMES`，作用域里赋值为 shim；**不加入 `GLOBAL_KEYS`**。`installGlobals()` 在 H5 上本来就会覆盖 `fetch` / `Blob` / `URL` 等原生对象，不想再扩大爆炸半径；需要它们的未改写库用 `installGlobals(scope, { extraKeys: ['Request', 'Headers', 'Response'] })`。
3. `MiniResponse.body` 恒为 `undefined`。three 的 `FileLoader` 判断 `typeof ReadableStream === 'undefined' || response.body === undefined || response.body.getReader === undefined`，任一成立就走 `arrayBuffer()` / `blob()` / `text()` / `json()`。不实现流式 body，因此也不需要 `ReadableStream` 与 `new Response(stream)`。
4. ~~不实现 `AbortSignal.any`。~~ **已由 [ADR-0017](./0017-abortsignal-any.md) 取代（2026-12-11）**：three 用 `typeof AbortSignal.any === 'function'` 决定是否把 `LoadingManager` 的控制器并进来。three r0.187 的 `LoadingManager.abort()` 依赖该静态方法，不实现会让 manager 级取消静默失效；当前实现与语义见 ADR-0017。
5. `browser` 绑定的 `wx.request` 透传 body（仅 `string` / `ArrayBuffer` / `ArrayBufferView`，其余形状会被原生 `fetch` 串成 `[object Object]`）并返回可 `abort()` 的句柄，避免 H5 上 POST 丢 body、abort 无效。

## 理由

- 这是「loader 能不能用」级别的缺口，不是边角：`FileLoader` 是 three 全部资源加载的底座。
- shim 而不是透传宿主原生对象：作用域里其余网络 / 编码 API（`fetch`、`Blob`、`URL`、`TextEncoder`、`XMLHttpRequest`）本来就是 shim，保持一致；而且 `scope.fetch` 仍是 shim，native `Request` 的 body 是流，无法同步交给 `wx.request`。
- 不进 `GLOBAL_KEYS`：见决策 2。
- 当时不做流式 body / `AbortSignal.any`：小游戏里没有消费者，代价与收益不成比例。`AbortSignal.any` 的前提已被 [ADR-0017](./0017-abortsignal-any.md) 推翻（three r0.187 的 `LoadingManager.abort()` 是真实消费者）。

## 后果

正面：

- three 的 loader 不再在 `new Request()` 处崩溃；`fetch` 对 `Request` 形态的输入在微信与 H5 上行为一致；
- 顺带修正了字符串 body 的 UTF-8 编码（此前 XHR 文本响应的非 ASCII 字符会被破坏）。

负面 / 风险：

- H5 上 three 改用 `MiniRequest` + shim `fetch`，请求不再带原生 `signal` 的流式语义；`AbortController` 仍通过 `task.abort()` 生效；
- `MiniResponse` 没有 `body` 流，three 的下载进度回调（依赖 `response.body.getReader()`）不会触发——与修复前「loader 根本跑不起来」相比是净收益；
- 包内本地文件仍读不了：`wx.request` 不支持本地路径。这一条不在本 ADR 范围，由 [ADR-0016](./0016-local-file-fetch.md) 的 `fetchLocalFiles`（opt-in）解决。

## 被否决的备选方案

| 方案 | 否决理由 |
| --- | --- |
| H5 上透传宿主原生 `Request` / `Headers` / `Response` | `scope.fetch` 仍是 shim；要正确处理 native `Request` 的流式 body 得把 `createFetch` 改成先 `await input.arrayBuffer()`，复杂度与行为差异都更大 |
| 三个名字放进 `GLOBAL_KEYS` | `installGlobals()` 会覆盖 H5 的原生构造器；`extraKeys` 已经能覆盖未改写库的场景 |
| 实现 `ReadableStream` + 流式 `Response` | 小游戏里没有消费者 |
| 实现 `AbortSignal.any` | 当时认为只为让 `LoadingManager.abort()` 覆盖进行中的请求，后续需要再评估；three r0.187 已证明这是真实消费者，现由 [ADR-0017](./0017-abortsignal-any.md) 实现 |

## 验证方式

- `tests/polyfills.test.ts`：FileLoader 形态的 `new Request` → `fetch(req)`；方法大写；已 abort 拒绝；`Response` 的 `text` / `json` / `blob` / `clone` 与 UTF-8；XHR 文本响应保持非 ASCII 原文。
- `tests/scope-rewrite.test.ts`：`new (__m3().Request)(url)` / `new (__m3().Headers)(...)` / `__m3().fetch(req)`。
- `tests/runtime.test.ts`：作用域里有三者，`installGlobals()` 不覆盖 `globalThis.Request`。
