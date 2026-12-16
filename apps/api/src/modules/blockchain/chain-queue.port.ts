import { Logger, OnModuleDestroy } from "@nestjs/common";
import { BlockchainOperation } from "@prisma/client";
import { Queue } from "bullmq";
import IORedis from "ioredis";
import { buildRedisConnectionOptions } from "../../config/heroku-env";

export const CHAIN_JOB_QUEUE = Symbol("CHAIN_JOB_QUEUE");

export const CHAIN_QUEUES = {
  PUBLISH: "certchain-publish-tx",
  REVOKE: "certchain-revoke-tx",
} as const;

export interface EnqueueChainTxInput {
  transactionId: string;
  operation: BlockchainOperation;
  chainId: number;
  registryAddress: string;
  txHash: string;
  correlationId: string;
}

export interface ChainJobQueue {
  enqueueTxCheck(input: EnqueueChainTxInput): Promise<void>;
}

export class NoopChainJobQueue implements ChainJobQueue {
  async enqueueTxCheck(_input: EnqueueChainTxInput): Promise<void> {
    return Promise.resolve();
  }
}

export class BullMqChainJobQueue implements ChainJobQueue, OnModuleDestroy {
  private readonly logger = new Logger(BullMqChainJobQueue.name);
  private readonly connection: IORedis;
  private readonly publishQueue: Queue<EnqueueChainTxInput>;
  private readonly revokeQueue: Queue<EnqueueChainTxInput>;

  constructor(redisUrl: string) {
    this.connection = new IORedis(redisUrl, buildRedisConnectionOptions(redisUrl));
    this.connection.on("error", (err) => {
      this.logger.warn(`Redis queue connection error: ${err.message}`);
    });
    this.publishQueue = new Queue<EnqueueChainTxInput>(CHAIN_QUEUES.PUBLISH, {
      connection: this.connection,
    });
    this.revokeQueue = new Queue<EnqueueChainTxInput>(CHAIN_QUEUES.REVOKE, {
      connection: this.connection,
    });
  }

  async enqueueTxCheck(input: EnqueueChainTxInput): Promise<void> {
    const queue =
      input.operation === BlockchainOperation.PUBLISH_BATCH ? this.publishQueue : this.revokeQueue;
    const jobId = `tx_${input.transactionId}`;
    const existing = await queue.getJob(jobId);
    if (existing) {
      const state = await existing.getState();
      if (state === "completed" || state === "failed") {
        await existing.remove();
      } else {
        return;
      }
    }

    await queue.add("verify-tx", input, {
      jobId,
      attempts: 5,
      backoff: { type: "exponential", delay: 1000 },
      removeOnComplete: 200,
      removeOnFail: 500,
    });
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.allSettled([this.publishQueue.close(), this.revokeQueue.close()]);
    await this.connection.quit().catch(() => {
      this.connection.disconnect();
    });
  }
}
