import {
  BatchStatus,
  BlockchainOperation,
  BlockchainTransaction,
  BlockchainTxStatus,
  CredentialStatus,
  Prisma,
  PrismaClient,
} from "@prisma/client";
import {
  BlockchainEventReader,
  BlockchainTxVerifier,
  DecodedChainEvent,
  VerifySubmissionResult,
} from "@certchain/blockchain";
import { ulid } from "ulid";
import { WorkerLogger } from "./logger";
import { WorkerMetrics } from "./metrics";

export class RetryableChainError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = "RetryableChainError";
  }
}

export interface ChainTxJobPayload {
  transactionId: string;
  correlationId?: string;
}

export interface SyncEventsSummary {
  ok: boolean;
  fromBlock: number;
  toBlock: number;
  indexedCount: number;
  deduplicatedCount: number;
}

export interface RecoverySweepSummary {
  scanned: number;
  confirmed: number;
  failed: number;
  retrying: number;
  durationMs: number;
}

export interface ChainReconcilerOptions {
  prisma: PrismaClient;
  gateway: BlockchainTxVerifier & BlockchainEventReader;
  chainId: number;
  registryAddress: string;
  blockChunkSize?: number;
  logger: WorkerLogger;
  metrics: WorkerMetrics;
}

export class ChainReconciler {
  private readonly prisma: PrismaClient;
  private readonly gateway: BlockchainTxVerifier & BlockchainEventReader;
  private readonly chainId: number;
  private readonly registryAddress: string;
  private readonly blockChunkSize: number;
  private readonly logger: WorkerLogger;
  private readonly metrics: WorkerMetrics;
  private syncInFlight: Promise<SyncEventsSummary> | null = null;

  constructor(options: ChainReconcilerOptions) {
    this.prisma = options.prisma;
    this.gateway = options.gateway;
    this.chainId = options.chainId;
    this.registryAddress = options.registryAddress.toLowerCase();
    this.blockChunkSize = options.blockChunkSize ?? 500;
    this.logger = options.logger;
    this.metrics = options.metrics;
  }

  async processTransactionJob(job: ChainTxJobPayload): Promise<"CONFIRMED" | "FAILED" | "SKIPPED"> {
    const txRecord = await this.prisma.blockchainTransaction.findUnique({
      where: { id: job.transactionId },
    });
    if (!txRecord) {
      this.logger.warn("tx_job_not_found", job.correlationId ?? "worker-job", {
        transactionId: job.transactionId,
      });
      return "SKIPPED";
    }

    const correlationId = job.correlationId || txRecord.correlationId || `wkr_${ulid()}`;

    if (txRecord.status === BlockchainTxStatus.CONFIRMED) {
      this.metrics.jobsProcessed += 1;
      return "SKIPPED";
    }
    if (txRecord.status === BlockchainTxStatus.FAILED) {
      this.metrics.jobsProcessed += 1;
      return "SKIPPED";
    }
    if (!txRecord.txHash) {
      this.logger.warn("tx_job_missing_hash", correlationId, { transactionId: txRecord.id });
      return "SKIPPED";
    }

    this.metrics.jobsProcessed += 1;
    const context = await this.loadContext(txRecord);
    const verification = await this.gateway.verifyTransactionSubmission({
      operation: txRecord.operation,
      txHash: txRecord.txHash,
      chainId: txRecord.chainId,
      registryAddress: txRecord.registryAddress,
      issuerId: txRecord.organizationId,
      batchId: context.batchId,
      merkleRoot: context.merkleRoot,
      leaf: context.leaf,
    });

    if (verification.status === "CONFIRMED") {
      await this.applyConfirmedTransaction(txRecord, verification, correlationId);
      this.metrics.jobsConfirmed += 1;
      this.logger.info("tx_job_confirmed", correlationId, {
        transactionId: txRecord.id,
        txHash: txRecord.txHash,
        blockNumber: verification.blockNumber,
      });
      return "CONFIRMED";
    }

    if (verification.status === "FAILED") {
      await this.applyFailedTransaction(txRecord, verification, correlationId);
      this.metrics.jobsFailed += 1;
      this.logger.warn("tx_job_failed", correlationId, {
        transactionId: txRecord.id,
        txHash: txRecord.txHash,
        failureCode: verification.failureCode,
      });
      return "FAILED";
    }

    // PENDING or UNAVAILABLE: NEVER promote batch/tx to CONFIRMED
    const nextStatus =
      verification.status === "UNAVAILABLE"
        ? BlockchainTxStatus.UNKNOWN
        : BlockchainTxStatus.SUBMITTED;
    if (verification.status === "UNAVAILABLE") {
      this.metrics.rpcErrorsTotal += 1;
    }
    this.metrics.retriesTotal += 1;

    await this.prisma.blockchainTransaction.update({
      where: { id: txRecord.id },
      data: {
        status: nextStatus,
        correlationId,
        retryCount: { increment: 1 },
        failureCode: verification.failureCode ?? null,
        failureMessage: verification.failureMessage ?? null,
      },
    });

    this.logger.warn("tx_job_retry_scheduled", correlationId, {
      transactionId: txRecord.id,
      status: nextStatus,
      failureCode: verification.failureCode,
    });

    throw new RetryableChainError(
      verification.failureMessage ?? `Transaction ${txRecord.id} is ${nextStatus}`,
      verification.failureCode ?? nextStatus,
    );
  }

