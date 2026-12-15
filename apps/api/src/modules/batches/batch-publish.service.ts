import { HttpStatus, Inject, Injectable, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  BatchStatus,
  BlockchainOperation,
  BlockchainTxStatus,
  CredentialStatus,
  IssuerWalletStatus,
  OrganizationStatus,
} from "@prisma/client";
import { BlockchainWalletReader, encodePublishBatchCalldata } from "@certchain/blockchain";
import { AuthenticatedUser } from "../../common/auth/auth-user.interface";
import { assertOrgScope } from "../../common/auth/org-scope";
import { AppError } from "../../common/errors/app-error";
import { ERROR_CODES } from "../../common/errors/error-codes";
import { ID_GENERATOR_PORT, IdGenerator, UlidGenerator } from "../../common/id-generator";
import { IdempotencyService } from "../../common/idempotency/idempotency.service";
import { AppEnv } from "../../config/env.schema";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { BLOCKCHAIN_GATEWAY } from "../blockchain/blockchain.tokens";
import { ISSUANCE_PORT, IssuancePort } from "../issuance/issuance.port";
import { MetricsService } from "../observability/metrics.service";
import { BatchResponse, mapBatch, runPolicy } from "./batch.mapper";
import { assertBatchPublishable } from "./batch.policy";

