# 架构决策记录（ADR）

每条 ADR 记录一个**难以从代码本身看出原因**的决策。新增或推翻决策时不要删除旧文件，把状态改为 `Superseded by ADR-XXXX` 并写明原因——这是给后续 AI 迭代保留「为什么」的关键。

| 编号 | 决策 | 状态 |
| --- | --- | --- |
| [0001](./0001-scoped-globals.md) | 作用域化的浏览器环境 shim | Accepted |
| [0002](./0002-unified-runtime-lifecycle.md) | 单一 `createRuntime()` / `MiniThreeRuntime` 生命周期 | Accepted |
| [0003](./0003-ast-rewrite.md) | 用 Babel AST 作用域分析重写三方模块全局引用 | Accepted |
| [0004](./0004-in-place-patching.md) | 就地 patch 画布，不改原型、不用 Proxy | Accepted |
| [0005](./0005-webgl2-only.md) | WebGL2 优先，不静默降级到 WebGL1 | Accepted |
| [0006](./0006-zero-three-dependency.md) | 运行时零 `three` 依赖，构建/运行严格隔离 | Accepted |
| [0007](./0007-capability-probe-fallback.md) | 能力探测允许主画布回退，`undefined` 表示「无法探测」 | Accepted（部分被 0008 收紧） |
| [0008](./0008-probe-fallback-boundary.md) | 无离屏 API 不兜底；身份基准取候选上屏画布全集 | Accepted |
| [0009](./0009-placeholder-scope-environment-globals.md) | 占位作用域的环境全局读作 `undefined`，早读改为启动时点名 | Accepted |
| [0010](./0010-native-event-target-boundary.md) | 原生事件目标不做 EventTarget 替换，`patchElement` 改为补缺不覆盖 | Accepted |
| [0011](./0011-host-callback-slot-bridging.md) | 宿主回调槽位的访问器不得遮蔽桥接：getter 非派发期间恒回桥接函数 | Accepted |
| [0012](./0012-host-data-property-boundary.md) | 宿主数据属性不得用 defineProperty 接管：src 按描述符分流 + 事件并行接线 + 有界轮询兜底 | Accepted |
| [0013](./0013-object-url-data-uri.md) | 对象 URL 直接返回 `data:` URI：同步、无注册表、无落盘 | Accepted |
| [0014](./0014-fetch-api-shims.md) | `Request` / `Headers` / `Response` 进作用域（不进 `GLOBAL_KEYS`），`fetch` 接受 Request | Accepted（决策 4 由 0017 取代） |
| [0015](./0015-offscreen-canvas-identity-guard.md) | 离屏画布的 `createCanvas()` 兜底同样受上屏画布身份守卫保护 | Accepted |
| [0016](./0016-local-file-fetch.md) | 非网络 URL 经 `wx.getFileSystemManager().readFile` 读取（`fetchLocalFiles`，opt-in） | Accepted |
| [0017](./0017-abortsignal-any.md) | `MiniAbortSignal.any()` 合并取消信号，`LoadingManager.abort()` 可中断 `FileLoader` | Accepted |

模板（新增 ADR 时复制）：

```markdown
# ADR-NNNN · 标题
- 状态：Proposed | Accepted | Deprecated | Superseded by ADR-XXXX
- 日期：YYYY-MM-DD
- 影响模块：...

## 背景
## 决策
## 理由
## 后果（正面 / 负面 / 风险）
## 被否决的备选方案
## 验证方式
```