  async syncChainEvents(correlationId = `sync_${ulid()}`): Promise<SyncEventsSummary> {
    if (this.syncInFlight) {
      return this.syncInFlight;
    }
    this.syncInFlight = this.executeSyncChainEvents(correlationId).finally(() => {
      this.syncInFlight = null;
    });
    return this.syncInFlight;
  }

  async recoverPendingTransactions(
    correlationId = `rec_${ulid()}`,
  ): Promise<RecoverySweepSummary> {
    const started = performance.now();
    const pendingTxs = await this.prisma.blockchainTransaction.findMany({
      where: {
        chainId: this.chainId,
        registryAddress: this.registryAddress,
        status: { in: [BlockchainTxStatus.SUBMITTED, BlockchainTxStatus.UNKNOWN] },
        txHash: { not: null },
      },
      orderBy: { createdAt: "asc" },
    });

    let confirmed = 0;
    let failed = 0;
    let retrying = 0;

    for (const txRecord of pendingTxs) {
      try {
        const verdict = await this.processTransactionJob({
          transactionId: txRecord.id,
          correlationId,
        });
        if (verdict === "CONFIRMED") confirmed += 1;
        else if (verdict === "FAILED") failed += 1;
      } catch (error) {
        if (error instanceof RetryableChainError) {
          retrying += 1;
        } else {
          this.logger.error("recovery_tx_error", correlationId, {
            transactionId: txRecord.id,
            message: error instanceof Error ? error.message : String(error),
          });
          retrying += 1;
        }
      }
    }

    const durationMs = Math.round((performance.now() - started) * 100) / 100;
    this.metrics.lastRecoveryDurationMs = durationMs;
    this.logger.info("recovery_sweep_completed", correlationId, {
      scanned: pendingTxs.length,
      confirmed,
      failed,
      retrying,
      durationMs,
    });

    return {
      scanned: pendingTxs.length,
      confirmed,
      failed,
      retrying,
      durationMs,
    };
  }

