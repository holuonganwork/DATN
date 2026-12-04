export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3000/v1";

let unauthorizedHandler: (() => void) | null = null;

export const setUnauthorizedHandler = (handler: (() => void) | null): void => {
  unauthorizedHandler = handler;
};

export interface ApiErrorDetails {
  validationErrors?: string[];
  rowErrors?: Array<{ row: number; subjectRef?: string; errors: string[] }>;
  [key: string]: unknown;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: ApiErrorDetails;

  constructor(status: number, code: string, message: string, details?: ApiErrorDetails) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  contentType?: string;
  idempotencyKey?: string;
  skipUnauthorizedHandler?: boolean;
}

export interface ApiResponseMeta {
  correlationId?: string;
  page?: number;
  pageSize?: number;
  total?: number;
}

interface ApiResponseBody<T> {
  data?: T;
  meta?: ApiResponseMeta;
  error?: {
    code?: string;
    message?: string;
    details?: ApiErrorDetails;
  };
}

export async function apiRequestDetailed<T>(
  path: string,
  options: RequestOptions = {},
): Promise<{ data: T; meta: ApiResponseMeta; status: number }> {
  const {
    method = "GET",
    body,
    contentType,
    idempotencyKey,
    skipUnauthorizedHandler = false,
  } = options;
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  let serializedBody: string | undefined;
  if (body !== undefined) {
    if (contentType === "text/csv" && typeof body === "string") {
      headers["Content-Type"] = "text/csv";
      serializedBody = body;
    } else {
      headers["Content-Type"] = contentType ?? "application/json";
      serializedBody = JSON.stringify(body);
    }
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
      body: serializedBody,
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
    throw new ApiError(
      response.status,
      payload.error?.code ?? "HTTP_ERROR",
      fullMessage,
      payload.error?.details,
    );
  }

  return {
    data: payload.data as T,
    meta: payload.meta ?? {},
    status: response.status,
  };
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const result = await apiRequestDetailed<T>(path, options);
  return result.data;
}
