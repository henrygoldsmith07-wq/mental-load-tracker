export type ApiError = Error & { code?: string; status?: number };

const API_TIMEOUT_MS = 15_000;

/**
 * The result of a request that asked whether anything has changed.
 *
 * `notModified` means the server answered "not modified": there is nothing to
 * read, nothing to draw, and nothing to send over the wire. That is the cheap
 * answer, and it is the one an idle board should be getting — a poll that
 * finds nothing must not cost a full copy of the household's board.
 */
export type ConditionalResult<T> = {
  data: T | undefined;
  notModified: boolean;
  etag: string | null;
};

/**
 * One request, with the timeout and the error shaping in one place.
 *
 * The timeout is the same for every call, and the abort is forwarded from the
 * caller's own signal so a cancelled request stops waiting rather than
 * holding the connection open.
 */
async function send(path: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const upstreamSignal = init.signal;
  const forwardAbort = () => controller.abort();

  if (upstreamSignal?.aborted) {
    controller.abort();
  } else {
    upstreamSignal?.addEventListener("abort", forwardAbort, { once: true });
  }

  let timedOut = false;
  const timeout = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, API_TIMEOUT_MS);

  try {
    return await fetch(path, {
      ...init,
      signal: controller.signal,
      credentials: "same-origin",
      headers: {
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...init.headers,
      },
    });
  } catch (requestError) {
    if (timedOut && !upstreamSignal?.aborted) {
      throw new Error("Request timed out") as ApiError;
    }
    throw requestError;
  } finally {
    globalThis.clearTimeout(timeout);
    upstreamSignal?.removeEventListener("abort", forwardAbort);
  }
}

async function failure(response: Response): Promise<ApiError> {
  const payload = await response.json().catch(() => null) as
    | { error?: { code?: string; message?: string } }
    | null;
  const error = new Error(
    payload?.error?.message || `Request failed (${response.status})`,
  ) as ApiError;
  error.code = payload?.error?.code;
  error.status = response.status;
  return error;
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await send(path, init);

  if (!response.ok) {
    throw await failure(response);
  }

  if (response.status === 204) return undefined as T;
  const payload = await response.json() as { data: T };
  return payload.data;
}

/**
 * A request that is allowed to be answered with "not modified".
 *
 * The caller sends the validator it was last given; the server either
 * answers with the same thing it always answers with, or with nothing at
 * all. Either way the caller knows whether there is anything new to draw.
 */
export async function apiConditional<T>(
  path: string,
  init: RequestInit = {},
): Promise<ConditionalResult<T>> {
  const response = await send(path, init);

  if (response.status === 304) {
    return { data: undefined, notModified: true, etag: response.headers.get("etag") };
  }

  if (!response.ok) {
    throw await failure(response);
  }

  if (response.status === 204) {
    return { data: undefined, notModified: false, etag: response.headers.get("etag") };
  }

  const payload = await response.json() as { data: T };
  return { data: payload.data, notModified: false, etag: response.headers.get("etag") };
}

export function json(method: string, value?: unknown): RequestInit {
  return { method, ...(value === undefined ? {} : { body: JSON.stringify(value) }) };
}
