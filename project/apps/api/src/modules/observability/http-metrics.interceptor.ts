import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from "@nestjs/common";
import type { Response } from "express";
import { Observable, throwError } from "rxjs";
import { catchError, tap } from "rxjs/operators";
import type { CorrelatedRequest } from "../../common/correlation-id.middleware";
import { MetricsService } from "./metrics.service";

export function normalizeMetricRoute(rawUrl: string): string {
  const pathOnly = (rawUrl || "/").split("?")[0] || "/";
  return pathOnly
    .replace(/\/(bat|ent|cred|crs|lrn|org|usr|btx|evt)_[A-Za-z0-9_-]+/g, "/:id")
    .replace(/\/CERT-[A-Z0-9-]+/gi, "/:code")
    .replace(/\/0x[a-fA-F0-9]{16,}/g, "/:hex");
}

@Injectable()
export class HttpMetricsInterceptor implements NestInterceptor {
  private readonly logger = new Logger("HTTP");

  constructor(private readonly metricsService: MetricsService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== "http") {
      return next.handle();
    }

    const request = context.switchToHttp().getRequest<CorrelatedRequest>();
    const response = context.switchToHttp().getResponse<Response>();
    const startedAt = performance.now();
    const method = request.method || "GET";
    const route = normalizeMetricRoute(request.originalUrl || request.url || "/");
    const correlationId = request.correlationId ?? "corr_unknown";

    const recordAndLog = (statusCode: number): void => {
      const durationMs = performance.now() - startedAt;
      this.metricsService.recordHttpRequest(method, route, statusCode, durationMs);
      if (process.env.NODE_ENV !== "test") {
        this.logger.log(
          JSON.stringify({
            event: "http_request",
            correlationId,
            method,
            path: route,
            statusCode,
            durationMs: Math.round(durationMs * 100) / 100,
          }),
        );
      }
    };

    return next.handle().pipe(
      tap(() => {
        recordAndLog(response.statusCode || 200);
      }),
      catchError((error: unknown) => {
        const statusCandidate =
          typeof error === "object" &&
          error !== null &&
          "getStatus" in error &&
          typeof (error as { getStatus?: unknown }).getStatus === "function"
            ? (error as { getStatus: () => number }).getStatus()
            : 500;
        recordAndLog(statusCandidate);
        return throwError(() => error);
      }),
    );
  }
}
