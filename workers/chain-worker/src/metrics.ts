export interface WorkerMetricsSnapshot {
  jobsProcessed: number;
  jobsConfirmed: number;
  jobsFailed: number;
  retriesTotal: number;
  eventsIndexed: number;
  eventsDeduplicated: number;
  rpcErrorsTotal: number;
  backfillRunsTotal: number;
  lastIndexedBlock: number;
  lastRecoveryDurationMs: number;
  startedAt: string;
}

export class WorkerMetrics {
  jobsProcessed = 0;
  jobsConfirmed = 0;
  jobsFailed = 0;
  retriesTotal = 0;
  eventsIndexed = 0;
  eventsDeduplicated = 0;
  rpcErrorsTotal = 0;
  backfillRunsTotal = 0;
  lastIndexedBlock = 0;
  lastRecoveryDurationMs = 0;
  readonly startedAt = new Date().toISOString();

  snapshot(): WorkerMetricsSnapshot {
    return {
      jobsProcessed: this.jobsProcessed,
      jobsConfirmed: this.jobsConfirmed,
      jobsFailed: this.jobsFailed,
      retriesTotal: this.retriesTotal,
      eventsIndexed: this.eventsIndexed,
      eventsDeduplicated: this.eventsDeduplicated,
      rpcErrorsTotal: this.rpcErrorsTotal,
      backfillRunsTotal: this.backfillRunsTotal,
      lastIndexedBlock: this.lastIndexedBlock,
      lastRecoveryDurationMs: this.lastRecoveryDurationMs,
      startedAt: this.startedAt,
    };
  }

  renderPrometheus(): string {
    const snap = this.snapshot();
    const lines = [
      "# HELP certchain_worker_jobs_processed_total Total transaction jobs evaluated by chain-worker",
      "# TYPE certchain_worker_jobs_processed_total counter",
      `certchain_worker_jobs_processed_total ${snap.jobsProcessed}`,
      "# HELP certchain_worker_jobs_confirmed_total Total transaction jobs confirmed on-chain",
      "# TYPE certchain_worker_jobs_confirmed_total counter",
      `certchain_worker_jobs_confirmed_total ${snap.jobsConfirmed}`,
      "# HELP certchain_worker_jobs_failed_total Total transaction jobs permanently failed",
      "# TYPE certchain_worker_jobs_failed_total counter",
      `certchain_worker_jobs_failed_total ${snap.jobsFailed}`,
      "# HELP certchain_worker_retries_total Total retry attempts triggered by RPC or pending receipts",
      "# TYPE certchain_worker_retries_total counter",
      `certchain_worker_retries_total ${snap.retriesTotal}`,
      "# HELP certchain_worker_events_indexed_total Total unique chain events indexed",
      "# TYPE certchain_worker_events_indexed_total counter",
      `certchain_worker_events_indexed_total ${snap.eventsIndexed}`,
      "# HELP certchain_worker_events_deduplicated_total Total duplicate chain events skipped idempotently",
      "# TYPE certchain_worker_events_deduplicated_total counter",
      `certchain_worker_events_deduplicated_total ${snap.eventsDeduplicated}`,
      "# HELP certchain_worker_rpc_errors_total Total EVM RPC connectivity or timeout errors",
      "# TYPE certchain_worker_rpc_errors_total counter",
      `certchain_worker_rpc_errors_total ${snap.rpcErrorsTotal}`,
      "# HELP certchain_worker_backfill_runs_total Total event backfill sync cycles completed",
      "# TYPE certchain_worker_backfill_runs_total counter",
      `certchain_worker_backfill_runs_total ${snap.backfillRunsTotal}`,
      "# HELP certchain_worker_last_indexed_block Highest EVM block number synced by checkpoint",
      "# TYPE certchain_worker_last_indexed_block gauge",
      `certchain_worker_last_indexed_block ${snap.lastIndexedBlock}`,
      "# HELP certchain_worker_last_recovery_duration_ms Duration of the most recent startup/pending recovery sweep in ms",
      "# TYPE certchain_worker_last_recovery_duration_ms gauge",
      `certchain_worker_last_recovery_duration_ms ${snap.lastRecoveryDurationMs}`,
    ];
    return `${lines.join("\n")}\n`;
  }
}