@Injectable()
export class BatchPublishService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppEnv, true>,
    private readonly auditService: AuditService,
    private readonly idempotencyService: IdempotencyService,
    @Inject(ISSUANCE_PORT) private readonly issuancePort: IssuancePort,
    @Optional()
    @Inject(BLOCKCHAIN_GATEWAY)
    private readonly blockchainGateway?: BlockchainWalletReader,
    @Optional()
    @Inject(ID_GENERATOR_PORT)
    private readonly idGenerator: IdGenerator = new UlidGenerator(),
    @Optional()
    private readonly metricsService?: MetricsService,
  ) {}

  async publish(
    actor: AuthenticatedUser,
    batchId: string,
    idempotencyKey: string | undefined,
    correlationId: string,
  ): Promise<BatchResponse> {
    const batchHeader = await this.prisma.batch.findUnique({
      where: { id: batchId },
      select: { id: true, organizationId: true },
    });
    if (!batchHeader) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ERROR_CODES.NOT_FOUND,
        "Không tìm thấy lô chứng chỉ",
      );
    }
    assertOrgScope(actor, batchHeader.organizationId);

    return this.idempotencyService.executeInTransaction<BatchResponse>({
      organizationId: batchHeader.organizationId,
      scope: `batch:publish:${batchId}`,
      idempotencyKey,
      requestBody: { batchId },
      statusCode: HttpStatus.OK,
      authorize: () => {
        assertOrgScope(actor, batchHeader.organizationId);
      },
      run: async (tx) => {
        const batch = await tx.batch.findUnique({
          where: { id: batchId },
          include: {
            organization: true,
            entries: { orderBy: { createdAt: "asc" } },
          },
        });
        if (!batch) {
          throw new AppError(
            HttpStatus.NOT_FOUND,
            ERROR_CODES.NOT_FOUND,
            "Không tìm thấy lô chứng chỉ",
          );
        }
        assertOrgScope(actor, batch.organizationId);
        if (batch.organization.status !== OrganizationStatus.ACTIVE) {
          throw new AppError(
            HttpStatus.FORBIDDEN,
            ERROR_CODES.ORGANIZATION_NOT_ACTIVE,
            "Tổ chức phát hành đang không ở trạng thái ACTIVE",
          );
        }
        runPolicy(() => assertBatchPublishable(batch.status));
        if (!batch.merkleRoot) {
          throw new AppError(
            HttpStatus.CONFLICT,
            ERROR_CODES.INVALID_STATE_TRANSITION,
            "Lô chưa có Merkle root đã đóng băng",
          );
        }

        const locked = await tx.batch.updateMany({
          where: {
            id: batch.id,
            status: { in: [BatchStatus.FROZEN, BatchStatus.FAILED] },
          },
          data: { status: BatchStatus.PENDING_CHAIN, failureCode: null },
        });
        if (locked.count === 0) {
          throw new AppError(
            HttpStatus.CONFLICT,
            ERROR_CODES.INVALID_STATE_TRANSITION,
            "Lô đang được xử lý hoặc đã chuyển trạng thái, không thể phát hành lặp",
          );
        }

        const receipt = await this.issuancePort.publishBatch({
          organizationId: batch.organizationId,
          batchId: batch.id,
          merkleRoot: batch.merkleRoot,
          entryCount: batch.entryCount,
          anchorChainId: batch.anchorChainId,
          anchorRegistryAddress: batch.anchorRegistryAddress,
        });

        if (receipt.status === "CONFIRMED") {
          await tx.credential.updateMany({
            where: { batchId: batch.id, status: CredentialStatus.PREPARED },
            data: { status: CredentialStatus.ISSUED },
          });
          const confirmed = await tx.batch.update({
            where: { id: batch.id },
            data: {
              status: BatchStatus.CONFIRMED,
              issuanceRef: receipt.reference,
              confirmedAt: receipt.confirmedAt,
              failureCode: null,
            },
            include: { entries: { orderBy: { createdAt: "asc" } } },
          });

          await this.auditService.record(tx, {
            actorUserId: actor.userId,
            actorRole: actor.role,
            actorName: actor.displayName,
            organizationId: batch.organizationId,
            action: "BATCH_CONFIRMED",
            aggregateType: "BATCH",
            aggregateId: batch.id,
            correlationId,
            detail: `Phát hành lô ${batch.code} thành công (${receipt.mode})`,
            metadata: {
              batchCode: batch.code,
              merkleRoot: batch.merkleRoot,
              issuanceRef: receipt.reference,
              mode: receipt.mode,
            },
          });

          this.metricsService?.recordBatchPublished(receipt.mode);
          return mapBatch(confirmed, confirmed.entries);
        }

        const failed = await tx.batch.update({
          where: { id: batch.id },
          data: {
            status: BatchStatus.FAILED,
            failureCode: receipt.failureCode ?? "ISSUANCE_FAILED",
          },
          include: { entries: { orderBy: { createdAt: "asc" } } },
        });

        await this.auditService.record(tx, {
          actorUserId: actor.userId,
          actorRole: actor.role,
          actorName: actor.displayName,
          organizationId: batch.organizationId,
          action: "BATCH_PUBLISH_FAILED",
          aggregateType: "BATCH",
          aggregateId: batch.id,
          correlationId,
          detail: `Phát hành lô ${batch.code} thất bại (${failed.failureCode})`,
          metadata: { batchCode: batch.code, failureCode: failed.failureCode },
        });

        return mapBatch(failed, failed.entries);
      },
    });
  }

  async publishIntent(
    actor: AuthenticatedUser,
    batchId: string,
    idempotencyKey: string | undefined,
    correlationId: string,
  ) {
    const batchHeader = await this.prisma.batch.findUnique({
      where: { id: batchId },
      select: { id: true, organizationId: true },
    });
    if (!batchHeader) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ERROR_CODES.NOT_FOUND,
        "Không tìm thấy lô chứng chỉ",
      );
    }
    assertOrgScope(actor, batchHeader.organizationId);

    const issuanceMode = this.config.get("ISSUANCE_MODE", { infer: true });

    return this.idempotencyService.executeInTransaction({
      organizationId: batchHeader.organizationId,
      scope: `batch:publish-intent:${batchId}`,
      idempotencyKey,
      requestBody: { batchId },
      statusCode: HttpStatus.ACCEPTED,
      authorize: () => {
        assertOrgScope(actor, batchHeader.organizationId);
      },
      run: async (tx) => {
        await tx.$executeRaw`SELECT 1 FROM "batches" WHERE "id" = ${batchId} FOR UPDATE`;
        const batch = await tx.batch.findUnique({
          where: { id: batchId },
          include: { organization: true },
        });
        if (!batch) {
          throw new AppError(
            HttpStatus.NOT_FOUND,
            ERROR_CODES.NOT_FOUND,
            "Không tìm thấy lô chứng chỉ",
          );
        }
        assertOrgScope(actor, batch.organizationId);
        if (batch.organization.status !== OrganizationStatus.ACTIVE) {
          throw new AppError(
            HttpStatus.FORBIDDEN,
            ERROR_CODES.ORGANIZATION_NOT_ACTIVE,
            "Tổ chức phát hành đang không ở trạng thái ACTIVE",
          );
        }
        runPolicy(() => assertBatchPublishable(batch.status));
        if (!batch.merkleRoot) {
          throw new AppError(
            HttpStatus.CONFLICT,
            ERROR_CODES.INVALID_STATE_TRANSITION,
            "Lô chưa có Merkle root đã đóng băng",
          );
        }

        const wallet = await tx.issuerWallet.findFirst({
          where: {
            organizationId: batch.organizationId,
            chainId: batch.anchorChainId,
            status: IssuerWalletStatus.AUTHORIZED,
          },
        });
        if (!wallet) {
          throw new AppError(
            HttpStatus.FORBIDDEN,
            ERROR_CODES.WALLET_NOT_AUTHORIZED,
            "Tổ chức chưa có ví EVM được ủy quyền cho mạng hiện tại",
          );
        }

        if (issuanceMode !== "offchain" && this.blockchainGateway) {
          let onChainAuthorized = false;
          try {
            onChainAuthorized = await this.blockchainGateway.isAuthorizedWallet(
              batch.anchorChainId,
              batch.anchorRegistryAddress,
              batch.organizationId,
              wallet.address,
            );
          } catch {
            throw new AppError(
              HttpStatus.SERVICE_UNAVAILABLE,
              ERROR_CODES.VERIFICATION_INDETERMINATE,
              "Không thể kiểm tra ví ủy quyền trên hợp đồng thông minh",
            );
          }
          if (!onChainAuthorized) {
            throw new AppError(
              HttpStatus.FORBIDDEN,
              ERROR_CODES.WALLET_NOT_AUTHORIZED,
              "Ví của tổ chức chưa được ủy quyền hoặc tổ chức chưa ACTIVE trên smart contract",
            );
          }
        }

        const calldata = encodePublishBatchCalldata(
          batch.organizationId,
          batch.id,
          batch.merkleRoot,
        );
        const cleanKey = (idempotencyKey ?? "").trim();

        const btx = await tx.blockchainTransaction.create({
          data: {
            id: this.idGenerator.next("btx"),
            operation: BlockchainOperation.PUBLISH_BATCH,
            chainId: batch.anchorChainId,
            registryAddress: batch.anchorRegistryAddress,
            organizationId: batch.organizationId,
            batchId: batch.id,
            walletAddress: wallet.address,
            idempotencyKey: cleanKey,
            calldata,
            status: BlockchainTxStatus.AWAITING_SIGNATURE,
            createdById: actor.userId,
          },
        });

        await this.auditService.record(tx, {
          actorUserId: actor.userId,
          actorRole: actor.role,
          actorName: actor.displayName,
          organizationId: batch.organizationId,
          action: "BATCH_PUBLISH_INTENT_CREATED",
          aggregateType: "BATCH",
          aggregateId: batch.id,
          correlationId,
          detail: `Tạo calldata publishBatch cho lô ${batch.code}`,
          metadata: {
            transactionId: btx.id,
            batchCode: batch.code,
            chainId: batch.anchorChainId,
            walletAddress: wallet.address,
          },
        });

        return {
          transactionId: btx.id,
          batchId: batch.id,
          chainId: batch.anchorChainId,
          registryAddress: batch.anchorRegistryAddress,
          issuerId: batch.organizationId,
          walletAddress: wallet.address,
          merkleRoot: batch.merkleRoot,
          calldata,
          idempotencyKey: cleanKey,
          status: btx.status,
        };
      },
    });
  }
}
