import { normalizeMetricRoute } from "./http-metrics.interceptor";
import { MetricsService } from "./metrics.service";

describe("ObservabilityModule (unit)", () => {
  it("records HTTP requests, latency histogram buckets, and business counters in Prometheus format", () => {
    const metrics = new MetricsService();
    metrics.recordHttpRequest("get", "/v1/health", 200, 4.2);
    metrics.recordHttpRequest("POST", "/v1/verifications", 200, 38.7);
    metrics.recordVerification("VALID");
    metrics.recordVerification("INVALID");
    metrics.recordBatchPublished("EVM");

    const text = metrics.toPrometheusText();
    expect(text).toContain(
      'certchain_api_http_requests_total{method="GET",route="/v1/health",status="200"} 1',
    );
    expect(text).toContain(
      'certchain_api_http_requests_total{method="POST",route="/v1/verifications",status="200"} 1',
    );
    expect(text).toContain('certchain_api_http_request_duration_ms_bucket{le="5"} 1');
    expect(text).toContain('certchain_api_http_request_duration_ms_bucket{le="50"} 2');
    expect(text).toContain('certchain_api_http_request_duration_ms_bucket{le="+Inf"} 2');
    expect(text).toContain("certchain_api_http_request_duration_ms_count 2");
    expect(text).toContain('certchain_verifications_total{result="VALID"} 1');
    expect(text).toContain('certchain_verifications_total{result="INVALID"} 1');
    expect(text).toContain('certchain_batches_published_total{mode="EVM"} 1');
  });

  it("normalizes dynamic entity IDs and credential codes out of metric route labels", () => {
    expect(normalizeMetricRoute("/v1/public/credentials/CERT-7K4P-9M2X?foo=bar")).toBe(
      "/v1/public/credentials/:code",
    );
    expect(normalizeMetricRoute("/v1/batches/bat_01JABC123/entries/ent_01XYZ")).toBe(
      "/v1/batches/:id/entries/:id",
    );
  });
});
