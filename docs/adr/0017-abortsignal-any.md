# ADR-0017 · `AbortSignal.any()`：让 `LoadingManager.abort()` 中断 `FileLoader`

- 状态：Accepted
- 日期：2026-12-11
- 影响模块：`src/polyfills/network.ts`

## 背景

[ADR-0014](./0014-fetch-api-shims.md) 决策 4 明确「不实现 `AbortSignal.any`」：当时判断小游戏里没有消费者，让 three 回退到 `FileLoader` 自己的控制器即可。

three r0.187 的 `FileLoader.load()` 改变了前提：

```js
// three/src/loaders/FileLoader.js
signal: ( typeof AbortSignal.any === 'function' )
  ? AbortSignal.any( [ this._abortController.signal, this.manager.abortController.signal ] )
  : this._abortController.signal
```

`LoadingManager.abort()` 只 abort manager 自己的 controller。作用域里的 `AbortSignal` 是 `MiniAbortSignal`，没有静态 `any()`，`typeof` 条件为假，loader 只使用自己的 signal——manager 的 abort 传不进来。业务侧 T18b 复现：`FileLoader.abort()` 正常（`load=0 error=1 abort=true`），`LoadingManager.abort()` 后请求仍完成（`load=1 error=0 abort=false`）。模拟器与 Android 真机一致。

## 决策

1. `MiniAbortSignal` 新增静态 `any(signals: MiniAbortSignalLike[]): MiniAbortSignal`，实现 Web 标准的核心语义：
   - 任一输入 signal 已 abort：返回的 signal 立即 abort，并继承该输入（第一个已 abort 的）`reason`；
   - 任一输入后续 abort：返回的 signal 同步 abort，继承 `reason`，并移除所有输入的 `abort` 监听；
   - 空数组：返回一个永不 abort 的 signal。
2. `MiniAbortSignalLike` 新增可选只读 `reason?: unknown`，让组合实现能读取宿主 / `MiniAbortSignal` 的 abort 原因；不改变既有结构型输入。
3. 只补 `any()`，不补 `AbortSignal.timeout()` / `AbortSignal.abort()` 等其它静态方法；没有消费方的不做。
4. `MiniAbortController` / `MiniAbortSignal` 的既有语义不变：重复 abort 只派发一次，默认 reason 仍是 `Error('Aborted')`（不是浏览器 `DOMException`）。

## 理由

- 这是 three 的 `LoadingManager.abort()` 能否工作的开关，不只是边角 API：`FileLoader` 是所有资源 loader 的底座，manager 级取消是场景切换 / 退出关卡的标准操作。
- 实现代价很小：`MiniAbortSignal` 已经基于 `MiniEventTarget`，组合逻辑只需监听与清理；不需要引入 `ReadableStream` 或其它大件。
- 与浏览器语义对齐：three 用特性检测决定行为，补上静态 `any()` 后无需改写 three，也不改变 `FileLoader.abort()` 路径。
- 把「一个输入 abort 后立即清理其余监听」放进实现，避免组合 signal 长期持有输入 signal 的监听器。

## 后果

正面：

- `LoadingManager.abort()` 能中断同 manager 下在途的 `FileLoader` / `TextureLoader` 等请求，T18b 由 `PARTIAL` 变为 `PASS`；
- `FileLoader.abort()`、`fetch(..., { signal })`、`xhr.abort()` 行为不变；
- `MiniAbortSignal.any` 可用于其它需要合并取消信号的场景。

负面 / 风险：

- 只接受数组，不实现标准要求的任意 `Iterable`；three 传的正是数组，当前无其它消费方；
- 已 abort 输入的 `reason` 为 `undefined` 时，组合 signal 的 reason 回退为 `Error('Aborted')`，与既有 `MiniAbortController` 一致，但与浏览器的 `AbortError` `DOMException` 不完全相同；
- 组合 signal 被丢弃但从未 abort 时，输入 signal 仍持有其监听器；浏览器同样无法在 GC 时自动解绑，当前无长生命周期消费者。

## 被否决的备选方案

| 方案 | 否决理由 |
| --- | --- |
| 继续不实现 `AbortSignal.any`（维持 ADR-0014 决策 4） | three r0.187 的 `LoadingManager.abort()` 因此失效，属于可复现的功能缺陷 |
| 在 three 侧改写 `FileLoader` / 猴补丁 `LoadingManager` | 违反「不改写 three 源码语义 / 不在运行时猴补丁」的约定；three 版本升级后还会漂移 |
| 只返回 loader 自己的 signal，忽略 manager signal | 特性检测通过但 abort 仍不传播，等于用一个假实现掩盖问题 |
| 让业务侧自己合并 signal | `LoadingManager.abort()` 是 three 的公开 API，要求业务改 three 内部行为不现实 |
| 同时实现 `AbortSignal.timeout()` / `abort()` | 没有消费方，扩大 shim 表面积与测试成本 |

## 验证方式

- `tests/polyfills.test.ts`：`MiniAbortSignal.any([])` 永不 abort；任一输入已 abort 时立即继承 `reason` 且不触碰其它输入；任一输入后续 abort 时同步传播、只派发一次，并清理全部输入的监听（模拟 `LoadingManager` / `FileLoader` 的合并形态）。
- 业务侧 T18b：`LoadingManager.abort()` 后 `load=0 error=1 abort=true`，开发者工具与 Android 真机（`23127PN0CC` / 基础库 `3.18.2` / `three@0.187.0`）通过。
- `runtime.dispose()` 时有在途 `readFile`：Promise 正常结算，无崩溃、无 unhandled rejection。
