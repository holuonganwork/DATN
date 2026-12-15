import { HttpStatus, Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  BatchStatus,
  BlockchainOperation,
  BlockchainTransaction,
  BlockchainTxStatus,
  CredentialStatus,
  Prisma,
  Role,
} from "@prisma/client";
import {
  BlockchainTxVerifier,
  DecodedChainEvent,
  VerifySubmissionResult,
} from "@certchain/blockchain";
import { normalizeAddress } from "@certchain/credential-core";
import { AuthenticatedUser } from "../../common/auth/auth-user.interface";
import { assertOrgScope } from "../../common/auth/org-scope";
import { AppError } from "../../common/errors/app-error";
import { ERROR_CODES } from "../../common/errors/error-codes";
import { ID_GENERATOR_PORT, IdGenerator, UlidGenerator } from "../../common/id-generator";
import { AppEnv } from "../../config/env.schema";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { BLOCKCHAIN_GATEWAY } from "./blockchain.tokens";
import { CHAIN_JOB_QUEUE, ChainJobQueue, NoopChainJobQueue } from "./chain-queue.port";
import { SubmitChainTxDto } from "./dto/submit-chain-tx.dto";

export interface BlockchainTransactionResponse {
  id: string;
  operation: BlockchainOperation;
  chainId: number;
  registryAddress: string;
  organizationId: string;
  batchId: string | null;
  credentialId: string | null;
  walletAddress: string;
  txHash: string | null;
  status: BlockchainTxStatus;
  blockNumber: number | null;
  failureCode: string | null;
  failureMessage: string | null;
  confirmedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export const mapBlockchainTransaction = (
  tx: BlockchainTransaction,
): BlockchainTransactionResponse => ({
  id: tx.id,
  operation: tx.operation,
  chainId: tx.chainId,
  registryAddress: tx.registryAddress,
  organizationId: tx.organizationId,
  batchId: tx.batchId,
  credentialId: tx.credentialId,
  walletAddress: tx.walletAddress,
  txHash: tx.txHash,
  status: tx.status,
  blockNumber: tx.blockNumber,
  failureCode: tx.failureCode,
  failureMessage: tx.failureMessage,
  confirmedAt: tx.confirmedAt?.toISOString() ?? null,
  createdAt: tx.createdAt.toISOString(),
  updatedAt: tx.updatedAt.toISOString(),
});

@Injectable()
export class ChainSubmissionsService {
  private readonly logger = new Logger(ChainSubmissionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppEnv, true>,
    private readonly auditService: AuditService,
    @Inject(BLOCKCHAIN_GATEWAY) private readonly gateway: BlockchainTxVerifier,
    @Optional()
    @Inject(ID_GENERATOR_PORT)
    private readonly idGenerator: IdGenerator = new UlidGenerator(),
    @Optional()
    @Inject(CHAIN_JOB_QUEUE)
    private readonly chainQueue: ChainJobQueue = new NoopChainJobQueue(),
  ) {}