  private async executeSyncChainEvents(correlationId: string): Promise<SyncEventsSummary> {
    const checkpoint = await this.ensureCheckpoint();
    const startBlock = checkpoint.lastProcessedBlock;

    let latestBlock: number;
    try {
      latestBlock = await this.gateway.getLatestBlockNumber(this.chainId);
    } catch (error) {
      this.metrics.rpcErrorsTotal += 1;
      this.logger.error("indexer_rpc_unavailable", correlationId, {
        chainId: this.chainId,
        message: error instanceof Error ? error.message : String(error),
      });
      return {
        ok: false,
        fromBlock: startBlock,
        toBlock: startBlock,
        indexedCount: 0,
        deduplicatedCount: 0,
      };
    }

    if (latestBlock < startBlock) {
      return {
        ok: true,
        fromBlock: startBlock,
        toBlock: startBlock,
        indexedCount: 0,
        deduplicatedCount: 0,
      };
    }

    let indexedCount = 0;
    let deduplicatedCount = 0;
    let cursorBlock = startBlock;
    let cursorLogIndex = checkpoint.lastProcessedLogIndex;

    for (let chunkFrom = startBlock; chunkFrom <= latestBlock; chunkFrom += this.blockChunkSize) {
      const chunkTo = Math.min(latestBlock, chunkFrom + this.blockChunkSize - 1);
      let events: DecodedChainEvent[];
      try {
        events = await this.gateway.getRegistryEvents({
          chainId: this.chainId,
          registryAddress: this.registryAddress,
          fromBlock: chunkFrom,
          toBlock: chunkTo,
        });
      } catch (error) {
        this.metrics.rpcErrorsTotal += 1;
        this.logger.error("indexer_get_logs_failed", correlationId, {
          fromBlock: chunkFrom,
          toBlock: chunkTo,
          message: error instanceof Error ? error.message : String(error),
        });
        return {
          ok: false,
          fromBlock: startBlock,
          toBlock: cursorBlock,
          indexedCount,
          deduplicatedCount,
        };
      }

      for (const ev of events) {
        const outcome = await this.processIndexedEvent(ev, correlationId);
        if (outcome === "INDEXED") {
          indexedCount += 1;
        } else {
          deduplicatedCount += 1;
        }
        if (
          ev.blockNumber > cursorBlock ||
          (ev.blockNumber === cursorBlock && ev.logIndex > cursorLogIndex)
        ) {
          cursorBlock = ev.blockNumber;
          cursorLogIndex = ev.logIndex;
        }
      }

      if (chunkTo > cursorBlock) {
        cursorBlock = chunkTo;
        cursorLogIndex = -1;
      }

      await this.prisma.indexerCheckpoint.update({
        where: {
          chainId_contractAddress: {
            chainId: this.chainId,
            contractAddress: this.registryAddress,
          },
        },
        data: {
          lastProcessedBlock: cursorBlock,
          lastProcessedLogIndex: cursorLogIndex,
          lastSyncedAt: new Date(),
        },
      });
      this.metrics.lastIndexedBlock = cursorBlock;
    }

    this.metrics.backfillRunsTotal += 1;
    if (indexedCount > 0 || deduplicatedCount > 0) {
      this.logger.info("indexer_sync_completed", correlationId, {
        fromBlock: startBlock,
        toBlock: cursorBlock,
        indexedCount,
        deduplicatedCount,
      });
    }

    return {
      ok: true,
      fromBlock: startBlock,
      toBlock: cursorBlock,
      indexedCount,
      deduplicatedCount,
    };
  }

  private async processIndexedEvent(
    ev: DecodedChainEvent,
    correlationId: string,
  ): Promise<"INDEXED" | "DEDUPLICATED"> {
    const normalizedContract = ev.contractAddress.toLowerCase();
    const normalizedTxHash = ev.txHash.toLowerCase();
    const now = new Date();

    return this.prisma.$transaction(async (tx) => {
      const inserted = await tx.chainEvent.createMany({
        data: [
          {
            id: `cev_${ulid()}`,
            chainId: ev.chainId,
            contractAddress: normalizedContract,
            blockNumber: ev.blockNumber,
            txHash: normalizedTxHash,
            logIndex: ev.logIndex,
            eventName: ev.eventName,
            payloadJson: ev.payload as Prisma.InputJsonValue,
            processedAt: null,
          },
        ],
        skipDuplicates: true,
      });

      const existing = await tx.chainEvent.findUniqueOrThrow({
        where: {
          chainId_contractAddress_txHash_logIndex: {
            chainId: ev.chainId,
            contractAddress: normalizedContract,
            txHash: normalizedTxHash,
            logIndex: ev.logIndex,
          },
        },
      });

      if (inserted.count === 0 && existing.processedAt !== null) {
        this.metrics.eventsDeduplicated += 1;
        return "DEDUPLICATED";
      }

      await this.reconcileEventDomainState(tx, ev, correlationId, now);
      await tx.chainEvent.update({
        where: { id: existing.id },
        data: { processedAt: now },
      });
      this.metrics.eventsIndexed += 1;
      return "INDEXED";
    });
  }

