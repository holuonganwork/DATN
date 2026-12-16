import { Queue, Worker } from "bullmq";
import IORedis from "ioredis";
import { buildWorkerRedisOptions } from "./config";
import { WorkerLogger } from "./logger";
import { ChainReconciler, ChainTxJobPayload } from "./reconciler";

export const CHAIN_QUEUES = {
  PUBLISH: "certchain-publish-tx",
  REVOKE: "certchain-revoke-tx",
} as const;

export interface WorkerQueueManagerOptions {
  redisUrl: string;
  reconciler: ChainReconciler;
  logger: WorkerLogger;
  maxRetries: number;
  backoffMs: number;
}

export class WorkerQueueManager {
  readonly connection: IORedis;
  private readonly publishQueue: Queue<ChainTxJobPayload>;
  private readonly revokeQueue: Queue<ChainTxJobPayload>;
  private readonly publishWorker: Worker<ChainTxJobPayload>;
  private readonly revokeWorker: Worker<ChainTxJobPayload>;
  private readonly logger: WorkerLogger;
  private readonly maxRetries: number;
  private readonly backoffMs: number;

  constructor(options: WorkerQueueManagerOptions) {
    this.logger = options.logger;
    this.maxRetries = options.maxRetries;
    this.backoffMs = options.backoffMs;
    this.connection = new IORedis(options.redisUrl, buildWorkerRedisOptions(options.redisUrl));
    this.connection.on("error", (err) => {
      this.logger.warn("redis_connection_error", "worker-redis", { message: err.message });
    });

    this.publishQueue = new Queue<ChainTxJobPayload>(CHAIN_QUEUES.PUBLISH, {
      connection: this.connection,
    });
    this.revokeQueue = new Queue<ChainTxJobPayload>(CHAIN_QUEUES.REVOKE, {
      connection: this.connection,
    });

    const processor = async (job: { data: ChainTxJobPayload; id?: string }) => {
      return options.reconciler.processTransactionJob(job.data);
    };

    this.publishWorker = new Worker<ChainTxJobPayload>(CHAIN_QUEUES.PUBLISH, processor, {
      connection: this.connection,
      concurrency: 4,
    });
    this.revokeWorker = new Worker<ChainTxJobPayload>(CHAIN_QUEUES.REVOKE, processor, {
      connection: this.connection,
      concurrency: 4,
    });

    for (const worker of [this.publishWorker, this.revokeWorker]) {
      worker.on("failed", (job, err) => {
        this.logger.warn("bullmq_job_failed", job?.data.correlationId ?? "worker-bullmq", {
          jobId: job?.id,
          attemptsMade: job?.attemptsMade,
          message: err.message,
        });
      });
    }
  }

  async enqueuePublishCheck(payload: ChainTxJobPayload): Promise<void> {
    await this.addIdempotentJob(this.publishQueue, payload);
  }

  async enqueueRevokeCheck(payload: ChainTxJobPayload): Promise<void> {
    await this.addIdempotentJob(this.revokeQueue, payload);
  }

  private async addIdempotentJob(
    queue: Queue<ChainTxJobPayload>,
    payload: ChainTxJobPayload,
  ): Promise<void> {
    const jobId = `tx_${payload.transactionId}`;
    const existing = await queue.getJob(jobId);
    if (existing) {
      const state = await existing.getState();
      if (state === "completed" || state === "failed") {
        await existing.remove();
      } else {
        return;
      }
    }
    await queue.add("verify-tx", payload, {
      jobId,
      attempts: this.maxRetries,
      backoff: { type: "exponential", delay: this.backoffMs },
      removeOnComplete: 200,
      removeOnFail: 500,
    });
  }

  async pingRedis(): Promise<boolean> {
    const pong = await this.connection.ping();
    return pong === "PONG";
  }

  async close(): Promise<void> {
    await Promise.allSettled([
      this.publishWorker.close(),
      this.revokeWorker.close(),
      this.publishQueue.close(),
      this.revokeQueue.close(),
    ]);
    await this.connection.quit().catch(() => {
      this.connection.disconnect();
    });
  }
}
