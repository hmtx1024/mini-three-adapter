import { describe, expect, it, vi } from 'vitest';
import {
  MiniEvent,
  MiniEventTarget,
  MiniPointerEvent,
  patchEventTarget,
} from '../src/polyfills/event';
import { MiniBlob, MiniURL, bytesToBase64, base64ToBytes, resolveUrl } from '../src/polyfills/blob-url';
import { atob, btoa, MiniTextEncoder, MiniTextDecoder } from '../src/polyfills/text-encoding';
import {
  MiniAbortController,
  MiniAbortSignal,
  MiniHeaders,
  MiniRequest,
  MiniResponse,
  MiniXMLHttpRequest,
  createFetch,
  createXMLHttpRequestFactory,
} from '../src/polyfills/network';

describe('event system', () => {
  it('supports add/remove/dispatch and once', () => {
    const target = new MiniEventTarget();
    const calls: string[] = [];
    const once = (): void => { calls.push('once'); };
    const always = (): void => { calls.push('always'); };
    target.addEventListener('tick', once, { once: true });
    target.addEventListener('tick', always);
    target.dispatchEvent(new MiniEvent('tick'));
    target.dispatchEvent(new MiniEvent('tick'));
    expect(calls).toEqual(['once', 'always', 'always']);
    target.removeEventListener('tick', always);
    target.dispatchEvent(new MiniEvent('tick'));
    expect(calls).toHaveLength(3);
    target.dispatchEvent(new MiniEvent('tick'));
    expect(calls).toHaveLength(3);
  });

  it('patches EventTarget onto an existing object without changing identity', () => {
    const raw = { id: 7 };
    const patched = patchEventTarget(raw);
    expect(patched).toBe(raw);
    let seen = 0;
    patched.addEventListener('x', () => { seen++; });
    patched.dispatchEvent(new MiniEvent('x'));
    expect(seen).toBe(1);
  });

  it('PointerEvent carries coordinates and buttons', () => {
    const ev = new MiniPointerEvent('pointerdown', { pointerId: 3, clientX: 12, clientY: 34, buttons: 1 });
    expect(ev.pointerId).toBe(3);
    expect(ev.clientX).toBe(12);
    expect(ev.buttons).toBe(1);
    expect(ev.pointerType).toBe('touch');
  });

  it('ignores a duplicate registration of the same listener, like the DOM', () => {
    const target = new MiniEventTarget();
    const listener = vi.fn();
    target.addEventListener('tick', listener);
    target.addEventListener('tick', listener);
    // A different phase is a different registration.
    target.addEventListener('tick', listener, { capture: true });
    target.dispatchEvent(new MiniEvent('tick'));
    expect(listener).toHaveBeenCalledTimes(2);

    target.removeEventListener('tick', listener);
    target.dispatchEvent(new MiniEvent('tick'));
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe('blob + url', () => {
  it('round-trips base64', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 255, 128]);
    expect(Array.from(base64ToBytes(bytesToBase64(bytes)))).toEqual(Array.from(bytes));
  });

  it('returns a data: URI directly from createObjectURL (no registry)', () => {
    const blob = new MiniBlob(['hello'], { type: 'text/plain' });
    const url = MiniURL.createObjectURL(blob);
    // The host image loader reads the string itself — no registry handle, so
    // the value must already be loadable.
    expect(url).toBe('data:text/plain;base64,aGVsbG8=');
    expect(MiniURL.resolveObjectURL(url)).toBeNull();
    // revoke is a harmless no-op: there is nothing to free or invalidate.
    MiniURL.revokeObjectURL(url);
    expect(MiniURL.resolveObjectURL(url)).toBeNull();
  });

  it('resolves relative URLs', () => {
    expect(resolveUrl('b.glb', 'https://cdn.example.com/models/a.glb')).toBe('https://cdn.example.com/models/b.glb');
    expect(resolveUrl('../tex.png', 'https://cdn.example.com/models/a.glb')).toBe('https://cdn.example.com/tex.png');
    expect(resolveUrl('data:image/png;base64,AA', 'https://x.com/')).toBe('data:image/png;base64,AA');
  });

  it('parses URL parts', () => {
    const u = new MiniURL('https://x.com:8080/a/b?c=1#frag');
    expect(u.hostname).toBe('x.com');
    expect(u.port).toBe('8080');
    expect(u.pathname).toBe('/a/b');
    expect(u.searchParams.get('c')).toBe('1');
  });
});

describe('text encoding', () => {
  it('atob / btoa round-trip', () => {
    expect(atob(btoa('hello'))).toBe('hello');
  });

  it('TextEncoder / TextDecoder handle CJK', () => {
    const encoded = new MiniTextEncoder().encode('小游戏 three.js 🚀');
    expect(new MiniTextDecoder().decode(encoded)).toBe('小游戏 three.js 🚀');
  });
});

describe('network', () => {
  it('fetch returns an ArrayBuffer-backed response', async () => {
    const wx = {
      request: (options: { success?: (r: unknown) => void }): object => {
        options.success?.({ statusCode: 200, data: new Uint8Array([1, 2, 3]).buffer, header: {} });
        return {};
      },
    };
    const response = await createFetch(wx as never)('https://example.com/a.bin');
    expect(response.ok).toBe(true);
    expect((await response.arrayBuffer()).byteLength).toBe(3);
  });

  it('AbortController dispatches once', () => {
    const controller = new MiniAbortController();
    let count = 0;
    controller.signal.addEventListener('abort', () => { count++; });
    controller.abort();
    controller.abort();
    expect(controller.signal.aborted).toBe(true);
    expect(count).toBe(1);
  });

  it('AbortSignal.any() stays pending for an empty list', () => {
    const signal = MiniAbortSignal.any([]);
    let aborts = 0;
    signal.addEventListener('abort', () => { aborts++; });
    expect(signal.aborted).toBe(false);
    expect(aborts).toBe(0);
  });

  it('AbortSignal.any() adopts the reason of a signal that is already aborted', () => {
    const done = new MiniAbortController();
    const pending = new MiniAbortController();
    const reason = new Error('stop');
    done.abort(reason);
    let pendingListeners = 0;
    pending.signal.addEventListener('abort', () => { pendingListeners++; });

    const signal = MiniAbortSignal.any([done.signal, pending.signal]);
    expect(signal.aborted).toBe(true);
    expect(signal.reason).toBe(reason);
    expect(pendingListeners).toBe(0);
  });

  it('AbortSignal.any() mirrors FileLoader + LoadingManager cancellation', () => {
    interface FakeSignal {
      aborted: boolean;
      reason: unknown;
      listeners: number;
      addEventListener(type: string, listener: () => void): void;
      removeEventListener(type: string, listener: () => void): void;
      abort(reason?: unknown): void;
    }
    const fake = (): FakeSignal => {
      let listener: (() => void) | undefined;
      const signal: FakeSignal = {
        aborted: false,
        reason: undefined,
        get listeners(): number { return listener === undefined ? 0 : 1; },
        addEventListener(type, next): void {
          if (type === 'abort') listener = next;
        },
        removeEventListener(type, next): void {
          if (type === 'abort' && listener === next) listener = undefined;
        },
        abort(reason?: unknown): void {
          if (signal.aborted) return;
          signal.aborted = true;
          signal.reason = reason;
          listener?.();
        },
      };
      return signal;
    };

    const loader = fake();
    const manager = fake();
    const signal = MiniAbortSignal.any([loader, manager]);
    let aborts = 0;
    signal.addEventListener('abort', () => { aborts++; });

    const reason = new Error('LoadingManager.abort');
    manager.abort(reason);
    expect(signal.aborted).toBe(true);
    expect(signal.reason).toBe(reason);
    expect(aborts).toBe(1);
    // Both inputs, including the one that fired, are detached.
    expect(loader.listeners).toBe(0);
    expect(manager.listeners).toBe(0);

    loader.abort();
    expect(aborts).toBe(1);
  });

  it('keeps a text XHR response intact for non-ASCII payloads', () => {
    const wx = {
      request: (options: { success?: (r: unknown) => void }): object => {
        options.success?.({ statusCode: 200, data: '小游戏 three.js', header: {} });
        return {};
      },
    };
    const XHR = createXMLHttpRequestFactory(wx as never);
    // The factory's declared type is the base class, whose constructor takes
    // `wx`; the returned subclass binds it already.
    const xhr = new (XHR as unknown as new () => InstanceType<typeof XHR>)();
    xhr.open('GET', 'https://example.com/a.json');
    xhr.send();
    expect(xhr.responseText).toBe('小游戏 three.js');
    expect(xhr.response).toBe('小游戏 three.js');
  });
});

describe('fetch api shims', () => {
  interface RecordedRequest {
    url: string;
    method?: string;
    header?: Record<string, string>;
    data?: unknown;
    responseType?: string;
    success?: (result: { statusCode: number; data: unknown; header?: Record<string, string> }) => void;
  }

  function recordingWx(): { wx: { request: (options: RecordedRequest) => object }; calls: RecordedRequest[] } {
    const calls: RecordedRequest[] = [];
    return {
      calls,
      wx: {
        request: (options: RecordedRequest): object => {
          calls.push(options);
          options.success?.({
            statusCode: 200,
            data: new Uint8Array([1, 2, 3]).buffer,
            header: { 'content-type': 'application/octet-stream' },
          });
          return {};
        },
      },
    };
  }

  it('hands three FileLoader a Request fetch() understands', async () => {
    const { wx, calls } = recordingWx();
    // three r187 FileLoader: `new Request(url, { headers: new Headers(...) })` → `fetch(req)`.
    const request = new MiniRequest('assets/a.glb', {
      headers: new MiniHeaders({ 'X-A': 'b' }),
      signal: new MiniAbortController().signal,
    });
    const response = await createFetch(wx as never)(request);

    expect(request.method).toBe('GET');
    expect(request.headers.get('x-a')).toBe('b');
    expect(calls[0]).toMatchObject({
      url: 'assets/a.glb',
      method: 'GET',
      header: { 'X-A': 'b' },
      responseType: 'arraybuffer',
    });
    expect(response.status).toBe(200);
    expect(response.ok).toBe(true);
    // No stream body: three falls back to the readers below.
    expect(response.body).toBeUndefined();
    expect(response.headers.get('Content-Type')).toBe('application/octet-stream');
    expect((await response.arrayBuffer()).byteLength).toBe(3);
  });

  it('upper-cases the method and refuses an already aborted request', async () => {
    const { wx, calls } = recordingWx();
    const fetch = createFetch(wx as never);
    await fetch(new MiniRequest('https://example.com/a', { method: 'post' }));
    expect(calls[0]?.method).toBe('POST');

    const controller = new MiniAbortController();
    controller.abort();
    await expect(
      fetch(new MiniRequest('https://example.com/b', { signal: controller.signal })),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toHaveLength(1);
  });

  it('accepts header records, entry pairs and another MiniHeaders', async () => {
    const { wx, calls } = recordingWx();
    await createFetch(wx as never)('https://example.com/a', { headers: [['X-A', 'b']] });
    expect(calls[0]?.header).toEqual({ 'X-A': 'b' });

    const fromPairs = new MiniHeaders([['X-A', 'b'], ['X-C', 'd']]);
    const fromHeaders = new MiniHeaders(fromPairs);
    expect(fromHeaders.get('x-a')).toBe('b');
    expect(fromHeaders.get('X-C')).toBe('d');
    expect(Array.from(fromHeaders)).toEqual([['X-A', 'b'], ['X-C', 'd']]);
    expect(fromHeaders.has('x-c')).toBe(true);
    fromHeaders.delete('X-A');
    expect(fromHeaders.get('x-a')).toBeNull();
  });

  it('reads a Response body as text / json / blob and clones it', async () => {
    const response = new MiniResponse('{"a":"小游戏"}', {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
    const clone = response.clone();
    expect(await response.json()).toEqual({ a: '小游戏' });
    expect(await clone.text()).toBe('{"a":"小游戏"}');
    expect((await response.blob()).type).toBe('application/json');
    expect(response.bodyUsed).toBe(true);
  });
});

describe('local file fetch', () => {
  interface ReadCall {
    filePath: string;
    success?: (result: { data: string | ArrayBuffer }) => void;
    fail?: (error: unknown) => void;
  }

  interface FakeWx {
    request: (options: {
      url: string;
      success?: (result: { statusCode: number; data: unknown; header?: Record<string, string> }) => void;
    }) => object;
    getFileSystemManager: () => { readFile: (options: ReadCall) => void };
  }

  /** A wx whose file system manager serves `files` and whose request records URLs. */
  function localWx(
    files: Record<string, string | ArrayBuffer> = {},
    missing: unknown = { errMsg: 'readFile:fail file not found', errno: 1300002 },
  ): {
    wx: FakeWx;
    reads: string[];
    requests: string[];
  } {
    const reads: string[] = [];
    const requests: string[] = [];
    return {
      reads,
      requests,
      wx: {
        request: (options) => {
          requests.push(options.url);
          options.success?.({ statusCode: 200, data: new ArrayBuffer(1), header: {} });
          return {};
        },
        getFileSystemManager: () => ({
          readFile: (options) => {
            reads.push(options.filePath);
            const data = files[options.filePath];
            if (data === undefined) {
              options.fail?.(missing);
              return;
            }
            options.success?.({ data });
          },
        }),
      },
    };
  }

  const bin = (...values: number[]): ArrayBuffer => new Uint8Array(values).buffer as ArrayBuffer;
  const tick = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });
  const newXhr = (wx: FakeWx, options?: { localFiles?: boolean }): MiniXMLHttpRequest => {
    const XHR = createXMLHttpRequestFactory(wx as never, options);
    return new (XHR as unknown as new () => MiniXMLHttpRequest)();
  };

  it('reads a package file through the file system manager when opted in', async () => {
    const { wx, reads, requests } = localWx({ 'assets/a.glb': bin(1, 2, 3) });
    const response = await createFetch(wx as never, { localFiles: true })('assets/a.glb');

    expect(reads).toEqual(['assets/a.glb']);
    expect(requests).toEqual([]);
    expect(response.status).toBe(200);
    expect(response.statusText).toBe('OK');
    expect(response.url).toBe('assets/a.glb');
    expect(response.headers.get('content-type')).toBe('model/gltf-binary');
    expect(response.headers.get('content-length')).toBe('3');
    expect(Array.from(new Uint8Array(await response.arrayBuffer()))).toEqual([1, 2, 3]);
  });

  it('keeps every URL on wx.request by default', async () => {
    const { wx, reads, requests } = localWx({ 'assets/a.glb': bin(1) });
    await createFetch(wx as never)('assets/a.glb');
    expect(requests).toEqual(['assets/a.glb']);
    expect(reads).toEqual([]);
  });

  it('routes only file-system URLs to the file system manager', async () => {
    const local: Array<[string, string]> = [
      ['assets/a.glb', 'assets/a.glb'],
      ['/assets/a.glb', '/assets/a.glb'],
      ['./assets/a.glb', 'assets/a.glb'],
      ['assets//a.glb', 'assets/a.glb'],
      ['assets/my%20model.glb', 'assets/my model.glb'],
      ['assets/a.glb?v=1#x', 'assets/a.glb'],
      ['wxfile://usr/a.glb', 'wxfile://usr/a.glb'],
      ['http://usr/a.glb', 'http://usr/a.glb'],
      ['http://tmp_abc/a.glb', 'http://tmp_abc/a.glb'],
    ];
    const network = [
      'https://example.com/a.glb',
      'http://example.com/a.glb',
      '//example.com/a.glb',
      'data:application/octet-stream;base64,AA',
      'blob:mini-three',
      'http://usr.example.com/a.glb',
    ];
    const { wx, reads, requests } = localWx();
    const fetch = createFetch(wx as never, { localFiles: true });
    // The file map is empty, so every local read rejects: only the route matters.
    for (const [url] of local) await expect(fetch(url)).rejects.toThrow('local file read failed');
    for (const url of network) await fetch(url);

    expect(reads).toEqual(local.map(([, path]) => path));
    expect(requests).toEqual(network);
  });

  it('prepends localFiles.base to relative paths only', async () => {
    const { wx, reads } = localWx();
    const fetch = createFetch(wx as never, { localFiles: { base: 'wxfile://usr/' } });
    for (const url of ['a.glb', 'models/a.glb', '/pkg/a.glb']) {
      await expect(fetch(url)).rejects.toThrow('local file read failed');
    }
    expect(reads).toEqual(['wxfile://usr/a.glb', 'wxfile://usr/models/a.glb', '/pkg/a.glb']);
  });

  it('rejects ".." paths and never falls back to wx.request', async () => {
    const { wx, reads, requests } = localWx();
    const fetch = createFetch(wx as never, { localFiles: true });
    await expect(fetch('../a.glb')).rejects.toThrow('does not resolve');
    await expect(fetch('assets/../a.glb')).rejects.toThrow('does not resolve');
    expect(reads).toEqual([]);
    expect(requests).toEqual([]);
  });

  it('maps a missing file to a rejected promise that names the path', async () => {
    const { wx, requests } = localWx();
    const error = await createFetch(wx as never, { localFiles: true })('assets/missing.glb')
      .then(() => null, (reason: unknown) => reason as Error);
    expect(error?.message).toContain('local file read failed: assets/missing.glb');
    expect(error?.message).toContain('code package paths start at the project root');
    expect(requests).toEqual([]);
  });

  it('adds the not-found hint when the host omits errno', async () => {
    // The devtools report a missing package file as `{ errMsg }` only.
    const { wx } = localWx({}, { errMsg: 'readFile:fail assets/missing.glb not found' });
    const error = await createFetch(wx as never, { localFiles: true })('assets/missing.glb')
      .then(() => null, (reason: unknown) => reason as Error);
    expect(error?.message).toContain('readFile:fail assets/missing.glb not found');
    expect(error?.message).toContain('code package paths start at the project root');
  });

  it('keeps the not-found hint when the host passes a string', async () => {
    // Some Android builds pass the raw failure string instead of an object.
    const { wx } = localWx({}, 'readFile:fail no such file "assets/missing.glb"');
    const error = await createFetch(wx as never, { localFiles: true })('assets/missing.glb')
      .then(() => null, (reason: unknown) => reason as Error);
    expect(error?.message).toContain('no such file');
    expect(error?.message).toContain('code package paths start at the project root');
  });

  it('does not claim not-found for an unrelated read error', async () => {
    const { wx } = localWx({}, { errMsg: 'readFile:fail permission denied' });
    const error = await createFetch(wx as never, { localFiles: true })('assets/a.glb')
      .then(() => null, (reason: unknown) => reason as Error);
    expect(error?.message).toContain('permission denied');
    expect(error?.message).not.toContain('code package paths start at the project root');
  });

  it('refuses anything but GET', async () => {
    const { wx, reads } = localWx({ 'a.glb': bin(1) });
    const fetch = createFetch(wx as never, { localFiles: true });
    await expect(fetch('a.glb', { method: 'post' })).rejects.toBeInstanceOf(TypeError);
    await expect(fetch(new MiniRequest('a.glb', { method: 'PUT' }))).rejects.toBeInstanceOf(TypeError);
    expect(reads).toEqual([]);
  });

  it('honours an aborted signal before and during the read', async () => {
    const { wx, reads } = localWx({ 'a.glb': bin(1) });
    const fetch = createFetch(wx as never, { localFiles: true });
    const aborted = new MiniAbortController();
    aborted.abort();
    await expect(fetch('a.glb', { signal: aborted.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(reads).toEqual([]);

    // The host answers only when released; an abort first must win.
    let release: (() => void) | undefined;
    const slow = {
      request: wx.request,
      getFileSystemManager: () => ({
        readFile: (options: ReadCall) => { release = () => options.success?.({ data: bin(7) }); },
      }),
    };
    const controller = new MiniAbortController();
    const pending = createFetch(slow as never, { localFiles: true })('a.glb', { signal: controller.signal });
    controller.abort();
    release?.();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('accepts a MiniRequest and decodes text bodies', async () => {
    const { wx, reads } = localWx({ 'assets/a.json': '{"a":"小游戏"}' });
    const response = await createFetch(wx as never, { localFiles: true })(new MiniRequest('assets/a.json'));
    expect(reads).toEqual(['assets/a.json']);
    expect(response.headers.get('content-type')).toBe('application/json');
    expect(await response.json()).toEqual({ a: '小游戏' });
  });

  it('keeps the old route when the host has no file system manager', async () => {
    const { wx, requests } = localWx();
    await createFetch({ request: wx.request } as never, { localFiles: true })('assets/a.glb');
    expect(requests).toEqual(['assets/a.glb']);
  });

  it('reads local files through XMLHttpRequest as text and as ArrayBuffer', async () => {
    const { wx, reads, requests } = localWx({
      'assets/a.json': '{"a":"小游戏"}',
      'assets/a.bin': bin(1, 2, 3),
    });
    const text = newXhr(wx, { localFiles: true });
    text.open('GET', 'assets/a.json');
    text.send();
    await tick();
    expect(text.status).toBe(200);
    expect(text.readyState).toBe(4);
    expect(text.responseText).toBe('{"a":"小游戏"}');
    expect(text.response).toBe('{"a":"小游戏"}');

    const binary = newXhr(wx, { localFiles: true });
    binary.responseType = 'arraybuffer';
    binary.open('GET', 'assets/a.bin');
    binary.send();
    await tick();
    expect(binary.response).toBeInstanceOf(ArrayBuffer);
    expect((binary.response as ArrayBuffer).byteLength).toBe(3);
    expect(binary.responseText).toBe('');

    expect(reads).toEqual(['assets/a.json', 'assets/a.bin']);
    expect(requests).toEqual([]);
  });

  it('reports a failed local XHR read through onerror', async () => {
    const { wx } = localWx();
    const xhr = newXhr(wx, { localFiles: true });
    const errors: Array<{ message?: string; error?: Error }> = [];
    xhr.onerror = (event) => { errors.push(event as { message?: string; error?: Error }); };
    xhr.open('GET', 'assets/missing.glb');
    xhr.send();
    await tick();
    expect(xhr.status).toBe(0);
    expect(xhr.readyState).toBe(4);
    // The inline handler receives the event, not the bare Error: keep both the
    // message and the error reachable for handlers written against either shape.
    expect(errors[0]?.message).toContain('local file read failed');
    expect(errors[0]?.error).toBeInstanceOf(Error);
  });

  it('refuses a non-GET local XHR', async () => {
    const { wx, reads } = localWx({ 'a.glb': bin(1) });
    const xhr = newXhr(wx, { localFiles: true });
    const errors: Array<{ message?: string }> = [];
    xhr.onerror = (event) => { errors.push(event as { message?: string }); };
    xhr.open('POST', 'a.glb');
    xhr.send();
    await tick();
    expect(errors[0]?.message).toContain('only supports GET');
    expect(reads).toEqual([]);
  });

  it('fires inline and listener load exactly once', async () => {
    const { wx } = localWx({ 'a.glb': bin(1) });
    const xhr = newXhr(wx, { localFiles: true });
    let inlineLoads = 0;
    let listenerLoads = 0;
    let progress = 0;
    xhr.onload = () => { inlineLoads++; };
    xhr.addEventListener('load', () => { listenerLoads++; });
    xhr.addEventListener('progress', () => { progress++; });
    xhr.open('GET', 'a.glb');
    xhr.send();
    await tick();
    expect(inlineLoads).toBe(1);
    expect(listenerLoads).toBe(1);
    expect(progress).toBe(1);
  });

  it('fires inline and listener error exactly once', async () => {
    const { wx } = localWx();
    const xhr = newXhr(wx, { localFiles: true });
    let inlineErrors = 0;
    let listenerErrors = 0;
    xhr.onerror = (event) => {
      inlineErrors++;
      expect((event as { message?: string }).message).toContain('local file read failed');
    };
    xhr.addEventListener('error', () => { listenerErrors++; });
    xhr.open('GET', 'assets/missing.glb');
    xhr.send();
    await tick();
    expect(inlineErrors).toBe(1);
    expect(listenerErrors).toBe(1);
  });

  it('does not fire load after abort(), and aborts exactly once', async () => {
    const { wx } = localWx({ 'a.glb': bin(1) });
    const xhr = newXhr(wx, { localFiles: true });
    let loads = 0;
    let inlineAborts = 0;
    let listenerAborts = 0;
    xhr.onload = () => { loads++; };
    xhr.onabort = () => { inlineAborts++; };
    xhr.addEventListener('abort', () => { listenerAborts++; });
    xhr.open('GET', 'a.glb');
    xhr.send();
    xhr.abort();
    await tick();
    expect(inlineAborts).toBe(1);
    expect(listenerAborts).toBe(1);
    expect(loads).toBe(0);
  });

  it('keeps XHR on wx.request by default', async () => {
    const { wx, reads, requests } = localWx({ 'a.glb': bin(1) });
    const xhr = newXhr(wx);
    xhr.open('GET', 'a.glb');
    xhr.send();
    expect(requests).toEqual(['a.glb']);
    expect(reads).toEqual([]);
  });
});
