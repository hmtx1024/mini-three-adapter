/** WeChat Mini Game (小游戏) platform binding. */
import type { Capabilities, ContextType, Disposer, Rect, TouchLikeEvent } from '../types';
import type { PlatformBinding } from '../core/platform';
import { createRuntime, type MiniThreeRuntime, type RuntimeOptions } from '../core/runtime';
import { detectCapabilities } from '../core/capabilities';
import { createDiagnostics, type Diagnostics } from '../core/diagnostics';
import {
  createNow,
  createOffscreenCanvasRaw,
  createRafPair,
  createWechatImageFactory,
  probeContext,
  rectFromWindowInfo,
  watchWxTouch,
  watchWxVisibility,
} from './wechat-common';
import { resolveWx, type WxCanvas, type WxImage, type WxLike } from './wx-types';

export interface WeChatGameOptions {
  /** Inject a `wx` mock (tests / non-WeChat hosts). */
  wx?: WxLike;
  /**
   * Reuse an existing on-screen canvas. If omitted, the adapter checks
   * `GameGlobal.screencanvas`, `globalThis.canvas` (weapp-adapter) and finally
   * calls `wx.createCanvas()` exactly once.
   */
  canvas?: WxCanvas;
  capabilities?: Partial<Capabilities>;
  diagnostics?: Diagnostics;
  /** Call wx.setPreferredFramesPerSecond(fps) when supported. */
  preferredFps?: number;
  /**
   * Replace how raw host images are acquired (default `wx.createImage()` →
   * `OffscreenCanvas.createImage()`). The event bridge, `src` handling and
   * fallbacks are applied in place to whatever this returns, so it must be the
   * host's own image object (no wrappers / clones — ADR-0004). Escape hatch for
   * hosts whose image creation semantics differ; errors are not swallowed.
   */
  createImage?: () => WxImage;
}

let cachedScreenCanvas: WxCanvas | null = null;

/** Resolve (and memoize) the single on-screen canvas. */
export function getScreenCanvas(wx: WxLike, supplied?: WxCanvas): WxCanvas {
  if (supplied) return supplied;
  if (cachedScreenCanvas) return cachedScreenCanvas;
  const host = globalThis as unknown as Record<string, unknown>;
  const gameGlobal = host.GameGlobal as Record<string, unknown> | undefined;
  const existing = (gameGlobal?.screencanvas ?? host.canvas) as WxCanvas | undefined;
  if (existing && typeof existing.getContext === 'function') {
    cachedScreenCanvas = existing;
    return existing;
  }
  if (typeof wx.createCanvas !== 'function') {
    throw new Error('[mini-three-adapter] wx.createCanvas is missing: this is not a WeChat Mini Game runtime');
  }
  cachedScreenCanvas = wx.createCanvas();
  return cachedScreenCanvas;
}

/** Only for tests: forget the memoized screen canvas. */
export function resetScreenCanvasCache(): void {
  cachedScreenCanvas = null;
}

/**
 * Every object that may be the on-screen canvas on this device.
 *
 * It is NOT enough to compare against the canvas in use: a host that seeds
 * `GameGlobal.screencanvas` and *also* passes `canvas` explicitly makes the
 * `supplied` path skip the memo, so the seeded canvas stays unknown to the
 * probe — and that is exactly the object `createCanvas()` hands back. Collect
 * all four sources so the identity guard cannot be fooled by the entry point
 * (ADR-0008).
 */
function screenCanvasCandidates(supplied?: WxCanvas): WxCanvas[] {
  const host = globalThis as unknown as Record<string, unknown>;
  const gameGlobal = host.GameGlobal as Record<string, unknown> | undefined;
  const sources: unknown[] = [supplied, cachedScreenCanvas, gameGlobal?.screencanvas, host.canvas];
  const candidates: WxCanvas[] = [];
  for (const source of sources) {
    if (!source) continue;
    const canvas = source as WxCanvas;
    if (typeof canvas.getContext !== 'function') continue;
    if (!candidates.includes(canvas)) candidates.push(canvas);
  }
  return candidates;
}

export function createWeChatGameBinding(options: WeChatGameOptions = {}): PlatformBinding {
  const wx = resolveWx(options.wx);
  const diagnostics = options.diagnostics ?? createDiagnostics('warn');
  const rawCanvas = getScreenCanvas(wx, options.canvas);
  // The on-screen canvas is already resolved above, so a second createCanvas()
  // is *usually* off-screen. The exception is a host that seeded the canvas:
  // then the first call was never consumed and can still hand the screen canvas
  // back. Passing every candidate lets `probeContext` refuse those objects by
  // identity instead of creating and immediately losing their context.
  const reservedCanvases = screenCanvasCandidates(rawCanvas);
  const capabilities = detectCapabilities(wx, 'wechat-game', {
    overrides: options.capabilities,
    diagnostics,
    probeContext: (type) =>
      probeContext(wx, type, { allowCanvasFallback: true, reservedCanvases }),
  });
  const imageFactory = createWechatImageFactory(wx, diagnostics, { createImage: options.createImage });
  const raf = createRafPair(wx, rawCanvas);
  const now = createNow(wx);

  if (options.preferredFps && typeof wx.setPreferredFramesPerSecond === 'function') {
    wx.setPreferredFramesPerSecond(options.preferredFps);
  }

  const getCanvasRect = (): Rect => rectFromWindowInfo(wx);

  return {
    kind: 'wechat-game',
    wx,
    rawCanvas,
    capabilities,
    imageFactory,
    getCanvasRect,
    createOffscreenCanvas: (width: number, height: number, type: ContextType) =>
      createOffscreenCanvasRaw(wx, width, height, type, diagnostics, reservedCanvases),
    watchTouch: (handler: (event: TouchLikeEvent) => void): Disposer => watchWxTouch(wx, handler),
    watchVisibility: (handler) => watchWxVisibility(wx, handler),
    requestAnimationFrame: raf.request,
    cancelAnimationFrame: raf.cancel,
    now,
    dispose: () => {
      // The on-screen canvas belongs to the game; never destroy it here.
      diagnostics.debug('wechat-game binding disposed');
    },
  };
}

export type WeChatGameRuntimeOptions = WeChatGameOptions & RuntimeOptions;

/** One-line bootstrap for mini games. */
export function createWeChatGameRuntime(
  options: WeChatGameRuntimeOptions = {},
): Promise<MiniThreeRuntime> {
  // One Diagnostics for the binding (capability probe, image bridge) and the
  // runtime, so `logLevel` / `reporter` apply to every warning.
  const diagnostics = options.diagnostics ?? createDiagnostics(options.logLevel ?? 'warn', options.reporter);
  return createRuntime(() => createWeChatGameBinding({ ...options, diagnostics }), { ...options, diagnostics });
}
