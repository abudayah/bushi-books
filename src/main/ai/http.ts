export interface HttpOptions {
  timeoutMs: number;
  signal?: AbortSignal;
  /** Number of backoff+jitter retries on transient 429 / 5xx responses (default 0 for httpJson, 2 for httpBuffer). */
  retries?: number;
  /** Base delay in ms for exponential backoff (default 800ms). */
  retryBaseMs?: number;
}

export class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }

  /** Model/endpoint problems worth retrying with a different model or transport. */
  get retryable(): boolean {
    return this.status === 0 || this.status === 404 || this.status === 408 || this.status === 429 || this.status >= 500 || this.status === 400;
  }
}

/** Friendly errors keep the HttpError as `cause`; recover the technical detail for diagnostics. */
export function errorDiagnosticDetail(error: unknown): string | undefined {
  const http = findHttpError(error);
  if (http) return http.body ? `HTTP ${http.status} ${http.name}: ${http.body}` : `HTTP ${http.status}`;
  return error instanceof Error && error.name !== 'Error' ? error.name : undefined;
}

export function findHttpStatus(error: unknown): number | undefined {
  return findHttpError(error)?.status;
}

function findHttpError(error: unknown): HttpError | null {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current instanceof Error; depth++) {
    if (current instanceof HttpError) return current;
    current = (current as Error & { cause?: unknown }).cause;
  }
  return null;
}

function linkSignals(external: AbortSignal | undefined, controller: AbortController): AbortSignal {
  if (!external) return controller.signal;
  if (external.aborted) controller.abort();
  else external.addEventListener('abort', () => controller.abort(), { once: true });
  return controller.signal;
}

export function isTransientHttpStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new HttpError('Request timed out or was cancelled.', 0, ''));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new HttpError('Request timed out or was cancelled.', 0, ''));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function parseRetryAfterMs(header: string | null): number | null {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(15000, Math.round(seconds * 1000));
  }
  const dateMs = Date.parse(header);
  if (Number.isFinite(dateMs)) {
    return Math.min(15000, Math.max(0, dateMs - Date.now()));
  }
  return null;
}

export function backoffDelayMs(attempt: number, baseMs = 800, retryAfterMs: number | null = null): number {
  const exp = baseMs * Math.pow(2, Math.max(0, attempt));
  const jitter = Math.floor(Math.random() * Math.max(50, Math.round(baseMs * 0.5)));
  const computed = Math.min(15000, exp + jitter);
  return retryAfterMs !== null ? Math.max(computed, retryAfterMs) : computed;
}

export async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  options: { retries?: number; baseMs?: number; signal?: AbortSignal; shouldRetry?: (error: unknown) => boolean } = {},
): Promise<T> {
  const maxRetries = Math.max(0, Math.floor(options.retries ?? 0));
  const baseMs = options.baseMs ?? 800;
  const shouldRetry =
    options.shouldRetry ?? ((error: unknown) => error instanceof HttpError && isTransientHttpStatus(error.status));

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (options.signal?.aborted) {
      throw new HttpError('Request timed out or was cancelled.', 0, '');
    }
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt >= maxRetries || options.signal?.aborted || !shouldRetry(error)) {
        throw error;
      }
      const retryAfter = error instanceof HttpError ? (error as HttpError & { retryAfterMs?: number | null }).retryAfterMs ?? null : null;
      await sleepWithSignal(backoffDelayMs(attempt, baseMs, retryAfter), options.signal);
    }
  }
  throw lastError;
}

export async function httpJson<T>(
  url: string,
  init: RequestInit,
  options: HttpOptions,
): Promise<T> {
  return retryWithBackoff(
    async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), options.timeoutMs);
      const signal = linkSignals(options.signal, controller);
      try {
        const response = await fetch(url, { ...init, signal });
        const text = await response.text();
        if (!response.ok) {
          const err = new HttpError(
            `${init.method ?? 'GET'} ${new URL(url).pathname} failed (HTTP ${response.status})`,
            response.status,
            text.slice(0, 600),
          ) as HttpError & { retryAfterMs?: number | null };
          err.retryAfterMs = parseRetryAfterMs(response.headers?.get?.('retry-after') ?? null);
          throw err;
        }
        try {
          return JSON.parse(text) as T;
        } catch {
          throw new HttpError('The server returned a response that was not JSON.', response.status, text.slice(0, 600));
        }
      } catch (error) {
        if (error instanceof HttpError) throw error;
        if (error instanceof Error && error.name === 'AbortError') {
          throw new HttpError('Request timed out or was cancelled.', 0, '');
        }
        throw new HttpError(error instanceof Error ? error.message : String(error), 0, '');
      } finally {
        clearTimeout(timer);
      }
    },
    { retries: options.retries ?? 0, baseMs: options.retryBaseMs ?? 800, signal: options.signal },
  );
}

export async function httpBuffer(url: string, options: HttpOptions): Promise<Buffer> {
  return retryWithBackoff(
    async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), options.timeoutMs);
      const signal = linkSignals(options.signal, controller);
      try {
        const response = await fetch(url, { signal });
        if (!response.ok) {
          const err = new HttpError(`Download failed (HTTP ${response.status})`, response.status, '') as HttpError & {
            retryAfterMs?: number | null;
          };
          err.retryAfterMs = parseRetryAfterMs(response.headers?.get?.('retry-after') ?? null);
          throw err;
        }
        return Buffer.from(await response.arrayBuffer());
      } finally {
        clearTimeout(timer);
      }
    },
    { retries: options.retries ?? 2, baseMs: options.retryBaseMs ?? 600, signal: options.signal },
  );
}

/** Models often wrap JSON in prose or code fences; pull out the first complete object. */
export function extractJson<T>(text: string): T {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    /* fall through to brace scanning */
  }
  const start = cleaned.search(/[[{]/);
  if (start >= 0) {
    const open = cleaned[start];
    const close = open === '{' ? '}' : ']';
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < cleaned.length; i += 1) {
      const ch = cleaned[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (ch === open) depth += 1;
      else if (ch === close) {
        depth -= 1;
        if (depth === 0) {
          return JSON.parse(cleaned.slice(start, i + 1)) as T;
        }
      }
    }
  }
  throw new Error('The model did not return usable JSON.');
}