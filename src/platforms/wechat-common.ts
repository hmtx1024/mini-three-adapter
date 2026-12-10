/** Shared WeChat plumbing used by both mini game and mini program bindings. */
import type { ContextType, Disposer, Rect, TouchLikeEvent } from '../types';
import type { WxCanvas, WxLike, WxTouchEvent } from './wx-types';
import { createImageFactory, type ImageFactory, type ImageFactoryOptions } from '../core/image';
import type { Diagnostics } from '../core/diagnostics';

export function createWechatImageFactory(
  wx: WxLike,
  diagnostics?: Diagnostics,
  options?: ImageFactoryOptions,
): ImageFactory {
  return createImageFactory(wx, diagnostics, options);
}

/** rAF comes from the global in mini games, from the canvas node in mini programs. */
export function createRafPair(
  wx: WxLike,
  canvas?: WxCanvas,
): { request(cb: (time: number) => void): number; cancel(id: number): void } {
  const host = globalThis as unknown as {
    requestAnimationFrame?: (cb: (time: number) => void) => number;
    cancelAnimationFrame?: (id: number) => void;
  };
  const canvasRaf = canvas?.requestAnimationFrame?.bind(canvas);
  const canvasCaf = canvas?.cancelAnimationFrame?.bind(canvas);
  const request = canvasRaf ?? host.requestAnimationFrame?.bind(host) ??
    ((cb: (time: number) => void) => setTimeout(() => cb(Date.now()), 16) as unknown as number);
  const cancel = canvasCaf ?? host.cancelAnimationFrame?.bind(host) ??
    ((id: number) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>));
  void wx;
  return { request, cancel };
}

export function createNow(wx: WxLike): () => number {
  const perf = wx.getPerformance?.();
  if (perf && typeof perf.now === 'function') return () => perf.now();
  const host = globalThis as unknown as { performance?: { now(): number } };
  const hostPerf = host.performance;
  if (hostPerf && typeof hostPerf.now === 'function') return () => hostPerf.now();
  const start = Date.now();
  return () => Date.now() - start;
}

/** Subscribe to mini game touch events. Mini programs use WXML bindings instead. */
export function watchWxTouch(wx: WxLike, handler: (event: TouchLikeEvent) => void): Disposer {
  const methods = ['onTouchStart', 'onTouchMove', 'onTouchEnd', 'onTouchCancel'] as const;
  const offs = ['offTouchStart', 'offTouchMove', 'offTouchEnd', 'offTouchCancel'] as const;
  const attached: Array<[string, (event: WxTouchEvent) => void]> = [];
  methods.forEach((name, index) => {
    const attach = wx[name];
    if (typeof attach !== 'function') return;
    const listener = (event: WxTouchEvent): void => handler(event as TouchLikeEvent);
    attach.call(wx, listener);
    attached.push([offs[index] as string, listener]);
  });
  return () => {
    for (const [off, listener] of attached) {
      const fn = (wx as Record<string, unknown>)[off];
      if (typeof fn === 'function') (fn as (l: unknown) => void).call(wx, listener);
    }
  };
}

export function watchWxVisibility(wx: WxLike, handler: (visible: boolean) => void): Disposer {
  const onShow = (): void => handler(true);
  const onHide = (): void => handler(false);
  wx.onShow?.(onShow);
  wx.onHide?.(onHide);
  return () => {
    wx.offShow?.(onShow);
    wx.offHide?.(onHide);
  };
}

export interface ProbeContextOptions {
  /**
   * Allow falling back to a second `wx.createCanvas()` when the offscreen probe
   * answers "no". Only callers that already resolved the on-screen canvas may
   * opt in, and only when `createOffscreenCanvas` exists at all (see ADR-0007
   * and ADR-0008).
   */
  allowCanvasFallback?: boolean;
  /**
   * Every object that could be the on-screen canvas on this device: the canvas
   * in use, the one the host seeded through `GameGlobal.screencanvas`, and
   * `globalThis.canvas` (weapp-adapter style).
   *
   * WeChat returns the *on-screen* canvas from the first `createCanvas()` call.
   * A host that seeded the canvas never consumes that first call, so the
   * fallback below can receive the screen canvas back — or a *different*
   * pre-seeded canvas when the host also passed `canvas` explicitly. Probing
   * any of them creates a context and then destroys it with
   * `WEBGL_lose_context`: a black screen with no error. Identity is the only
   * reliable judgement, so the whole candidate set is passed in.
   */
  reservedCanvases?: readonly (WxCanvas | null | undefined)[];
}

/** Identity check against every known on-screen canvas candidate. */
function isReserved(raw: WxCanvas, reserved: readonly (WxCanvas | null | undefined)[]): boolean {
  for (const candidate of reserved) {
    if (candidate != null && candidate === raw) return true;
  }
  return false;
}

