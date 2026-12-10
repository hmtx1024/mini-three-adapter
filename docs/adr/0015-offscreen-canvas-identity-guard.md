# ADR-0015 · 离屏画布兜底同样受上屏画布身份守卫保护

- 状态：Accepted（把 [ADR-0008](./0008-probe-fallback-boundary.md) 的身份守卫扩展到 `createOffscreenCanvasRaw`）
- 日期：2026-12-10
- 影响模块：`src/platforms/wechat-common.ts`、`src/platforms/wechat-game.ts`、`src/platforms/wechat-miniprogram.ts`

## 背景

`createOffscreenCanvasRaw` 在没有 `wx.createOffscreenCanvas`（或它抛错）时兜底到 `wx.createCanvas()`，代码注释写的是「首次调用之后一定离屏」。这句话只在**首次调用已被消耗**时成立：宿主预置了 `GameGlobal.screencanvas` 时 `getScreenCanvas()` 直接取用它、根本不会调用 `createCanvas()`，兜底拿回的就是上屏画布本身。

后果与 ADR-0008 描述的一样严重，只是入口不同：`document.createElement('canvas')` 随后在这块上屏画布上 `getContext`，与渲染器抢同一块画布的上下文（或拿到 `null`），症状是黑屏且不报错。`probeContext` 早已有身份守卫，这里是同一类漏洞的另一个入口。

## 决策

1. `createOffscreenCanvasRaw` 增加可选参数 `reservedCanvases`（语义同 `ProbeContextOptions.reservedCanvases`）。`wx.createCanvas()` 的返回值命中任一候选即**抛出可操作错误**，不再把它当离屏画布发出去。
2. 小游戏绑定传候选全集（与探测相同：显式传入的画布、缓存的上屏画布、`GameGlobal.screencanvas`、`globalThis.canvas`）；小程序绑定传选择器查询到的节点。
3. **命中后不再多调一次 `createCanvas()` 去「换一个」**：那会再消耗一次画布额度，而且仍然依赖「第二次一定离屏」这个无法验证的平台假设。

## 理由

- 兜底的价值是「多一块离屏画布」，风险是「整块上屏画布」，与 ADR-0008 的收益判断同构；用「可读报错」换「静默黑屏」是划算的。
- 身份比对是唯一可靠判据，基准集合与探测共用同一套。

## 后果

正面：兜底路径不再可能把上屏画布当离屏画布交出去。

负面 / 风险：

- 这类宿主（预置 `screencanvas` + 无离屏 API）上 `document.createElement('canvas')` 会失败并抛错，而不是静默产出坏画布——失败从「黑屏」变成「可读报错」，且提示升级基础库或显式传 `canvas`；
- 与 ADR-0008 相同的残余风险：某个宿主的上屏画布既不在候选集合里、`createCanvas()` 又把它交回来，守卫仍会漏。

## 被否决的备选方案

| 方案 | 否决理由 |
| --- | --- |
| 命中后再调一次 `createCanvas()` | 多耗一块画布额度，且仍依赖不可验证的平台假设 |
| 只 `warnOnce` 后继续返回 | 把黑屏留给用户，与 ADR-0008 的取舍相悖 |
| 用宽高 / `instanceof` 特征识别上屏画布 | 不是可靠判据 |

## 验证方式

`tests/capabilities.test.ts`：兜底拿到候选画布时抛错；返回非候选画布时照常返回并设置宽高。
