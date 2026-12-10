import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createWeChatGameBinding,
  createWeChatGameRuntime,
  resetScreenCanvasCache,
} from '../src/platforms/wechat-game';
import { getActiveScope } from '../src/scope';
import { MiniPointerEvent } from '../src/polyfills/event';
import { createDiagnostics } from '../src/core/diagnostics';
import { createRuntime, type MiniThreeRuntime } from '../src/core/runtime';
import { createMockWx, type MockWx } from './helpers/mock-wx';

let runtime: MiniThreeRuntime | null = null;
let wx: MockWx;

afterEach(() => {
  runtime?.dispose();
  runtime = null;
  resetScreenCanvasCache();
});

async function setup(): Promise<MiniThreeRuntime> {
  wx = createMockWx();
  runtime = await createWeChatGameRuntime({ wx, logLevel: 'silent', capabilities: { webgl2: true } });
  return runtime;
}

describe('mini game runtime', () => {
  it('patches the canvas in place and exposes DOM-ish properties', async () => {
    const r = await setup();
    expect(r.canvas).toBe(wx.__canvases[0]);
    expect(r.canvas.clientWidth).toBe(375);
    expect(r.canvas.clientHeight).toBe(667);
    const rect = r.canvas.getBoundingClientRect();
    expect(rect.width).toBe(375);
    expect(r.canvas.style.width).toBe('375px');
    expect(r.canvas instanceof (r.scope.HTMLCanvasElement as never)).toBe(true);
  });

  it('populates a scoped environment without polluting globalThis', async () => {
    const r = await setup();
    expect(getActiveScope()).toBe(r.scope);
    expect(r.scope.window).toBe(r.scope);
    expect(r.scope.innerWidth).toBe(375);
    expect(r.scope.devicePixelRatio).toBe(2); // capped from 3
    expect(r.scope.document.createElement('canvas')).toBeTruthy();
    expect(r.scope.document.createElement('image')).toBe(wx.__images[0]);
    expect((globalThis as Record<string, unknown>).document).toBeUndefined();
  });

  it('caches WebGL2 context identity and satisfies instanceof', async () => {
    const r = await setup();
    const ctx1 = r.canvas.getContext('webgl2');
    const ctx2 = r.canvas.getContext('webgl2');
    expect(ctx1).toBe(ctx2);
    expect(ctx1 instanceof (r.scope.WebGL2RenderingContext as never)).toBe(true);
  });

  it('bridges wx.onTouchStart into PointerEvents', async () => {
    const r = await setup();
    const events: MiniPointerEvent[] = [];
    r.canvas.addEventListener('pointerdown', (ev: unknown) => { events.push(ev as MiniPointerEvent); });
    wx.__touch.start?.({
      type: 'touchstart',
      changedTouches: [{ identifier: 7, clientX: 40, clientY: 60 }],
      touches: [{ identifier: 7, clientX: 40, clientY: 60 }],
    });
    expect(events).toHaveLength(1);
    expect(events[0]?.pointerId).toBe(7);
    expect(events[0]?.clientX).toBe(40);
    expect(events[0]?.offsetY).toBe(60);
  });

  it('tracks multi-touch and cleans up on touchend', async () => {
    const r = await setup();
    wx.__touch.start?.({ type: 'touchstart', changedTouches: [{ identifier: 1, clientX: 10, clientY: 10 }, { identifier: 2, clientX: 20, clientY: 20 }], touches: [] });
    expect(r.bridge.activePointerCount).toBe(2);
    wx.__touch.end?.({ type: 'touchend', changedTouches: [{ identifier: 1, clientX: 10, clientY: 10 }], touches: [] });
    expect(r.bridge.activePointerCount).toBe(1);
  });

  it('installGlobals is reversible and scoped by default', async () => {
    const r = await setup();
    const restore = r.installGlobals();
    expect((globalThis as Record<string, unknown>).window).toBe(r.scope);
    expect((globalThis as Record<string, unknown>).document).toBe(r.document);
    restore();
    expect((globalThis as Record<string, unknown>).window).toBeUndefined();
  });

  it('emits resize and dispose events, and fully tears down', async () => {
    const r = await setup();
    let resized = 0;
    let disposed = 0;
    r.on('resize', () => { resized++; });
    r.on('dispose', () => { disposed++; });
    wx.__setSize(414, 896);
    for (const listener of wx.__resize) listener();
    expect(resized).toBe(1);
    expect(r.windowInfo.width).toBe(414);
    await r.resize();
    r.dispose();
    expect(disposed).toBe(1);
    expect(r.disposed).toBe(true);
    expect(wx.__touch.start).toBeUndefined();
    runtime = null;
  });

  it('produces a capability report', async () => {
    const r = await setup();
    expect(r.report()).toContain('wechat-game');
    expect(r.report()).toContain('WebGL2');
  });
});

