/**
 * fetch / XMLHttpRequest backed by `wx.request`, optionally by
 * `wx.getFileSystemManager().readFile` for non-network URLs.
 *
 * three's FileLoader (r152+) does not call `fetch(url)`: it builds
 * `new Request(url, { headers: new Headers(...) })` and calls `fetch(request)`.
 * A mini game has neither `Request` nor `Headers`, so the scope provides the
 * shims below and `fetch` accepts a request-like object as well as a string.
 *
 * `wx.request` cannot read package or local files, so `loader.load('a.glb')`
 * fails for anything that is not an http(s) URL. With `localFiles` enabled
 * those URLs go through the host file system instead (see `CreateFetchOptions`).
 */
import type { WxFileSystemManager, WxLike } from '../platforms/wx-types';
import { MiniBlob } from './blob-url';
import { MiniDOMException, MiniEventTarget, MiniProgressEvent } from './event';
import { MiniTextDecoder, MiniTextEncoder } from './text-encoding';

/** The bits of an AbortSignal `fetch` needs; `MiniAbortSignal` and a host signal both fit. */
export interface MiniAbortSignalLike {
  readonly aborted: boolean;
  /** Abort reason, if the host / MiniAbortSignal exposes one. */
  readonly reason?: unknown;
  addEventListener?(type: string, listener: () => void): void;
  removeEventListener?(type: string, listener: () => void): void;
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

// --- local files -----------------------------------------------------------

/** How non-network URLs are turned into host file system paths. */
export interface LocalFileOptions {
  /**
   * Directory prepended to relative paths (`a.glb` → `<base>/a.glb`), e.g.
   * `wx.env.USER_DATA_PATH` for downloaded assets. A path that starts with `/`
   * is always read from the project root and ignores this. Default: the code
   * package root, i.e. paths are used as they are.
   */
  base?: string;
}

export interface CreateFetchOptions {
  /**
   * Read non-network URLs (package paths, `wxfile://`, `http://usr/`,
   * `http://tmp_*`) through `wx.getFileSystemManager().readFile` instead of
   * `wx.request`, which rejects them. Default `false`: every URL keeps its old
   * route, so nothing that works today changes.
   */
  localFiles?: boolean | LocalFileOptions;
}

const MIME_BY_EXTENSION: Record<string, string> = {
  json: 'application/json',
  glb: 'model/gltf-binary',
  gltf: 'model/gltf+json',
  bin: 'application/octet-stream',
  drc: 'application/octet-stream',
  basis: 'application/octet-stream',
  ktx2: 'image/ktx2',
  wasm: 'application/wasm',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  obj: 'text/plain',
  mtl: 'text/plain',
  fbx: 'application/octet-stream',
  hdr: 'application/octet-stream',
  exr: 'application/octet-stream',
  txt: 'text/plain',
  csv: 'text/csv',
  xml: 'application/xml',
  js: 'text/javascript',
  mjs: 'text/javascript',
  css: 'text/css',
  html: 'text/html',
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
};

const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
/**
 * Local paths are `wxfile://…` on device and `http://usr/…` / `http://tmp_x/…`
 * in the devtools. A host literally named `usr` or `tmp_x` is not routable, so
 * these can never be network URLs.
 */
const DEVTOOLS_LOCAL_RE = /^http:\/\/(?:usr|tmp_[^/?#]*)(?:[/?#]|$)/i;

/** True when `url` can only be satisfied from the host file system. */
function isLocalFileUrl(url: string): boolean {
  if (url === '') return false;
  if (/^wxfile:/i.test(url)) return true;
  if (DEVTOOLS_LOCAL_RE.test(url)) return true;
  // Protocol-relative URLs and every other scheme (`data:`, `blob:`, …) stay on
  // the network path: they fail there today and must keep failing the same way.
  if (url.startsWith('//')) return false;
  return !SCHEME_RE.test(url);
}

/** Content type guessed from the extension; the host does not report one. */
function contentTypeFor(url: string): string {
  const path = url.split(/[?#]/)[0] ?? url;
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  if (dot < 0) return 'application/octet-stream';
  return MIME_BY_EXTENSION[name.slice(dot + 1).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * Turn a URL into the path the host file system wants: query / fragment
 * dropped, percent escapes decoded, `./` and empty segments folded. `..` cannot
 * be resolved (code package paths start at the project root and the host does
 * not accept relative paths), so it is rejected with an actionable message.
 */
function resolveLocalFilePath(url: string, base: string | undefined): string {
  const withoutQuery = url.split(/[?#]/)[0] ?? url;
  let raw = withoutQuery;
  try {
    raw = decodeURIComponent(withoutQuery);
  } catch {
    // A stray `%` is not an escape sequence; the host wants the raw path.
  }
  // Already a host path: hand it over untouched.
  if (/^wxfile:/i.test(raw) || DEVTOOLS_LOCAL_RE.test(raw)) return raw;

  const absolute = raw.startsWith('/');
  const segments: string[] = [];
  for (const part of raw.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      throw new Error(
        `[mini-three-adapter] local file path "${url}" contains "..", which the host file system does not resolve ` +
          '(code package paths start at the project root). Use a root-relative path or `localFiles.base`.',
      );
    }
    segments.push(part);
  }
  if (segments.length === 0) {
    throw new Error(`[mini-three-adapter] local file path "${url}" is empty`);
  }
  const tail = segments.join('/');
  if (absolute) return `/${tail}`;
  return base ? `${base.replace(/\/+$/, '')}/${tail}` : tail;
}

function localReadError(filePath: string, error: unknown): Error {
  const record = typeof error === 'object' && error !== null ? error as Record<string, unknown> : undefined;
  const errno = typeof record?.errno === 'number' ? record.errno : undefined;
  // Hosts are inconsistent here: Android can pass the raw string, the devtools
  // an `{ errMsg }` object without `errno`, and some versions an `Error`.
  const reported = typeof error === 'string'
    ? error
    : typeof record?.errMsg === 'string'
      ? record.errMsg
      : typeof record?.message === 'string'
        ? record.message
        : undefined;
  const reason = reported ?? (errno !== undefined ? `errno ${errno}` : 'unknown error');
  // `errno` 1300002 is the documented "not found", but the devtools omit it.
  // Match the message too, otherwise a plain missing file loses the hint.
  const notFound = errno === 1300002 || /(?:not found|no such file|does not exist)/i.test(reason);
  const hint = notFound
    ? ' (not found: code package paths start at the project root, and "./" / "../" are not valid there)'
    : '';
  return new Error(`[mini-three-adapter] local file read failed: ${filePath} — ${reason}${hint}`);
}

interface LocalFileRead {
  buffer: ArrayBuffer;
  contentType: string;
}

interface LocalFileReader {
  isLocal(url: string): boolean;
  read(url: string): Promise<LocalFileRead>;
}

/**
 * Build the local reader, or `undefined` when it is switched off or the host
 * has no file system manager (H5, custom platforms): relative URLs must keep
 * resolving against the page / `wx.request` there.
 */
function createLocalFileReader(
  wx: WxLike,
  options: boolean | LocalFileOptions | undefined,
): LocalFileReader | undefined {
  if (!options) return undefined;
  const base = typeof options === 'object' ? options.base : undefined;
  let probed = false;
  let manager: WxFileSystemManager | undefined;
  const getManager = (): WxFileSystemManager | undefined => {
    if (!probed) {
      probed = true;
      try {
        const fs = typeof wx.getFileSystemManager === 'function' ? wx.getFileSystemManager() : undefined;
        manager = typeof fs?.readFile === 'function' ? fs : undefined;
      } catch {
        manager = undefined;
      }
    }
    return manager;
  };
  return {
    isLocal: (url) => getManager() !== undefined && isLocalFileUrl(url),
    read: (url) => new Promise<LocalFileRead>((resolve, reject) => {
      const fs = getManager();
      if (!fs) {
        reject(new Error(`[mini-three-adapter] local file fetch needs wx.getFileSystemManager(): ${url}`));
        return;
      }
      // A synchronous throw in here (bad path) rejects the promise as well.
      const filePath = resolveLocalFilePath(url, base);
      fs.readFile({
        filePath,
        success: (result) => resolve({ buffer: toArrayBuffer(result.data), contentType: contentTypeFor(url) }),
        fail: (error) => reject(localReadError(filePath, error)),
      });
    }),
  };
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

export function createFetch(wx: WxLike, options: CreateFetchOptions = {}): MiniFetch {
  const local = createLocalFileReader(wx, options.localFiles);
  const send = typeof wx.request === 'function' ? wx.request.bind(wx) : undefined;
  // Browser / Node fallback for tests and H5 dual builds.
  const native = send ? undefined : (globalThis as unknown as Record<string, unknown>).fetch as
    | ((input: unknown, init?: unknown) => Promise<unknown>)
    | undefined;

  return (input, init = {}) =>
    new Promise<MiniResponse>((resolve, reject) => {
      const request = typeof input === 'string' ? { url: input } : input;
      const signal = init.signal ?? request.signal;
      if (signal?.aborted) {
        reject(abortError());
        return;
      }
      const url = request.url;
      // wx.request only accepts upper-case methods; `fetch` normalises them.
      const method = String(init.method ?? request.method ?? 'GET').toUpperCase();

      if (local?.isLocal(url)) {
        if (method !== 'GET') {
          reject(new TypeError(`[mini-three-adapter] local file fetch only supports GET (got ${method}): ${url}`));
          return;
        }
        // `readFile` cannot be cancelled: settle once and drop the late result.
        let settled = false;
        const onAbort = (): void => {
          if (settled) return;
          settled = true;
          reject(abortError());
        };
        signal?.addEventListener?.('abort', onAbort);
        const settle = (finish: () => void): void => {
          if (settled) return;
          settled = true;
          signal?.removeEventListener?.('abort', onAbort);
          finish();
        };
        local.read(url).then(
          (read) => settle(() => resolve(new MiniResponse(read.buffer, {
            status: 200,
            statusText: 'OK',
            headers: {
              'content-type': read.contentType,
              'content-length': String(read.buffer.byteLength),
            },
            url,
          }))),
          (error: unknown) => settle(() => reject(error instanceof Error ? error : new Error(String(error)))),
        );
        return;
      }

      if (!send) {
        if (typeof native === 'function') {
          resolve(native(input, init) as Promise<MiniResponse>);
          return;
        }
        reject(new Error('[mini-three-adapter] no wx.request and no native fetch available'));
        return;
      }

      const task = send({
        url,
        method,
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

  /**
   * `AbortSignal.any()` for three's `LoadingManager.abort()`. three r0.187
   * only combines FileLoader's signal with the manager's when this exists.
   */
  static any(signals: MiniAbortSignalLike[]): MiniAbortSignal {
    const controller = new MiniAbortController();
    for (const signal of signals) {
      if (signal.aborted) {
        controller.abort(signal.reason);
        return controller.signal;
      }
    }
    const cleanups: Array<readonly [MiniAbortSignalLike, () => void]> = [];
    const onAbort = (signal: MiniAbortSignalLike): void => {
      for (const [other, off] of cleanups) other.removeEventListener?.('abort', off);
      controller.abort(signal.reason);
    };
    for (const signal of signals) {
      const listener = (): void => onAbort(signal);
      cleanups.push([signal, listener]);
      signal.addEventListener?.('abort', listener);
    }
    return controller.signal;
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
  private settled = false;
  private readonly local: LocalFileReader | undefined;

  constructor(private readonly wx: WxLike, options: CreateFetchOptions = {}) {
    super();
    this.local = createLocalFileReader(wx, options.localFiles);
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
    if (this.local?.isLocal(this.url)) {
      this.sendLocal(this.local);
      return;
    }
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
      success: (result) => this.succeed(result.data, result.statusCode),
      fail: (error) => this.fail(new Error(error.errMsg ?? 'wx.request failed')),
    });
  }

  abort(): void {
    if (this.settled) return;
    this.settled = true;
    this.readyState = 4;
    // `dispatchEvent` already runs the inline `onabort` handler; calling it
    // here too delivered every inline callback twice.
    this.dispatchEvent({ type: 'abort', target: this });
  }

  private sendLocal(local: LocalFileReader): void {
    const method = this.method.toUpperCase();
    if (method !== 'GET') {
      this.fail(new Error(`[mini-three-adapter] local file fetch only supports GET (got ${method}): ${this.url}`));
      return;
    }
    local.read(this.url).then(
      (read) => this.succeed(read.buffer, 200, 'OK'),
      (error: unknown) => this.fail(error instanceof Error ? error : new Error(String(error))),
    );
  }

  private succeed(data: unknown, status: number, statusText = ''): void {
    // A late response after abort() must not fire a second terminal event.
    if (this.settled) return;
    this.settled = true;
    this.status = status;
    this.statusText = statusText;
    const buffer = toArrayBuffer(data);
    // A text response already arrives decoded: re-encoding it as bytes and
    // decoding again would mangle every non-ASCII character.
    this.response = this.responseType === 'arraybuffer'
      ? buffer
      : typeof data === 'string'
        ? data
        : new MiniTextDecoder().decode(buffer);
    this.responseText = typeof this.response === 'string' ? this.response : '';
    this.readyState = 4;
    this.onreadystatechange?.({ type: 'readystatechange' });
    this.dispatchEvent(new MiniProgressEvent('progress', { loaded: buffer.byteLength, total: buffer.byteLength, lengthComputable: true }));
    // The inline `onload` is delivered by `dispatchEvent` exactly once. The
    // target / status remain on the event for handlers that read them.
    this.dispatchEvent({ type: 'load', target: this });
    this.dispatchEvent({ type: 'loadend', target: this });
  }

  private fail(error: Error): void {
    if (this.settled) return;
    this.settled = true;
    this.status = 0;
    this.readyState = 4;
    // Keep the error reachable from the event so inline handlers that used to
    // read `.message` still work; `dispatchEvent` performs the inline call.
    this.dispatchEvent({ type: 'error', target: this, error, message: error.message });
    this.dispatchEvent({ type: 'loadend', target: this });
  }
}

export function createXMLHttpRequestFactory(wx: WxLike, options: CreateFetchOptions = {}): typeof MiniXMLHttpRequest {
  return class extends MiniXMLHttpRequest {
    constructor() {
      super(wx, options);
    }
  };
}
