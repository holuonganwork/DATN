import { PrismaClient } from "@prisma/client";
import { EvmBlockchainGateway, MockBlockchainGateway } from "@certchain/blockchain";
import { ulid } from "ulid";
import { normalizeWorkerDatabaseUrl, validateWorkerEnv } from "./config";
import { WorkerHealthServer } from "./health-server";
import { WorkerLogger } from "./logger";
import { WorkerMetrics } from "./metrics";
import { WorkerQueueManager } from "./queues";
import { ChainReconciler } from "./reconciler";

async function bootstrap(): Promise<void> {
  const env = validateWorkerEnv(process.env);
  const logger = new WorkerLogger();
  const metrics = new WorkerMetrics();
  const databaseUrl = normalizeWorkerDatabaseUrl(env.DATABASE_URL, Boolean(process.env.DYNO));
  const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  await prisma.$connect();

  const gateway =
    env.ISSUANCE_MODE === "evm"
      ? new EvmBlockchainGateway({
          rpcUrl: env.EVM_RPC_URL as string,
          timeoutMs: env.EVM_RPC_TIMEOUT_MS,
        })
      : new MockBlockchainGateway();

  const reconciler = new ChainReconciler({
    prisma,
    gateway,
    chainId: env.ANCHOR_CHAIN_ID,
    registryAddress: env.ANCHOR_REGISTRY_ADDRESS,
    blockChunkSize: env.INDEXER_BLOCK_CHUNK_SIZE,
    logger,
    metrics,
  });

  const queueManager = new WorkerQueueManager({
    redisUrl: env.REDIS_URL,
    reconciler,
    logger,
    maxRetries: env.WORKER_MAX_RETRIES,
    backoffMs: env.WORKER_RETRY_BACKOFF_MS,
  });

  const healthServer = new WorkerHealthServer({
    port: env.WORKER_HEALTH_PORT,
    prisma,
    pingRedis: () => queueManager.pingRedis(),
    chainId: env.ANCHOR_CHAIN_ID,
    registryAddress: env.ANCHOR_REGISTRY_ADDRESS,
    metrics,
  });

  const boundPort = await healthServer.start();
  const bootCorrelationId = `boot_${ulid()}`;

  logger.info("worker_started", bootCorrelationId, {
    mode: env.ISSUANCE_MODE,
    chainId: env.ANCHOR_CHAIN_ID,
    registryAddress: env.ANCHOR_REGISTRY_ADDRESS.toLowerCase(),
    healthPort: boundPort,
  });

  await reconciler.recoverPendingTransactions(bootCorrelationId);
  await reconciler.syncChainEvents(bootCorrelationId);

  const pollTimer = setInterval(() => {
    const tickCorrelationId = `poll_${ulid()}`;
    void reconciler.syncChainEvents(tickCorrelationId).catch((error: unknown) => {
      logger.error("worker_poll_error", tickCorrelationId, {
        message: error instanceof Error ? error.message : String(error),
      });
    });
  }, env.INDEXER_POLL_INTERVAL_MS);

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info("worker_stopping", `stop_${ulid()}`, { signal });
    clearInterval(pollTimer);
    await healthServer.close();
    await queueManager.close();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
}

bootstrap().catch((error: unknown) => {
  const message = error instanceof Error ? error.stack || error.message : String(error);
  process.stderr.write(`Chain worker failed to start: ${message}\n`);
  process.exit(1);
});