  private async reconcileEventDomainState(
    tx: Prisma.TransactionClient,
    ev: DecodedChainEvent,
    correlationId: string,
    processedAt: Date,
  ): Promise<void> {
    const txHash = ev.txHash.toLowerCase();

    if (ev.eventName === "BatchPublished") {
      const batchId = String(ev.payload.batchId ?? "");
      const issuerId = String(ev.payload.issuerId ?? "");
      const merkleRoot = String(ev.payload.merkleRoot ?? "").toLowerCase();
      if (!batchId || !merkleRoot) {
        return;
      }

      const batch = await tx.batch.findUnique({ where: { id: batchId } });
      if (
        !batch ||
        batch.organizationId !== issuerId ||
        (batch.merkleRoot ?? "").toLowerCase() !== merkleRoot
      ) {
        return;
      }

      const publishedAtSec = Number(ev.payload.publishedAt ?? 0);
      const confirmedAt = publishedAtSec > 0 ? new Date(publishedAtSec * 1000) : processedAt;

      const updatedBatch = await tx.batch.updateMany({
        where: { id: batch.id, status: { not: BatchStatus.CONFIRMED } },
        data: {
          status: BatchStatus.CONFIRMED,
          issuanceRef: txHash,
          confirmedAt,
          failureCode: null,
        },
      });

      await tx.credential.updateMany({
        where: { batchId: batch.id, status: CredentialStatus.PREPARED },
        data: { status: CredentialStatus.ISSUED },
      });

      await tx.blockchainTransaction.updateMany({
        where: {
          batchId: batch.id,
          operation: BlockchainOperation.PUBLISH_BATCH,
          OR: [{ txHash }, { txHash: null }],
          status: { not: BlockchainTxStatus.CONFIRMED },
        },
        data: {
          txHash,
          status: BlockchainTxStatus.CONFIRMED,
          blockNumber: ev.blockNumber,
          confirmedAt,
          failureCode: null,
          failureMessage: null,
        },
      });

      if (updatedBatch.count > 0) {
        await tx.auditLog.create({
          data: {
            id: `aud_${ulid()}`,
            organizationId: batch.organizationId,
            action: "WORKER_BATCH_CONFIRMED",
            aggregateType: "BATCH",
            aggregateId: batch.id,
            correlationId,
            detail: `Worker indexer xác nhận neo lô ${batch.code} từ event block #${ev.blockNumber}`,
            metadataRedacted: {
              txHash,
              blockNumber: ev.blockNumber,
              logIndex: ev.logIndex,
            },
          },
        });
      }
      return;
    }

    if (ev.eventName === "CredentialRevoked") {
      const batchId = String(ev.payload.batchId ?? "");
      const leaf = String(ev.payload.leaf ?? "").toLowerCase();
      if (!batchId || !leaf) {
        return;
      }

      const cred = await tx.credential.findUnique({
        where: { batchId_leaf: { batchId, leaf } },
      });
      if (!cred) {
        return;
      }

      const revokedAtSec = Number(ev.payload.revokedAt ?? 0);
      const revokedAt = revokedAtSec > 0 ? new Date(revokedAtSec * 1000) : processedAt;

      const updatedCred = await tx.credential.updateMany({
        where: { id: cred.id, status: CredentialStatus.ISSUED },
        data: {
          status: CredentialStatus.REVOKED,
          revokedAt,
          revocationReason: cred.revocationReason ?? "Thu hồi trên blockchain (indexer)",
        },
      });

      await tx.blockchainTransaction.updateMany({
        where: {
          credentialId: cred.id,
          operation: BlockchainOperation.REVOKE_CREDENTIAL,
          OR: [{ txHash }, { txHash: null }],
          status: { not: BlockchainTxStatus.CONFIRMED },
        },
        data: {
          txHash,
          status: BlockchainTxStatus.CONFIRMED,
          blockNumber: ev.blockNumber,
          confirmedAt: revokedAt,
          failureCode: null,
          failureMessage: null,
        },
      });

      if (updatedCred.count > 0) {
        await tx.auditLog.create({
          data: {
            id: `aud_${ulid()}`,
            organizationId: cred.organizationId,
            action: "WORKER_CREDENTIAL_REVOKED",
            aggregateType: "CREDENTIAL",
            aggregateId: cred.id,
            correlationId,
            detail: `Worker indexer đồng bộ thu hồi chứng chỉ ${cred.code} từ event block #${ev.blockNumber}`,
            metadataRedacted: {
              txHash,
              blockNumber: ev.blockNumber,
              logIndex: ev.logIndex,
            },
          },
        });
      }
    }
  }