  async findOne(user: AuthenticatedUser, id: string): Promise<BlockchainTransactionResponse> {
    const tx = await this.prisma.blockchainTransaction.findUnique({ where: { id } });
    if (!tx) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ERROR_CODES.NOT_FOUND,
        "Không tìm thấy giao dịch blockchain",
      );
    }
    if (user.role !== Role.SYSTEM_ADMIN) {
      assertOrgScope(user, tx.organizationId);
    }
    return mapBlockchainTransaction(tx);
  }

  async submit(
    actor: AuthenticatedUser,
    dto: SubmitChainTxDto,
    correlationId: string,
  ): Promise<{ transaction: BlockchainTransactionResponse; pending: boolean }> {
    const expectedChainId = this.config.get("ANCHOR_CHAIN_ID", { infer: true });
    const expectedRegistry = normalizeAddress(
      this.config.get("ANCHOR_REGISTRY_ADDRESS", { infer: true }),
    );
    const providedRegistry = normalizeAddress(dto.registryAddress);

    if (dto.chainId !== expectedChainId || providedRegistry !== expectedRegistry) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ERROR_CODES.CHAIN_MISMATCH,
        `Mạng hoặc địa chỉ hợp đồng không khớp cấu hình tin cậy (chainId=${expectedChainId})`,
      );
    }

    const targetTx = await this.resolveTargetTransaction(dto);
    assertOrgScope(actor, targetTx.organizationId);

    if (dto.rejected) {
      const rejectedTx = await this.markRejected(
        actor,
        targetTx,
        dto.failureReason?.trim() || "Người dùng từ chối ký giao dịch trên ví",
        correlationId,
      );
      return { transaction: mapBlockchainTransaction(rejectedTx), pending: false };
    }

    if (!dto.txHash) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ERROR_CODES.VALIDATION_ERROR,
        "Bắt buộc cung cấp txHash khi không từ chối ký",
      );
    }

    const normalizedTxHash = dto.txHash.toLowerCase();

    if (
      targetTx.status === BlockchainTxStatus.CONFIRMED &&
      targetTx.txHash?.toLowerCase() === normalizedTxHash
    ) {
      return { transaction: mapBlockchainTransaction(targetTx), pending: false };
    }

    const existingWithHash = await this.prisma.blockchainTransaction.findUnique({
      where: {
        chainId_txHash: {
          chainId: dto.chainId,
          txHash: normalizedTxHash,
        },
      },
    });
    if (existingWithHash && existingWithHash.id !== targetTx.id) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ERROR_CODES.CONFLICT,
        "txHash đã được sử dụng cho một giao dịch khác",
      );
    }

    // 1. Always persist SUBMITTED + PENDING_CHAIN first; never jump to CONFIRMED from txHash alone.
    await this.prisma.$transaction(async (tx) => {
      await tx.blockchainTransaction.update({
        where: { id: targetTx.id },
        data: {
          txHash: normalizedTxHash,
          status: BlockchainTxStatus.SUBMITTED,
          correlationId,
          failureCode: null,
          failureMessage: null,
        },
      });
      if (targetTx.operation === BlockchainOperation.PUBLISH_BATCH && targetTx.batchId) {
        await tx.batch.updateMany({
          where: {
            id: targetTx.batchId,
            status: { in: [BatchStatus.FROZEN, BatchStatus.FAILED, BatchStatus.PENDING_CHAIN] },
          },
          data: { status: BatchStatus.PENDING_CHAIN, failureCode: null },
        });
      }
      await this.auditService.record(tx, {
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorName: actor.displayName,
        organizationId: targetTx.organizationId,
        action: "CHAIN_TX_SUBMITTED",
        aggregateType:
          targetTx.operation === BlockchainOperation.PUBLISH_BATCH ? "BATCH" : "CREDENTIAL",
        aggregateId: targetTx.batchId ?? targetTx.credentialId ?? targetTx.id,
        correlationId,
        detail: `Ghi nhận txHash ${normalizedTxHash} cho ${targetTx.operation}`,
        metadata: {
          transactionId: targetTx.id,
          txHash: normalizedTxHash,
          chainId: dto.chainId,
        },
      });
    });

    const context = await this.loadVerificationContext(targetTx);
    const verification = await this.gateway.verifyTransactionSubmission({
      operation: targetTx.operation,
      txHash: normalizedTxHash,
      chainId: targetTx.chainId,
      registryAddress: targetTx.registryAddress,
      issuerId: targetTx.organizationId,
      batchId: context.batchId,
      merkleRoot: context.merkleRoot,
      leaf: context.leaf,
    });

    if (verification.status === "CONFIRMED") {
      const confirmed = await this.applyConfirmed(
        actor,
        targetTx,
        normalizedTxHash,
        verification,
        correlationId,
      );
      return { transaction: mapBlockchainTransaction(confirmed), pending: false };
    }

    if (verification.status === "PENDING" || verification.status === "UNAVAILABLE") {
      const nextStatus =
        verification.status === "PENDING"
          ? BlockchainTxStatus.SUBMITTED
          : BlockchainTxStatus.UNKNOWN;
      const pendingTx = await this.prisma.blockchainTransaction.update({
        where: { id: targetTx.id },
        data: {
          status: nextStatus,
          correlationId,
          failureCode: verification.failureCode ?? null,
          failureMessage: verification.failureMessage ?? null,
        },
      });
      try {
        await this.chainQueue.enqueueTxCheck({
          transactionId: targetTx.id,
          operation: targetTx.operation,
          chainId: targetTx.chainId,
          registryAddress: targetTx.registryAddress,
          txHash: normalizedTxHash,
          correlationId,
        });
      } catch (queueError) {
        this.logger.warn(
          `Unable to enqueue BullMQ check for tx=${targetTx.id}: ${queueError instanceof Error ? queueError.message : String(queueError)}`,
        );
      }
      return { transaction: mapBlockchainTransaction(pendingTx), pending: true };
    }

    // FAILED (reverted, contract mismatch, event mismatch, or wrong Merkle root)
    await this.applyFailed(actor, targetTx, normalizedTxHash, verification, correlationId);
    throw new AppError(
      HttpStatus.CONFLICT,
      ERROR_CODES.RECEIPT_NOT_CONFIRMED,
      verification.failureMessage ?? "Receipt giao dịch không hợp lệ hoặc bị revert trên chuỗi",
      {
        failureCode: verification.failureCode ?? "RECEIPT_NOT_CONFIRMED",
        txHash: normalizedTxHash,
        transactionId: targetTx.id,
      },
    );
  }

  private async resolveTargetTransaction(dto: SubmitChainTxDto): Promise<BlockchainTransaction> {
    if (dto.transactionId) {
      const byId = await this.prisma.blockchainTransaction.findUnique({
        where: { id: dto.transactionId },
      });
      if (!byId) {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          ERROR_CODES.NOT_FOUND,
          "Không tìm thấy transaction intent",
        );
      }
      return byId;
    }

    if (dto.batchId) {
      const byBatch = await this.prisma.blockchainTransaction.findFirst({
        where: { batchId: dto.batchId, operation: BlockchainOperation.PUBLISH_BATCH },
        orderBy: { createdAt: "desc" },
      });
      if (byBatch) {
        return byBatch;
      }
    }

    if (dto.credentialId) {
      const byCred = await this.prisma.blockchainTransaction.findFirst({
        where: { credentialId: dto.credentialId, operation: BlockchainOperation.REVOKE_CREDENTIAL },
        orderBy: { createdAt: "desc" },
      });
      if (byCred) {
        return byCred;
      }
    }

    throw new AppError(
      HttpStatus.NOT_FOUND,
      ERROR_CODES.NOT_FOUND,
      "Không tìm thấy transaction intent phù hợp cho batchId/credentialId",
    );
  }

  private async loadVerificationContext(
    targetTx: BlockchainTransaction,
  ): Promise<{ batchId: string; merkleRoot?: string; leaf?: string }> {
    if (targetTx.operation === BlockchainOperation.PUBLISH_BATCH) {
      const batch = await this.prisma.batch.findUniqueOrThrow({
        where: { id: targetTx.batchId ?? "" },
      });
      return { batchId: batch.id, merkleRoot: batch.merkleRoot ?? undefined };
    }

    const cred = await this.prisma.credential.findUniqueOrThrow({
      where: { id: targetTx.credentialId ?? "" },
    });
    return { batchId: cred.batchId, leaf: cred.leaf };
  }

  private async markRejected(
    actor: AuthenticatedUser,
    targetTx: BlockchainTransaction,
    reason: string,
    correlationId: string,
  ): Promise<BlockchainTransaction> {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.blockchainTransaction.update({
        where: { id: targetTx.id },
        data: {
          status: BlockchainTxStatus.FAILED,
          failureCode: "USER_REJECTED_SIGNATURE",
          failureMessage: reason,
        },
      });
      await this.auditService.record(tx, {
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorName: actor.displayName,
        organizationId: targetTx.organizationId,
        action: "CHAIN_TX_REJECTED",
        aggregateType:
          targetTx.operation === BlockchainOperation.PUBLISH_BATCH ? "BATCH" : "CREDENTIAL",
        aggregateId: targetTx.batchId ?? targetTx.credentialId ?? targetTx.id,
        correlationId,
        detail: `Từ chối ký giao dịch ${targetTx.operation}: ${reason}`,
        metadata: { transactionId: targetTx.id, failureCode: "USER_REJECTED_SIGNATURE" },
      });
      return updated;
    });
  }

  private async applyConfirmed(
    actor: AuthenticatedUser,
    targetTx: BlockchainTransaction,
    txHash: string,
    verification: VerifySubmissionResult,
    correlationId: string,
  ): Promise<BlockchainTransaction> {
    const confirmedAt = verification.confirmedAt ?? new Date();

    return this.prisma.$transaction(async (tx) => {
      await this.upsertChainEvents(tx, verification.events, confirmedAt);

      const updatedTx = await tx.blockchainTransaction.update({
        where: { id: targetTx.id },
        data: {
          txHash,
          status: BlockchainTxStatus.CONFIRMED,
          blockNumber: verification.blockNumber,
          receiptJson: (verification.receipt ?? {}) as Prisma.InputJsonValue,
          failureCode: null,
          failureMessage: null,
          confirmedAt,
        },
      });

      if (targetTx.operation === BlockchainOperation.PUBLISH_BATCH && targetTx.batchId) {
        await tx.credential.updateMany({
          where: { batchId: targetTx.batchId, status: CredentialStatus.PREPARED },
          data: { status: CredentialStatus.ISSUED },
        });
        await tx.batch.updateMany({
          where: { id: targetTx.batchId, status: { not: BatchStatus.CONFIRMED } },
          data: {
            status: BatchStatus.CONFIRMED,
            issuanceRef: txHash,
            confirmedAt,
            failureCode: null,
          },
        });
        await this.auditService.record(tx, {
          actorUserId: actor.userId,
          actorRole: actor.role,
          actorName: actor.displayName,
          organizationId: targetTx.organizationId,
          action: "BATCH_CONFIRMED",
          aggregateType: "BATCH",
          aggregateId: targetTx.batchId,
          correlationId,
          detail: `Xác nhận neo lô trên chuỗi (${txHash})`,
          metadata: {
            transactionId: targetTx.id,
            txHash,
            blockNumber: verification.blockNumber,
            mode: this.gateway.mode,
          },
        });
      } else if (
        targetTx.operation === BlockchainOperation.REVOKE_CREDENTIAL &&
        targetTx.credentialId
      ) {
        const reason = targetTx.reason ?? "Thu hồi trên blockchain";
        await tx.credential.updateMany({
          where: { id: targetTx.credentialId, status: CredentialStatus.ISSUED },
          data: {
            status: CredentialStatus.REVOKED,
            revokedAt: confirmedAt,
            revocationReason: reason,
          },
        });
        await this.auditService.record(tx, {
          actorUserId: actor.userId,
          actorRole: actor.role,
          actorName: actor.displayName,
          organizationId: targetTx.organizationId,
          action: "CREDENTIAL_REVOKED",
          aggregateType: "CREDENTIAL",
          aggregateId: targetTx.credentialId,
          correlationId,
          detail: `Xác nhận thu hồi chứng chỉ trên chuỗi (${txHash})`,
          metadata: {
            transactionId: targetTx.id,
            txHash,
            blockNumber: verification.blockNumber,
            reason,
          },
        });
      }

      return updatedTx;
    });
  }

  private async applyFailed(
    actor: AuthenticatedUser,
    targetTx: BlockchainTransaction,
    txHash: string,
    verification: VerifySubmissionResult,
    correlationId: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.blockchainTransaction.update({
        where: { id: targetTx.id },
        data: {
          txHash,
          status: BlockchainTxStatus.FAILED,
          blockNumber: verification.blockNumber,
          receiptJson: (verification.receipt ?? {}) as Prisma.InputJsonValue,
          failureCode: verification.failureCode ?? "RECEIPT_NOT_CONFIRMED",
          failureMessage: verification.failureMessage ?? "Receipt giao dịch không hợp lệ",
        },
      });

      if (targetTx.operation === BlockchainOperation.PUBLISH_BATCH && targetTx.batchId) {
        await tx.batch.updateMany({
          where: { id: targetTx.batchId, status: BatchStatus.PENDING_CHAIN },
          data: {
            status: BatchStatus.FAILED,
            failureCode: verification.failureCode ?? "RECEIPT_NOT_CONFIRMED",
          },
        });
      }

      await this.auditService.record(tx, {
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorName: actor.displayName,
        organizationId: targetTx.organizationId,
        action: "CHAIN_TX_FAILED",
        aggregateType:
          targetTx.operation === BlockchainOperation.PUBLISH_BATCH ? "BATCH" : "CREDENTIAL",
        aggregateId: targetTx.batchId ?? targetTx.credentialId ?? targetTx.id,
        correlationId,
        detail: `Xác minh receipt thất bại (${verification.failureCode ?? "RECEIPT_NOT_CONFIRMED"})`,
        metadata: {
          transactionId: targetTx.id,
          txHash,
          failureCode: verification.failureCode,
        },
      });
    });
  }

  private async upsertChainEvents(
    tx: Prisma.TransactionClient,
    events: DecodedChainEvent[],
    processedAt: Date,
  ): Promise<void> {
    for (const ev of events) {
      await tx.chainEvent.upsert({
        where: {
          chainId_contractAddress_txHash_logIndex: {
            chainId: ev.chainId,
            contractAddress: ev.contractAddress.toLowerCase(),
            txHash: ev.txHash.toLowerCase(),
            logIndex: ev.logIndex,
          },
        },
        update: {
          processedAt,
        },
        create: {
          id: this.idGenerator.next("cev"),
          chainId: ev.chainId,
          contractAddress: ev.contractAddress.toLowerCase(),
          blockNumber: ev.blockNumber,
          txHash: ev.txHash.toLowerCase(),
          logIndex: ev.logIndex,
          eventName: ev.eventName,
          payloadJson: ev.payload as Prisma.InputJsonValue,
          processedAt,
        },
      });
    }
  }
}
