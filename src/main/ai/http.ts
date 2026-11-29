export interface HttpOptions {
  timeoutMs: number;
  signal?: AbortSignal;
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

export async function httpJson<T>(
  url: string,
  init: RequestInit,
  options: HttpOptions,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  const signal = linkSignals(options.signal, controller);
  try {
    const response = await fetch(url, { ...init, signal });
    const text = await response.text();
    if (!response.ok) {
      throw new HttpError(
        `${init.method ?? 'GET'} ${new URL(url).pathname} failed (HTTP ${response.status})`,
        response.status,
        text.slice(0, 600),
      );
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
}

export async function httpBuffer(url: string, options: HttpOptions): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  const signal = linkSignals(options.signal, controller);
  try {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new HttpError(`Download failed (HTTP ${response.status})`, response.status, '');
    return Buffer.from(await response.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }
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