  private async ensureCheckpoint() {
    const existing = await this.prisma.indexerCheckpoint.findUnique({
      where: {
        chainId_contractAddress: {
          chainId: this.chainId,
          contractAddress: this.registryAddress,
        },
      },
    });
    if (existing) {
      return existing;
    }
    return this.prisma.indexerCheckpoint.create({
      data: {
        id: `chk_${ulid()}`,
        chainId: this.chainId,
        contractAddress: this.registryAddress,
        lastProcessedBlock: 0,
        lastProcessedLogIndex: -1,
      },
    });
  }

  private async loadContext(
    txRecord: BlockchainTransaction,
  ): Promise<{ batchId: string; merkleRoot?: string; leaf?: string }> {
    if (txRecord.operation === BlockchainOperation.PUBLISH_BATCH) {
      const batch = await this.prisma.batch.findUniqueOrThrow({
        where: { id: txRecord.batchId ?? "" },
      });
      return { batchId: batch.id, merkleRoot: batch.merkleRoot ?? undefined };
    }
    const cred = await this.prisma.credential.findUniqueOrThrow({
      where: { id: txRecord.credentialId ?? "" },
    });
    return { batchId: cred.batchId, leaf: cred.leaf };
  }

  private async applyConfirmedTransaction(
    txRecord: BlockchainTransaction,
    verification: VerifySubmissionResult,
    correlationId: string,
  ): Promise<void> {
    const confirmedAt = verification.confirmedAt ?? new Date();
    const txHash = (txRecord.txHash ?? "").toLowerCase();

    await this.prisma.$transaction(async (tx) => {
      for (const ev of verification.events) {
        const inserted = await tx.chainEvent.createMany({
          data: [
            {
              id: `cev_${ulid()}`,
              chainId: ev.chainId,
              contractAddress: ev.contractAddress.toLowerCase(),
              blockNumber: ev.blockNumber,
              txHash: ev.txHash.toLowerCase(),
              logIndex: ev.logIndex,
              eventName: ev.eventName,
              payloadJson: ev.payload as Prisma.InputJsonValue,
              processedAt: confirmedAt,
            },
          ],
          skipDuplicates: true,
        });
        if (inserted.count === 1) {
          this.metrics.eventsIndexed += 1;
        } else {
          this.metrics.eventsDeduplicated += 1;
          await tx.chainEvent.updateMany({
            where: {
              chainId: ev.chainId,
              contractAddress: ev.contractAddress.toLowerCase(),
              txHash: ev.txHash.toLowerCase(),
              logIndex: ev.logIndex,
              processedAt: null,
            },
            data: { processedAt: confirmedAt },
          });
        }
      }

      const lockedTx = await tx.blockchainTransaction.updateMany({
        where: {
          id: txRecord.id,
          status: { not: BlockchainTxStatus.CONFIRMED },
        },
        data: {
          status: BlockchainTxStatus.CONFIRMED,
          blockNumber: verification.blockNumber,
          receiptJson: (verification.receipt ?? {}) as Prisma.InputJsonValue,
          failureCode: null,
          failureMessage: null,
          confirmedAt,
          correlationId,
        },
      });

      if (lockedTx.count === 0) {
        return;
      }

      if (txRecord.operation === BlockchainOperation.PUBLISH_BATCH && txRecord.batchId) {
        await tx.credential.updateMany({
          where: { batchId: txRecord.batchId, status: CredentialStatus.PREPARED },
          data: { status: CredentialStatus.ISSUED },
        });
        await tx.batch.updateMany({
          where: { id: txRecord.batchId, status: { not: BatchStatus.CONFIRMED } },
          data: {
            status: BatchStatus.CONFIRMED,
            issuanceRef: txHash,
            confirmedAt,
            failureCode: null,
          },
        });
        await tx.auditLog.create({
          data: {
            id: `aud_${ulid()}`,
            organizationId: txRecord.organizationId,
            action: "WORKER_BATCH_CONFIRMED",
            aggregateType: "BATCH",
            aggregateId: txRecord.batchId,
            correlationId,
            detail: `Worker xác nhận receipt neo lô trên chuỗi (${txHash})`,
            metadataRedacted: {
              transactionId: txRecord.id,
              txHash,
              blockNumber: verification.blockNumber,
            },
          },
        });
      } else if (
        txRecord.operation === BlockchainOperation.REVOKE_CREDENTIAL &&
        txRecord.credentialId
      ) {
        const reason = txRecord.reason ?? "Thu hồi trên blockchain";
        await tx.credential.updateMany({
          where: { id: txRecord.credentialId, status: CredentialStatus.ISSUED },
          data: {
            status: CredentialStatus.REVOKED,
            revokedAt: confirmedAt,
            revocationReason: reason,
          },
        });
        await tx.auditLog.create({
          data: {
            id: `aud_${ulid()}`,
            organizationId: txRecord.organizationId,
            action: "WORKER_CREDENTIAL_REVOKED",
            aggregateType: "CREDENTIAL",
            aggregateId: txRecord.credentialId,
            correlationId,
            detail: `Worker xác nhận thu hồi chứng chỉ trên chuỗi (${txHash})`,
            metadataRedacted: {
              transactionId: txRecord.id,
              txHash,
              blockNumber: verification.blockNumber,
            },
          },
        });
      }
    });
  }

