import { Injectable } from "@nestjs/common";

const DURATION_BUCKETS_MS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500] as const;

function escapeLabelValue(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("\n", "\\n");
}

@Injectable()
export class MetricsService {
  private readonly httpRequestsTotal = new Map<string, number>();
  private readonly httpBucketCounts = new Array<number>(DURATION_BUCKETS_MS.length).fill(0);
  private httpDurationCount = 0;
  private httpDurationSumMs = 0;
  private readonly verificationsTotal = new Map<string, number>();
  private readonly batchesPublishedTotal = new Map<string, number>();

  recordHttpRequest(method: string, route: string, statusCode: number, durationMs: number): void {
    const key = `${method.toUpperCase()}|${route}|${statusCode}`;
    this.httpRequestsTotal.set(key, (this.httpRequestsTotal.get(key) ?? 0) + 1);

    const safeMs = Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : 0;
    this.httpDurationCount += 1;
    this.httpDurationSumMs += safeMs;

    for (let i = 0; i < DURATION_BUCKETS_MS.length; i += 1) {
      if (safeMs <= DURATION_BUCKETS_MS[i]) {
        this.httpBucketCounts[i] += 1;
      }
    }
  }

  recordVerification(result: string): void {
    const normalized = result.trim().toUpperCase() || "UNKNOWN";
    this.verificationsTotal.set(normalized, (this.verificationsTotal.get(normalized) ?? 0) + 1);
  }

  recordBatchPublished(mode: string): void {
    const normalized = mode.trim().toUpperCase() || "UNKNOWN";
    this.batchesPublishedTotal.set(
      normalized,
      (this.batchesPublishedTotal.get(normalized) ?? 0) + 1,
    );
  }

  toPrometheusText(): string {
    const lines: string[] = [
      "# HELP certchain_api_http_requests_total Total HTTP requests handled by CertChain API",
      "# TYPE certchain_api_http_requests_total counter",
    ];

    for (const [key, count] of Array.from(this.httpRequestsTotal.entries()).sort()) {
      const [method, route, status] = key.split("|");
      lines.push(
        `certchain_api_http_requests_total{method="${escapeLabelValue(method)}",route="${escapeLabelValue(route)}",status="${escapeLabelValue(status)}"} ${count}`,
      );
    }

    lines.push(
      "# HELP certchain_api_http_request_duration_ms HTTP request latency distribution in milliseconds",
      "# TYPE certchain_api_http_request_duration_ms histogram",
    );
    for (let i = 0; i < DURATION_BUCKETS_MS.length; i += 1) {
      lines.push(
        `certchain_api_http_request_duration_ms_bucket{le="${DURATION_BUCKETS_MS[i]}"} ${this.httpBucketCounts[i]}`,
      );
    }
    lines.push(
      `certchain_api_http_request_duration_ms_bucket{le="+Inf"} ${this.httpDurationCount}`,
      `certchain_api_http_request_duration_ms_sum ${this.httpDurationSumMs.toFixed(3)}`,
      `certchain_api_http_request_duration_ms_count ${this.httpDurationCount}`,
    );

    lines.push(
      "# HELP certchain_verifications_total Credential verifications served by outcome",
      "# TYPE certchain_verifications_total counter",
    );
    for (const [result, count] of Array.from(this.verificationsTotal.entries()).sort()) {
      lines.push(`certchain_verifications_total{result="${escapeLabelValue(result)}"} ${count}`);
    }

    lines.push(
      "# HELP certchain_batches_published_total Credential batches published by issuance mode",
      "# TYPE certchain_batches_published_total counter",
    );
    for (const [mode, count] of Array.from(this.batchesPublishedTotal.entries()).sort()) {
      lines.push(`certchain_batches_published_total{mode="${escapeLabelValue(mode)}"} ${count}`);
    }

    lines.push(
      "# HELP certchain_api_process_uptime_seconds API process uptime in seconds",
      "# TYPE certchain_api_process_uptime_seconds gauge",
      `certchain_api_process_uptime_seconds ${process.uptime().toFixed(2)}`,
      "# HELP certchain_api_process_resident_memory_bytes API process RSS memory in bytes",
      "# TYPE certchain_api_process_resident_memory_bytes gauge",
      `certchain_api_process_resident_memory_bytes ${process.memoryUsage().rss}`,
    );

    return `${lines.join("\n")}\n`;
  }
}
