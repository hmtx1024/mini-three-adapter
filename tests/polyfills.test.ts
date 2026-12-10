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
  MiniHeaders,
  MiniRequest,
  MiniResponse,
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