  private async applyFailedTransaction(
    txRecord: BlockchainTransaction,
    verification: VerifySubmissionResult,
    correlationId: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const locked = await tx.blockchainTransaction.updateMany({
        where: {
          id: txRecord.id,
          status: { notIn: [BlockchainTxStatus.CONFIRMED, BlockchainTxStatus.FAILED] },
        },
        data: {
          status: BlockchainTxStatus.FAILED,
          blockNumber: verification.blockNumber,
          receiptJson: (verification.receipt ?? {}) as Prisma.InputJsonValue,
          failureCode: verification.failureCode ?? "RECEIPT_NOT_CONFIRMED",
          failureMessage: verification.failureMessage ?? "Receipt giao dịch không hợp lệ",
          correlationId,
        },
      });
      if (locked.count === 0) {
        return;
      }

      if (txRecord.operation === BlockchainOperation.PUBLISH_BATCH && txRecord.batchId) {
        await tx.batch.updateMany({
          where: { id: txRecord.batchId, status: BatchStatus.PENDING_CHAIN },
          data: {
            status: BatchStatus.FAILED,
            failureCode: verification.failureCode ?? "RECEIPT_NOT_CONFIRMED",
          },
        });
      }

      await tx.auditLog.create({
        data: {
          id: `aud_${ulid()}`,
          organizationId: txRecord.organizationId,
          action: "WORKER_CHAIN_TX_FAILED",
          aggregateType:
            txRecord.operation === BlockchainOperation.PUBLISH_BATCH ? "BATCH" : "CREDENTIAL",
          aggregateId: txRecord.batchId ?? txRecord.credentialId ?? txRecord.id,
          correlationId,
          detail: `Worker xác nhận giao dịch thất bại (${verification.failureCode ?? "RECEIPT_NOT_CONFIRMED"})`,
          metadataRedacted: {
            transactionId: txRecord.id,
            txHash: txRecord.txHash,
            failureCode: verification.failureCode,
          },
        },
      });
    });
  }
}
