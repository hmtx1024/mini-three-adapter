/**
 * fetch / XMLHttpRequest backed by `wx.request`.
 *
 * three's FileLoader (r152+) does not call `fetch(url)`: it builds
 * `new Request(url, { headers: new Headers(...) })` and calls `fetch(request)`.
 * A mini game has neither `Request` nor `Headers`, so the scope provides the
 * shims below and `fetch` accepts a request-like object as well as a string.
 */
import type { WxLike } from '../platforms/wx-types';
import { MiniBlob } from './blob-url';
import { MiniDOMException, MiniEventTarget, MiniProgressEvent } from './event';
import { MiniTextDecoder, MiniTextEncoder } from './text-encoding';

/** The bits of an AbortSignal `fetch` needs; `MiniAbortSignal` and a host signal both fit. */
export interface MiniAbortSignalLike {
  readonly aborted: boolean;
  addEventListener?(type: string, listener: () => void): void;
}

/** Anything that can seed a header list: a record, a `MiniHeaders`, a host `Headers`, entry pairs. */
export type HeaderSource =
  | Record<string, string>
  | MiniHeaders
  | { forEach(callback: (value: string, key: string) => void): void }
  | Iterable<readonly [string, string]>;

/** Minimal `Headers`. Names are case-insensitive; insertion order is preserved. */
export class MiniHeaders {
  private readonly map = new Map<string, [string, string]>();

  constructor(init?: HeaderSource) {
    if (init === undefined || init === null) return;
    if (init instanceof MiniHeaders) {
      for (const [name, value] of init.map.values()) this.append(name, value);
      return;
    }
    // Arrays have a `forEach` too, but its callback signature is (value, index):
    // handle entry pairs before the `Headers`-shaped branch below.
    if (Array.isArray(init)) {
      for (const entry of init as Array<readonly [string, string]>) this.append(entry[0], entry[1]);
      return;
    }
    const source = init as { forEach?: unknown; [Symbol.iterator]?: unknown };
    if (typeof source.forEach === 'function') {
      (init as { forEach(callback: (value: string, key: string) => void): void })
        .forEach((value, key) => { this.append(key, value); });
      return;
    }
    if (typeof source[Symbol.iterator] === 'function') {
      for (const entry of init as Iterable<readonly [string, string]>) this.append(entry[0], entry[1]);
      return;
    }
    for (const [key, value] of Object.entries(init as Record<string, string>)) this.append(key, value);
  }

  append(name: string, value: string): void {
    const key = String(name).toLowerCase();
    const existing = this.map.get(key);
    if (existing) existing[1] = `${existing[1]}, ${String(value)}`;
    else this.map.set(key, [String(name), String(value)]);
  }

  set(name: string, value: string): void {
    this.map.set(String(name).toLowerCase(), [String(name), String(value)]);
  }

  get(name: string): string | null {
    return this.map.get(String(name).toLowerCase())?.[1] ?? null;
  }

  getAll(name: string): string[] {
    const hit = this.map.get(String(name).toLowerCase());
    return hit ? [hit[1]] : [];
  }

  has(name: string): boolean {
    return this.map.has(String(name).toLowerCase());
  }

  delete(name: string): void {
    this.map.delete(String(name).toLowerCase());
  }

  forEach(callback: (value: string, key: string, parent: MiniHeaders) => void): void {
    for (const [name, value] of this.map.values()) callback(value, name, this);
  }

  *keys(): IterableIterator<string> {
    for (const [name] of this.map.values()) yield name;
  }

  *values(): IterableIterator<string> {
    for (const [, value] of this.map.values()) yield value;
  }

  *entries(): IterableIterator<[string, string]> {
    for (const entry of this.map.values()) yield [entry[0], entry[1]];
  }

  [Symbol.iterator](): IterableIterator<[string, string]> {
    return this.entries();
  }

  /** Plain object form, ready for `wx.request({ header })`. */
  toRecord(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [name, value] of this.map.values()) out[name] = value;
    return out;
  }
}