/** Try one canvas; returns `false` when the context is simply unavailable. */
function probeRawContext(raw: WxCanvas, type: ContextType): boolean {
  const ctx = raw.getContext(type);
  if (!ctx) return false;
  // Release GPU resources as soon as possible on constrained devices.
  const lose = (ctx as { getExtension?: (name: string) => { loseContext?: () => void } | null }).getExtension;
  lose?.call(ctx, 'WEBGL_lose_context')?.loseContext?.();
  return true;
}

/**
 * WebGL2 / WebGL1 capability probe.
 *
 * The offscreen canvas is preferred because it has no side effects on the
 * on-screen canvas. But offscreen support is NOT the same capability as
 * on-screen support: a base library can render WebGL2 on the screen canvas while
 * `createOffscreenCanvas` is missing or cannot create a WebGL2 context. So when
 * the offscreen answer is negative and the caller allows it, we ask the real
 * canvas type as well.
 *
 * Returns `undefined` when the host cannot answer — callers must treat that as
 * "unknown", never as "unsupported".
 */
export function probeContext(
  wx: WxLike,
  type: ContextType,
  options: ProbeContextOptions = {},
): boolean | undefined {
  let offscreen: boolean | undefined;
  if (typeof wx.createOffscreenCanvas === 'function') {
    try {
      offscreen = probeRawContext(wx.createOffscreenCanvas({ width: 1, height: 1, type }), type);
    } catch {
      // Some base libraries expose the API but throw for webgl2; keep probing.
      offscreen = undefined;
    }
  }
  if (offscreen === true) return true;
  if (!options.allowCanvasFallback) return offscreen;
  if (typeof wx.createOffscreenCanvas !== 'function') {
    // No offscreen API at all: nothing tells us whether the first
    // `createCanvas()` was already consumed, so the fallback turns into a coin
    // flip whose losing side is a destroyed screen context. Report "unknown"
    // and let the caller infer from the base library version instead.
    return undefined;
  }
  if (typeof wx.createCanvas !== 'function') return undefined;
  try {
    const raw = wx.createCanvas();
    // Identity check, not a heuristic: the screen canvas must never be probed,
    // because probing creates a context and then loses it.
    if (isReserved(raw, options.reservedCanvases ?? [])) return undefined;
    return probeRawContext(raw, type);
  } catch {
    return undefined;
  }
}

export function createOffscreenCanvasRaw(
  wx: WxLike,
  width: number,
  height: number,
  type: ContextType,
  diagnostics?: Diagnostics,
  reservedCanvases: readonly (WxCanvas | null | undefined)[] = [],
): WxCanvas {
  if (typeof wx.createOffscreenCanvas === 'function') {
    try {
      const raw = wx.createOffscreenCanvas({ width, height, type });
      raw.width = width;
      raw.height = height;
      return raw;
    } catch (error) {
      diagnostics?.warn(`createOffscreenCanvas(${type}) failed, falling back to 2d`, error);
    }
  }
  // Last resort for old base libraries: createCanvas() after the first call is
  // guaranteed to be off-screen, but it still counts against the canvas budget.
  if (typeof wx.createCanvas !== 'function') {
    throw new Error('[mini-three-adapter] no canvas creation API available');
  }
  const raw = wx.createCanvas();
  // "After the first call" is only true when that first call was consumed. A
  // host that seeded `GameGlobal.screencanvas` never consumed it, so this
  // fallback can receive the ON-SCREEN canvas back — and a later getContext()
  // on it would take the context away from the renderer (the same hazard
  // ADR-0008 guards for capability probing). Identity is the only reliable
  // judgement, so refuse instead of handing it out as an off-screen canvas.
  if (isReserved(raw, reservedCanvases)) {
    throw new Error(
      '[mini-three-adapter] wx.createOffscreenCanvas is unavailable and wx.createCanvas() handed back the on-screen canvas. ' +
        'Refusing to use it as an off-screen canvas (it would take the render context away from the renderer). ' +
        'Upgrade the base library, or pass an explicit `canvas` so the first createCanvas() call is already consumed.',
    );
  }
  raw.width = width;
  raw.height = height;
  return raw;
}

export function rectFromWindowInfo(wx: WxLike): Rect {
  const info = wx.getWindowInfo?.() ?? wx.getSystemInfoSync?.() ??
    { windowWidth: 0, windowHeight: 0, pixelRatio: 1 };
  return {
    left: 0,
    top: 0,
    width: info.windowWidth,
    height: info.windowHeight,
    right: info.windowWidth,
    bottom: info.windowHeight,
  };
}

export function rectFromSelectorResult(result: {
  width?: number; height?: number; top?: number; left?: number; right?: number; bottom?: number;
}): Rect {
  const width = result.width ?? 0;
  const height = result.height ?? 0;
  const left = result.left ?? 0;
  const top = result.top ?? 0;
  return {
    width, height, left, top,
    right: result.right ?? left + width,
    bottom: result.bottom ?? top + height,
  };
}
