export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3000/v1";

let unauthorizedHandler: (() => void) | null = null;

export const setUnauthorizedHandler = (handler: (() => void) | null): void => {
  unauthorizedHandler = handler;
};

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  idempotencyKey?: string;
  skipUnauthorizedHandler?: boolean;
}

interface ApiResponseBody<T> {
  data?: T;
  error?: {
    code?: string;
    message?: string;
    details?: {
      validationErrors?: string[];
    };
  };
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, idempotencyKey, skipUnauthorizedHandler = false } = options;
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (idempotencyKey) {
    headers["Idempotency-Key"] = idempotencyKey;
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      credentials: "include",
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(
      0,
      "NETWORK_ERROR",
      `Không kết nối được Backend API tại ${API_BASE_URL}. Hãy chạy project/apps/api.`,
    );
  }

  let payload: ApiResponseBody<T> = {};
  try {
    payload = (await response.json()) as ApiResponseBody<T>;
  } catch {
    payload = {};
  }

  if (!response.ok) {
    if (response.status === 401 && !skipUnauthorizedHandler) {
      unauthorizedHandler?.();
    }
    const baseMessage = payload.error?.message ?? `Yêu cầu API thất bại (HTTP ${response.status}).`;
    const validationErrors = payload.error?.details?.validationErrors;
    const fullMessage =
      Array.isArray(validationErrors) && validationErrors.length > 0
        ? `${baseMessage}: ${validationErrors.join("; ")}`
        : baseMessage;
    throw new ApiError(response.status, payload.error?.code ?? "HTTP_ERROR", fullMessage);
  }

  return payload.data as T;
}