export interface MiniRequestInit {
  method?: string;
  headers?: HeaderSource;
  body?: unknown;
  signal?: MiniAbortSignalLike;
  credentials?: string;
  mode?: string;
  cache?: string;
  redirect?: string;
  referrer?: string;
  referrerPolicy?: string;
  integrity?: string;
  keepalive?: boolean;
  priority?: string;
}

/**
 * Minimal `Request`. Only the members a loader actually reads are modelled;
 * everything else is stored so `fetch(request)` and `request.clone()` behave.
 */
export class MiniRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: MiniHeaders;
  readonly body: unknown;
  readonly signal: MiniAbortSignalLike | undefined;
  readonly credentials: string;
  readonly mode: string;
  readonly cache: string;
  readonly redirect: string;
  readonly referrer: string;
  readonly referrerPolicy: string;
  readonly integrity: string;
  readonly keepalive: boolean;
  readonly priority: string;
  readonly destination = '';
  bodyUsed = false;

  constructor(input: string | MiniRequest | { url: string }, init: MiniRequestInit = {}) {
    const base: Partial<MiniRequest> | undefined = typeof input === 'string' ? undefined : input;
    this.url = typeof input === 'string' ? input : String(base?.url ?? '');
    this.method = String(init.method ?? base?.method ?? 'GET').toUpperCase();
    this.headers = new MiniHeaders(init.headers ?? base?.headers);
    this.body = init.body !== undefined ? init.body : base?.body;
    this.signal = init.signal ?? base?.signal;
    this.credentials = init.credentials ?? base?.credentials ?? 'same-origin';
    this.mode = init.mode ?? base?.mode ?? 'cors';
    this.cache = init.cache ?? base?.cache ?? 'default';
    this.redirect = init.redirect ?? base?.redirect ?? 'follow';
    this.referrer = init.referrer ?? base?.referrer ?? 'about:client';
    this.referrerPolicy = init.referrerPolicy ?? base?.referrerPolicy ?? '';
    this.integrity = init.integrity ?? base?.integrity ?? '';
    this.keepalive = init.keepalive ?? base?.keepalive ?? false;
    this.priority = init.priority ?? base?.priority ?? 'auto';
  }

  clone(): MiniRequest {
    return new MiniRequest(this);
  }

  async text(): Promise<string> {
    this.bodyUsed = true;
    if (typeof this.body === 'string') return this.body;
    return new MiniTextDecoder().decode(toArrayBuffer(this.body));
  }

  async json<T = unknown>(): Promise<T> {
    return JSON.parse(await this.text()) as T;
  }

  async arrayBuffer(): Promise<ArrayBuffer> {
    this.bodyUsed = true;
    return toArrayBuffer(this.body);
  }

  async blob(): Promise<MiniBlob> {
    this.bodyUsed = true;
    if (this.body instanceof MiniBlob) return this.body;
    return new MiniBlob([new Uint8Array(toArrayBuffer(this.body))], {
      type: this.headers.get('content-type') ?? '',
    });
  }
}

export interface MiniResponseInit {
  status?: number;
  statusText?: string;
  headers?: HeaderSource;
  url?: string;
}

/**
 * Minimal `Response`. There is no stream body: three's FileLoader checks for
 * `response.body.getReader` and falls back to the readers below when it is
 * missing, which is the path a mini game always takes.
 */
export class MiniResponse {
  readonly status: number;
  readonly statusText: string;
  readonly url: string;
  readonly headers: MiniHeaders;
  readonly redirected = false;
  readonly type = 'basic';
  readonly body: undefined = undefined;
  private readonly buffer: ArrayBuffer;
  private used = false;

  constructor(body?: unknown, init: MiniResponseInit = {}) {
    this.status = init.status ?? 200;
    this.statusText = init.statusText ?? '';
    this.url = init.url ?? '';
    this.headers = new MiniHeaders(init.headers);
    this.buffer = toArrayBuffer(body);
  }

  get ok(): boolean {
    return this.status >= 200 && this.status < 300;
  }

  get bodyUsed(): boolean {
    return this.used;
  }

  async arrayBuffer(): Promise<ArrayBuffer> {
    this.used = true;
    return this.buffer.slice(0);
  }

