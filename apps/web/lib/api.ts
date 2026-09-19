export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

interface ErrorBody {
  error?: { code?: string; message?: string };
  message?: string;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api/v1${path}`, {
    ...options,
    credentials: "same-origin",
    headers: {
      // Fastify's JSON body parser rejects an empty body when
      // content-type is application/json ("Body cannot be empty when
      // content-type is set to 'application/json'") — found live via
      // submit/publish, both no-body POSTs. Only claim JSON when we're
      // actually sending a body.
      ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  });

  if (!res.ok) {
    let body: ErrorBody = {};
    try {
      body = await res.json();
    } catch {
      // non-JSON error body — fall through to the generic message below
    }
    throw new ApiError(
      res.status,
      body.error?.code ?? "UNKNOWN",
      body.error?.message ?? body.message ?? res.statusText,
    );
  }

  if (res.status === 204) {
    return undefined as T;
  }
  const text = await res.text();
  return text ? (JSON.parse(text) as T) : (undefined as T);
}

// ADR-002 — this is the only place apps/web talks to @hackpulse/api. Every
// call goes through the same-origin /api/v1/* proxy
// (app/api/v1/[...path]/route.ts), never a direct cross-origin fetch.
// `body ?? {}` matters here, not just `body`: a caller that omits the body
// argument entirely (submit, publish, sign-out — actions, not data) must
// still send *some* non-empty JSON, never an empty request body. Fastify's
// own routes reject Content-Type: application/json paired with a truly
// empty body ("Body cannot be empty..."), but Better Auth's native routes
// (e.g. /auth/sign-out) go the other way and require Content-Type:
// application/json even when there's nothing to say — found live when
// sign-out silently 415'd and the button appeared to do nothing. Sending
// "{}" satisfies both: never empty, and routes with no @Body() parameter
// simply never look at it.
export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "POST", body: JSON.stringify(body ?? {}) }),
  patch: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "PATCH", body: JSON.stringify(body ?? {}) }),
  put: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: "PUT", body: JSON.stringify(body ?? {}) }),
  delete: <T>(path: string) => request<T>(path, { method: "DELETE" }),
};
