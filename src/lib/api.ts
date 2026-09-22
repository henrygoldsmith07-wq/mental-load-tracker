export type ApiError = Error & { code?: string; status?: number };

const API_TIMEOUT_MS = 15_000;

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const controller = new AbortController();
  const upstreamSignal = init.signal;
  const forwardAbort = () => controller.abort();

  if (upstreamSignal?.aborted) {
    controller.abort();
  } else {
    upstreamSignal?.addEventListener("abort", forwardAbort, { once: true });
  }

  const timeout = globalThis.setTimeout(() => controller.abort(), API_TIMEOUT_MS);

  try {
    const response = await fetch(path, {
      ...init,
      signal: controller.signal,
      credentials: "same-origin",
      headers: {
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...init.headers,
      },
    });

    if (!response.ok) {
      const payload = await response.json().catch(() => null) as
        | { error?: { code?: string; message?: string } }
        | null;
      const error = new Error(
        payload?.error?.message || `Request failed (${response.status})`,
      ) as ApiError;
      error.code = payload?.error?.code;
      error.status = response.status;
      throw error;
    }

    if (response.status === 204) return undefined as T;
    const payload = await response.json() as { data: T };
    return payload.data;
  } catch (requestError) {
    if (
      controller.signal.aborted &&
      !upstreamSignal?.aborted &&
      requestError instanceof Error &&
      requestError.name === "AbortError"
    ) {
      throw new Error("Request timed out") as ApiError;
    }
    throw requestError;
  } finally {
    globalThis.clearTimeout(timeout);
    upstreamSignal?.removeEventListener("abort", forwardAbort);
  }
}

export function json(method: string, value?: unknown): RequestInit {
  return { method, ...(value === undefined ? {} : { body: JSON.stringify(value) }) };
}