describe('runtime fixes', () => {
  it('refreshes the canvas and pointer rect when the window changes', async () => {
    const r = await setup();
    wx.__setSize(414, 896);
    for (const listener of wx.__resize) listener();
    expect(r.canvas.clientWidth).toBe(414);
    expect(r.canvas.getBoundingClientRect().height).toBe(896);
    expect(r.bridge.getRect().width).toBe(414);
  });

  it('keeps the stale rect when autoResizeRect is off', async () => {
    wx = createMockWx();
    runtime = await createWeChatGameRuntime({
      wx,
      logLevel: 'silent',
      capabilities: { webgl2: true },
      autoResizeRect: false,
    });
    wx.__setSize(414, 896);
    for (const listener of wx.__resize) listener();
    expect(runtime.canvas.clientWidth).toBe(375);
  });

  it('emits resize from resize() when only the canvas rect changed', async () => {
    wx = createMockWx();
    const binding = createWeChatGameBinding({
      wx,
      diagnostics: createDiagnostics('silent'),
      capabilities: { webgl2: true },
    });
    let rect = { left: 0, top: 0, width: 375, height: 667, right: 375, bottom: 667 };
    const r = await createRuntime({ ...binding, getCanvasRect: () => rect }, { logLevel: 'silent' });
    runtime = r;
    let resized = 0;
    r.on('resize', () => { resized++; });

    await r.resize();
    expect(resized).toBe(0);

    rect = { left: 10, top: 20, width: 300, height: 400, right: 310, bottom: 420 };
    await r.resize();
    expect(resized).toBe(1);
    expect(r.canvas.getBoundingClientRect()).toMatchObject({ left: 10, top: 20, width: 300, height: 400 });
    expect(r.bridge.getRect().top).toBe(20);
  });

  it('lets createRuntime override the binding capabilities', async () => {
    wx = createMockWx();
    const binding = createWeChatGameBinding({
      wx,
      diagnostics: createDiagnostics('silent'),
      capabilities: { webgl2: true },
    });
    runtime = await createRuntime(binding, { logLevel: 'silent', capabilities: { webgl2: false } });
    expect(runtime.capabilities.webgl2).toBe(false);
    expect(runtime.capabilities.webgl2Source).toBe('override');
    expect(runtime.report()).toContain('WebGL2 / WebGL1     : false');
  });

  it('routes binding-level warnings through the runtime reporter', async () => {
    // No createOffscreenCanvas: the probe cannot answer, so the BINDING warns.
    const bare = createMockWx();
    delete bare.createOffscreenCanvas;
    const messages: string[] = [];
    runtime = await createWeChatGameRuntime({
      wx: bare,
      reporter: (level, message) => { messages.push(`${level}: ${message}`); },
    });
    expect(messages.join('\n')).toContain('WebGL2 could not be probed');
  });

  it('exposes a constructible AudioContext backed by wx.createWebAudioContext', async () => {
    const base = createMockWx();
    const context = { sampleRate: 44100 };
    const createWebAudioContext = vi.fn(() => context);
    runtime = await createWeChatGameRuntime({
      wx: { ...base, createWebAudioContext },
      logLevel: 'silent',
      capabilities: { webgl2: true },
    });
    const AudioContextCtor = runtime.scope.AudioContext as (new () => unknown) & (() => unknown);
    // three's AudioListener does `new AudioContext()`; a plain call must work too.
    expect(new AudioContextCtor()).toBe(context);
    expect(AudioContextCtor()).toBe(context);
    expect(createWebAudioContext).toHaveBeenCalledTimes(2);
  });

  it('mirrors visibility onto the document and dispatches visibilitychange', async () => {
    const r = await setup();
    const seen: string[] = [];
    r.document.addEventListener('visibilitychange', () => { seen.push(String(r.document.visibilityState)); });

    wx.__visibility.hide?.();
    expect(r.document.visibilityState).toBe('hidden');
    expect(r.document.hidden).toBe(true);

    wx.__visibility.show?.();
    expect(r.document.visibilityState).toBe('visible');
    expect(r.document.hidden).toBe(false);
    expect(seen).toEqual(['hidden', 'visible']);
  });

  it('honours defaultContextType for document.createElement("canvas")', async () => {
    const base = createMockWx();
    const types: Array<string | undefined> = [];
    runtime = await createWeChatGameRuntime({
      wx: {
        ...base,
        createOffscreenCanvas: (options = {}) => {
          types.push(options.type);
          return base.createOffscreenCanvas!(options);
        },
      },
      logLevel: 'silent',
      capabilities: { webgl2: true },
      defaultContextType: '2d',
    });
    types.length = 0; // drop the canvases the capability probe created
    runtime.document.createElement('canvas');
    expect(types).toEqual(['2d']);
  });

  it('exposes the Fetch API trio on the scope without touching globalThis', async () => {
    const r = await setup();
    expect(typeof r.scope.Request).toBe('function');
    expect(typeof r.scope.Headers).toBe('function');
    expect(typeof r.scope.Response).toBe('function');
    const native = (globalThis as Record<string, unknown>).Request;
    expect(r.scope.Request).not.toBe(native);
    const restore = r.installGlobals();
    // Not part of GLOBAL_KEYS: an H5 build keeps its native constructors.
    expect((globalThis as Record<string, unknown>).Request).toBe(native);
    restore();
  });

  it('delivers one click per tap and none for a trailing touchend', async () => {
    const r = await setup();
    let clicks = 0;
    r.canvas.addEventListener('click', () => { clicks++; });
    const point = { identifier: 1, clientX: 5, clientY: 5 };

    r.handleTouch({ type: 'tap', changedTouches: [point] });
    expect(clicks).toBe(1);

    // Double tap: the second gesture's touchend lands within 350 ms of the
    // first tap. It used to deliver a click of its own.
    r.handleTouch({ type: 'touchend', changedTouches: [point] });
    expect(clicks).toBe(1);

    r.handleTouch({ type: 'tap', changedTouches: [point] });
    expect(clicks).toBe(2);
  });

  it('disposes the image factory with the runtime', async () => {
    wx = createMockWx();
    const binding = createWeChatGameBinding({
      wx,
      diagnostics: createDiagnostics('silent'),
      capabilities: { webgl2: true },
    });
    const dispose = vi.fn();
    runtime = await createRuntime(
      { ...binding, imageFactory: { ...binding.imageFactory, dispose } },
      { logLevel: 'silent' },
    );
    runtime.dispose();
    expect(dispose).toHaveBeenCalledTimes(1);
  });
});