  async text(): Promise<string> {
    this.used = true;
    return new MiniTextDecoder().decode(this.buffer);
  }

  async json<T = unknown>(): Promise<T> {
    this.used = true;
    return JSON.parse(new MiniTextDecoder().decode(this.buffer)) as T;
  }

  async blob(): Promise<MiniBlob> {
    this.used = true;
    return new MiniBlob([new Uint8Array(this.buffer)], {
      type: this.headers.get('content-type') ?? '',
    });
  }

  clone(): MiniResponse {
    return new MiniResponse(this.buffer.slice(0), {
      status: this.status,
      statusText: this.statusText,
      headers: this.headers,
      url: this.url,
    });
  }
}

function toArrayBuffer(data: unknown): ArrayBuffer {
  if (data instanceof ArrayBuffer) return data;
  if (ArrayBuffer.isView(data)) {
    const view = data as ArrayBufferView;
    return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer;
  }
  if (data instanceof MiniBlob) {
    const bytes = data.bytes();
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  }
  if (data === undefined || data === null) return new ArrayBuffer(0);
  // Strings are UTF-8 in the Fetch API; `charCodeAt & 255` would mangle anything non-ASCII.
  const text = typeof data === 'string' ? data : JSON.stringify(data);
  const encoded = new MiniTextEncoder().encode(text);
  return encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength) as ArrayBuffer;
}

/** Normalise any header source into the plain record `wx.request({ header })` wants. */
function toHeaderRecord(source: HeaderSource | undefined): Record<string, string> | undefined {
  if (source === undefined || source === null) return undefined;
  if (source instanceof MiniHeaders) return source.toRecord();
  const out: Record<string, string> = {};
  if (Array.isArray(source)) {
    for (const entry of source as Array<readonly [string, string]>) out[entry[0]] = entry[1];
    return out;
  }
  const maybe = source as { forEach?: unknown; [Symbol.iterator]?: unknown };
  if (typeof maybe.forEach === 'function') {
    (source as { forEach(callback: (value: string, key: string) => void): void })
      .forEach((value, key) => { out[key] = value; });
    return out;
  }
  if (typeof maybe[Symbol.iterator] === 'function') {
    for (const entry of source as Iterable<readonly [string, string]>) out[entry[0]] = entry[1];
    return out;
  }
  return { ...(source as Record<string, string>) };
}

function abortError(): Error {
  return new MiniDOMException('The operation was aborted.', 'AbortError');
}

export type MiniFetchInput = string | MiniRequest | {
  url: string;
  method?: string;
  headers?: HeaderSource;
  body?: unknown;
  signal?: MiniAbortSignalLike;
};

export interface MiniFetchInit {
  method?: string;
  headers?: HeaderSource;
  body?: unknown;
  signal?: MiniAbortSignalLike;
}

export type MiniFetch = (input: MiniFetchInput, init?: MiniFetchInit) => Promise<MiniResponse>;

export function createFetch(wx: WxLike): MiniFetch {
  if (typeof wx.request !== 'function') {
    // Browser / Node fallback for tests and H5 dual builds.
    const native = (globalThis as unknown as Record<string, unknown>).fetch as
      | ((input: unknown, init?: unknown) => Promise<unknown>)
      | undefined;
    if (typeof native === 'function') return (input, init) => native(input, init) as Promise<MiniResponse>;
    return async () => {
      throw new Error('[mini-three-adapter] no wx.request and no native fetch available');
    };
  }
  return (input, init = {}) =>
    new Promise<MiniResponse>((resolve, reject) => {
      const request = typeof input === 'string' ? { url: input } : input;
      const signal = init.signal ?? request.signal;
      if (signal?.aborted) {
        reject(abortError());
        return;
      }
      const url = request.url;
      const task = wx.request?.({
        url,
        // wx.request only accepts upper-case methods; `fetch` normalises them.
        method: String(init.method ?? request.method ?? 'GET').toUpperCase(),
        header: toHeaderRecord(init.headers ?? request.headers),
        data: init.body !== undefined ? init.body : request.body,
        responseType: 'arraybuffer',
        success: (result) => resolve(new MiniResponse(result.data, {
          status: result.statusCode,
          headers: result.header,
          url,
        })),
        fail: (error) => reject(new Error(error.errMsg ?? `wx.request failed: ${url}`)),
      });
      signal?.addEventListener?.('abort', () => task?.abort?.());
    });
}

