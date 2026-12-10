import type { WxCanvas, WxImage, WxLike, WxTouchEvent } from '../../src/platforms/wx-types';

export interface TouchHandlers {
  start?: (event: WxTouchEvent) => void;
  move?: (event: WxTouchEvent) => void;
  end?: (event: WxTouchEvent) => void;
  cancel?: (event: WxTouchEvent) => void;
}

export interface MockImage extends WxImage {
  /** Simulate the host finishing a load / failing one, like the real wx loader. */
  __emit(type: 'load' | 'error', payload?: unknown): void;
}

export interface MockWx extends WxLike {
  __touch: TouchHandlers;
  __resize: Set<() => void>;
  __visibility: { show?: () => void; hide?: () => void };
  __images: MockImage[];
  __canvases: WxCanvas[];
  /** Files the simulated file system manager can read, keyed by host path. */
  __files: Map<string, string | ArrayBuffer>;
  /** Paths handed to `readFile`, in order. */
  __reads: string[];
  /** URLs handed to `request`, in order. */
  __requests: string[];
  __setSize(width: number, height: number): void;
}

function fakeContext(canvas: WxCanvas): Record<string, unknown> {
  return {
    canvas,
    getExtension: () => null,
    getParameter: () => 0,
    drawingBufferWidth: canvas.width,
    drawingBufferHeight: canvas.height,
  };
}

function fakeCanvas(width = 300, height = 150): WxCanvas {
  const canvas: WxCanvas = {
    width,
    height,
    getContext(type: string) {
      if (type === '2d' || type === 'webgl' || type === 'webgl2') return fakeContext(canvas);
      return null;
    },
    toDataURL: () => 'data:image/png;base64,AAAA',
    createImage: () => fakeImage(),
  };
  return canvas;
}

/**
 * Real `wx.createImage()` exposes `onload`/`onerror` as accessors that store the
 * callback — that is exactly why redefining them as data properties used to cut
 * the native load event off. The simulator's `src` is an accessor too (the
 * real-device shape is a data property and has its own hosts in
 * tests/image-events.test.ts). The mock mirrors that shape so the bridge is
 * actually exercised.
 */
function fakeImage(): MockImage {
  let load: ((event?: unknown) => void) | null = null;
  let error: ((event?: unknown) => void) | null = null;
  let src = '';
  const img = {
    width: 0,
    height: 0,
    get src() { return src; },
    set src(next: string) { src = next; },
    get onload() { return load; },
    set onload(next: ((event?: unknown) => void) | null) { load = next ?? null; },
    get onerror() { return error; },
    set onerror(next: ((event?: unknown) => void) | null) { error = next ?? null; },
    __emit(type: 'load' | 'error', payload?: unknown) {
      const handler = type === 'load' ? load : error;
      handler?.(payload ?? { type });
    },
  };
  return img as unknown as MockImage;
}

export function createMockWx(): MockWx {
  const touch: TouchHandlers = {};
  const resize = new Set<() => void>();
  const visibility: { show?: () => void; hide?: () => void } = {};
  const images: MockImage[] = [];
  const canvases: WxCanvas[] = [];
  const files = new Map<string, string | ArrayBuffer>();
  const reads: string[] = [];
  const requests: string[] = [];
  let width = 375;
  let height = 667;
  const wx: MockWx = {
    __touch: touch,
    __resize: resize,
    __visibility: visibility,
    __images: images,
    __canvases: canvases,
    __files: files,
    __reads: reads,
    __requests: requests,
    __setSize(w: number, h: number) { width = w; height = h; },
    createCanvas() {
      const c = fakeCanvas();
      canvases.push(c);
      return c;
    },
    createOffscreenCanvas({ width = 1, height = 1 } = {}) {
      const c = fakeCanvas(width, height);
      canvases.push(c);
      return c;
    },
    createImage() {
      const img = fakeImage();
      images.push(img);
      return img;
    },
    getWindowInfo: () => ({ windowWidth: width, windowHeight: height, pixelRatio: 3 }),
    onWindowResize: (listener) => { resize.add(listener as () => void); },
    offWindowResize: (listener) => { resize.delete(listener as () => void); },
    onTouchStart: (listener) => { touch.start = listener; },
    onTouchMove: (listener) => { touch.move = listener; },
    onTouchEnd: (listener) => { touch.end = listener; },
    onTouchCancel: (listener) => { touch.cancel = listener; },
    offTouchStart: () => { touch.start = undefined; },
    offTouchMove: () => { touch.move = undefined; },
    offTouchEnd: () => { touch.end = undefined; },
    offTouchCancel: () => { touch.cancel = undefined; },
    onShow: (listener) => { visibility.show = listener as () => void; },
    onHide: (listener) => { visibility.hide = listener as () => void; },
    offShow: () => { visibility.show = undefined; },
    offHide: () => { visibility.hide = undefined; },
    getPerformance: () => ({ now: () => Date.now() }),
    triggerGC: () => undefined,
    request: (options) => {
      requests.push(options.url);
      options.success?.({ statusCode: 200, data: new ArrayBuffer(8), header: { 'content-type': 'application/octet-stream' } });
      return {};
    },
    // Code package files are read from the project root; an unknown path fails
    // with the host's "no such file or directory" errno.
    getFileSystemManager: () => ({
      readFile: (options) => {
        reads.push(options.filePath);
        const data = files.get(options.filePath);
        if (data === undefined) {
          options.fail?.({ errMsg: 'readFile:fail file not found', errno: 1300002 });
          return;
        }
        options.success?.({ data });
      },
    }),
  };
  return wx;
}