describe('package file fetch', () => {
  type ScopeFetch = (input: unknown, init?: unknown) => Promise<{ status: number }>;

  it('reads a package file through scope.fetch when fetchLocalFiles is on', async () => {
    wx = createMockWx();
    wx.__files.set('assets/a.glb', new Uint8Array([1, 2, 3]).buffer as ArrayBuffer);
    runtime = await createWeChatGameRuntime({
      wx,
      logLevel: 'silent',
      capabilities: { webgl2: true },
      fetchLocalFiles: true,
    });
    // three's FileLoader shape: `new Request(url, ...)` then `fetch(req)`.
    const Request = runtime.scope.Request as new (url: string) => unknown;
    const response = await (runtime.scope.fetch as ScopeFetch)(new Request('assets/a.glb'));
    expect(response.status).toBe(200);
    expect(wx.__reads).toEqual(['assets/a.glb']);
    expect(wx.__requests).toEqual([]);
  });

  it('keeps wx.request for package paths by default', async () => {
    const r = await setup();
    await (r.scope.fetch as ScopeFetch)('assets/a.glb');
    expect(wx.__reads).toEqual([]);
    expect(wx.__requests).toEqual(['assets/a.glb']);
  });

  it('warns once and keeps the old route when the host has no file system manager', async () => {
    const base = createMockWx();
    delete base.getFileSystemManager;
    const messages: string[] = [];
    runtime = await createWeChatGameRuntime({
      wx: base,
      capabilities: { webgl2: true },
      fetchLocalFiles: true,
      reporter: (level, message) => { messages.push(`${level}: ${message}`); },
    });
    expect(messages.filter((line) => line.includes('fetchLocalFiles'))).toHaveLength(1);
    await (runtime.scope.fetch as ScopeFetch)('assets/a.glb');
    expect(base.__requests).toEqual(['assets/a.glb']);
  });
});