/** Minimal AbortController, used by three's FileLoader abort support. */
export class MiniAbortSignal extends MiniEventTarget {
  aborted = false;
  reason: unknown = undefined;
  throwIfAborted(): void {
    if (this.aborted) throw this.reason ?? new Error('Aborted');
  }
}

export class MiniAbortController {
  readonly signal = new MiniAbortSignal();
  abort(reason?: unknown): void {
    if (this.signal.aborted) return;
    this.signal.aborted = true;
    this.signal.reason = reason ?? new Error('Aborted');
    this.signal.dispatchEvent({ type: 'abort', target: this.signal });
  }
}

/**
 * Small XMLHttpRequest-compatible class. Modern three.js uses fetch, but many
 * addons (and older three versions) still instantiate XMLHttpRequest directly.
 */
export class MiniXMLHttpRequest extends MiniEventTarget {
  static readonly UNSENT = 0;
  static readonly OPENED = 1;
  static readonly HEADERS_RECEIVED = 2;
  static readonly LOADING = 3;
  static readonly DONE = 4;

  readyState = 0;
  status = 0;
  statusText = '';
  response: unknown = null;
  responseText = '';
  responseType = '';
  responseURL = '';
  timeout = 0;
  withCredentials = false;
  onreadystatechange: ((event: unknown) => void) | null = null;
  onload: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onprogress: ((event: unknown) => void) | null = null;
  onabort: ((event: unknown) => void) | null = null;

  private method = 'GET';
  private url = '';
  private headers: Record<string, string> = {};
  private body: unknown = undefined;

  constructor(private readonly wx: WxLike) {
    super();
  }

  open(method: string, url: string): void {
    this.method = method;
    this.url = url;
    this.responseURL = url;
    this.readyState = 1;
  }

  setRequestHeader(name: string, value: string): void {
    this.headers[name] = value;
  }

  getAllResponseHeaders(): string {
    return '';
  }

  send(body?: unknown): void {
    this.body = body;
    if (typeof this.wx.request !== 'function') {
      this.fail(new Error('wx.request unavailable'));
      return;
    }
    this.wx.request({
      url: this.url,
      method: this.method,
      header: this.headers,
      data: this.body,
      responseType: this.responseType === 'arraybuffer' ? 'arraybuffer' : 'text',
      success: (result) => {
        this.status = result.statusCode;
        const buffer = toArrayBuffer(result.data);
        // A text response already arrives decoded: re-encoding it as bytes and
        // decoding again would mangle every non-ASCII character.
        this.response = this.responseType === 'arraybuffer'
          ? buffer
          : typeof result.data === 'string'
            ? result.data
            : new MiniTextDecoder().decode(buffer);
        this.responseText = typeof this.response === 'string' ? this.response : '';
        this.readyState = 4;
        this.onreadystatechange?.({ type: 'readystatechange' });
        this.dispatchEvent(new MiniProgressEvent('progress', { loaded: buffer.byteLength, total: buffer.byteLength, lengthComputable: true }));
        this.onload?.({ type: 'load' });
        this.dispatchEvent({ type: 'load', target: this });
        this.dispatchEvent({ type: 'loadend', target: this });
      },
      fail: (error) => this.fail(new Error(error.errMsg ?? 'wx.request failed')),
    });
  }

  abort(): void {
    this.readyState = 4;
    this.onabort?.({ type: 'abort' });
    this.dispatchEvent({ type: 'abort', target: this });
  }

  private fail(error: Error): void {
    this.status = 0;
    this.readyState = 4;
    this.onerror?.(error);
    this.dispatchEvent({ type: 'error', target: this });
    this.dispatchEvent({ type: 'loadend', target: this });
  }
}

export function createXMLHttpRequestFactory(wx: WxLike): typeof MiniXMLHttpRequest {
  return class extends MiniXMLHttpRequest {
    constructor() {
      super(wx);
    }
  };
}
