import { randomBytes } from "node:crypto";
import { HttpStatus, Inject, Injectable, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  Batch,
  BatchEntry,
  BatchStatus,
  BlockchainOperation,
  BlockchainTxStatus,
  Course,
  Credential,
  CredentialStatus,
  EntryValidationStatus,
  IssuerWalletStatus,
  Learner,
  OrganizationStatus,
  Prisma,
  Role,
} from "@prisma/client";
import { BlockchainWalletReader, encodeRevokeCredentialCalldata } from "@certchain/blockchain";
import { AuthenticatedUser } from "../../common/auth/auth-user.interface";
import { assertOrgScope } from "../../common/auth/org-scope";
import { CLOCK_PORT, Clock } from "../../common/clock";
import { AppError } from "../../common/errors/app-error";
import { ERROR_CODES } from "../../common/errors/error-codes";
import { ID_GENERATOR_PORT, IdGenerator, UlidGenerator } from "../../common/id-generator";
import { IdempotencyService } from "../../common/idempotency/idempotency.service";
import { PaginationQueryDto } from "../../common/pagination.dto";
import { PaginatedPayload } from "../../common/response-envelope.interceptor";
import { parseStrictIsoDate } from "../../common/validators/strict-iso-date.validator";
import { AppEnv } from "../../config/env.schema";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import {
  buildMerkleTree,
  computeInputDigest,
  computePayloadDigest,
  computePdfSha256,
  CredentialAnchor,
  CredentialPackage,
  CredentialPayload,
  generateCredentialCode,
  normalizeAddress,
  normalizePayload,
  normalizeText,
  toRfc3339UtcSeconds,
} from "@certchain/credential-core";
import { renderCertificatePdf } from "@certchain/pdf";
import { BLOCKCHAIN_GATEWAY } from "../blockchain/blockchain.tokens";
import { ISSUANCE_PORT, IssuancePort } from "../issuance/issuance.port";
import { OBJECT_STORAGE_PORT, ObjectStoragePort } from "../storage/storage.port";
import { ReissueCredentialDto } from "./dto/reissue-credential.dto";
import { RevokeCredentialDto } from "./dto/revoke-credential.dto";

type CredentialWithRelations = Credential & {
  batch: Batch & { course: Course };
  batchEntry: BatchEntry;
  learner: Learner;
  reissuedTo: { id: string } | null;
};

export interface CredentialResponse {
  id: string;
  code: string;
  organizationId: string;
  batchId: string;
  batchEntryId: string;
  learnerId: string;
  subjectRef: string;
  holder: string;
  courseId: string;
  courseCode: string;
  course: string;
  score: string;
  issuedAt: string;
  expiresAt: string | null;
  nonce: string;
  pdfFileName: string | null;
  pdfSha256: string | null;
  payloadDigest: string;
  leaf: string;
  proofPath: string[];
  merkleRoot: string;
  chainId: number;
  registryAddress: string;
  issuanceRef: string | null;
  status: CredentialStatus;
  revokedAt: string | null;
  revokedReason: string | null;
  reissuedFromId: string | null;
  reissuedToId: string | null;
}

const mapCredential = (cred: CredentialWithRelations): CredentialResponse => ({
  id: cred.id,
  code: cred.code,
  organizationId: cred.organizationId,
  batchId: cred.batchId,
  batchEntryId: cred.batchEntryId,
  learnerId: cred.learnerId,
  subjectRef: cred.batchEntry.subjectRefSnapshot,
  holder: cred.batchEntry.holderNameSnapshot,
  courseId: cred.batch.courseId,
  courseCode: cred.batch.course.code,
  course: cred.batchEntry.courseNameSnapshot,
  score: cred.batchEntry.result,
  issuedAt: toRfc3339UtcSeconds(cred.issuedAt),
  expiresAt: cred.expiresAt ? toRfc3339UtcSeconds(cred.expiresAt) : null,
  nonce: cred.batchEntry.nonce,
  pdfFileName: cred.batchEntry.pdfFileName,
  pdfSha256: cred.pdfSha256,
  payloadDigest: cred.payloadDigest,
  leaf: cred.leaf,
  proofPath: Array.isArray(cred.batchEntry.proofJson)
    ? (cred.batchEntry.proofJson as string[])
    : [],
  merkleRoot: cred.batch.merkleRoot ?? "",
  chainId: cred.batch.anchorChainId,
  registryAddress: cred.batch.anchorRegistryAddress,
  issuanceRef: cred.batch.issuanceRef,
  status: cred.status,
  revokedAt: cred.revokedAt?.toISOString() ?? null,
  revokedReason: cred.revocationReason,
  reissuedFromId: cred.reissuedFromId,
  reissuedToId: cred.reissuedTo?.id ?? null,
});

const CREDENTIAL_INCLUDE = {
  batch: { include: { course: true } },
  batchEntry: true,
  learner: true,
  reissuedTo: { select: { id: true } },
} satisfies Prisma.CredentialInclude;

@Injectable()
export class CredentialsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppEnv, true>,
    private readonly auditService: AuditService,
    private readonly idempotencyService: IdempotencyService,
    @Inject(ISSUANCE_PORT) private readonly issuancePort: IssuancePort,
    @Inject(CLOCK_PORT) private readonly clock: Clock,
    @Optional()
    @Inject(BLOCKCHAIN_GATEWAY)
    private readonly blockchainGateway?: BlockchainWalletReader,
    @Optional()
    @Inject(ID_GENERATOR_PORT)
    private readonly idGenerator: IdGenerator = new UlidGenerator(),
    @Optional()
    @Inject(OBJECT_STORAGE_PORT)
    private readonly storage?: ObjectStoragePort,
  ) {}

  private assertCredentialAccess(user: AuthenticatedUser, cred: CredentialWithRelations): void {
    if (user.role === Role.HOLDER) {
      if (
        !user.learnerId ||
        cred.learnerId !== user.learnerId ||
        (user.organizationId && cred.organizationId !== user.organizationId)
      ) {
        throw new AppError(
          HttpStatus.FORBIDDEN,
          ERROR_CODES.FORBIDDEN,
          "Học viên chỉ được phép truy cập chứng chỉ của chính mình",
        );
      }
      if (
        cred.status === CredentialStatus.PREPARED ||
        cred.batch.status !== BatchStatus.CONFIRMED
      ) {
        throw new AppError(
          HttpStatus.FORBIDDEN,
          ERROR_CODES.FORBIDDEN,
          "Chứng chỉ chưa được phát hành công khai cho học viên",
        );
      }
      return;
    }
    assertOrgScope(user, cred.organizationId);
  }

  async findHolderCredentials(user: AuthenticatedUser): Promise<CredentialResponse[]> {
    if (user.role !== Role.HOLDER || !user.learnerId) {
      throw new AppError(
        HttpStatus.FORBIDDEN,
        ERROR_CODES.FORBIDDEN,
        "Tài khoản không gắn với hồ sơ học viên hợp lệ",
      );
    }
    const rows = await this.prisma.credential.findMany({
      where: {
        learnerId: user.learnerId,
        ...(user.organizationId ? { organizationId: user.organizationId } : {}),
        status: { not: CredentialStatus.PREPARED },
        batch: { status: BatchStatus.CONFIRMED },
      },
      include: CREDENTIAL_INCLUDE,
      orderBy: { issuedAt: "desc" },
    });
    return rows.map(mapCredential);
  }

  async findAll(
    user: AuthenticatedUser,
    query: PaginationQueryDto & {
      organizationId?: string;
      status?: CredentialStatus;
      batchId?: string;
      learnerId?: string;
    },
  ): Promise<PaginatedPayload<CredentialResponse>> {
    const scopedOrgId =
      user.role === Role.SYSTEM_ADMIN ? query.organizationId : (user.organizationId ?? "__none__");

    const where: Prisma.CredentialWhereInput = {
      ...(scopedOrgId ? { organizationId: scopedOrgId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.batchId ? { batchId: query.batchId } : {}),
      ...(query.learnerId ? { learnerId: query.learnerId } : {}),
    };

    const skip = (query.page - 1) * query.pageSize;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.credential.findMany({
        where,
        include: CREDENTIAL_INCLUDE,
        orderBy: { createdAt: "desc" },
        skip,
        take: query.pageSize,
      }),
      this.prisma.credential.count({ where }),
    ]);

    return {
      items: rows.map(mapCredential),
      pagination: { page: query.page, pageSize: query.pageSize, total },
    };
  }

  async findOne(user: AuthenticatedUser, idOrCode: string): Promise<CredentialResponse> {
    const cred = await this.prisma.credential.findFirst({
      where: {
        OR: [{ id: idOrCode }, { code: idOrCode.trim().toUpperCase() }],
      },
      include: CREDENTIAL_INCLUDE,
    });
    if (!cred) {
      throw new AppError(HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND, "Không tìm thấy chứng chỉ");
    }
    this.assertCredentialAccess(user, cred);
    return mapCredential(cred);
  }

  async getPackage(user: AuthenticatedUser, idOrCode: string): Promise<CredentialPackage> {
    const cred = await this.prisma.credential.findFirst({
      where: {
        OR: [{ id: idOrCode }, { code: idOrCode.trim().toUpperCase() }],
      },
      include: CREDENTIAL_INCLUDE,
    });
    if (!cred) {
      throw new AppError(HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND, "Không tìm thấy chứng chỉ");
    }
    this.assertCredentialAccess(user, cred);
    if (cred.status === CredentialStatus.PREPARED || cred.batch.status !== BatchStatus.CONFIRMED) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ERROR_CODES.INVALID_STATE_TRANSITION,
        "Chỉ xuất được gói chứng chỉ sau khi lô đã phát hành (CONFIRMED)",
      );
    }

    const payload = cred.batchEntry.payloadJson as unknown as CredentialPayload;
    const proofPath = Array.isArray(cred.batchEntry.proofJson)
      ? (cred.batchEntry.proofJson as string[])
      : [];

    const pkg: CredentialPackage = {
      payload,
      anchor: {
        chainId: cred.batch.anchorChainId,
        registryAddress: cred.batch.anchorRegistryAddress,
        batchId: cred.batchId,
        issuerId: cred.organizationId,
      },
      proof: {
        leaf: cred.leaf,
        path: proofPath,
        root: cred.batch.merkleRoot ?? "",
      },
    };

    if (this.storage && !cred.packageObjectKey) {
      const packageKey = `orgs/${cred.organizationId}/batches/${cred.batchId}/${cred.id}.package.json`;
      await this.storage.putObject(
        packageKey,
        Buffer.from(JSON.stringify(pkg, null, 2), "utf8"),
        "application/json",
      );
      await this.prisma.credential.updateMany({
        where: { id: cred.id, packageObjectKey: null },
        data: { packageObjectKey: packageKey },
      });
    }

    return pkg;
  }

  async getPdf(
    user: AuthenticatedUser,
    idOrCode: string,
  ): Promise<{ bytes: Buffer; fileName: string; sha256: string }> {
    const cred = await this.prisma.credential.findFirst({
      where: {
        OR: [{ id: idOrCode }, { code: idOrCode.trim().toUpperCase() }],
      },
      include: {
        ...CREDENTIAL_INCLUDE,
        organization: true,
      },
    });
    if (!cred) {
      throw new AppError(HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND, "Không tìm thấy chứng chỉ");
    }
    this.assertCredentialAccess(user, cred);

    const objectKey = cred.pdfObjectKey ?? cred.batchEntry.pdfObjectKey;
    const expectedSha = cred.pdfSha256 ?? cred.batchEntry.pdfSha256;
    const fileName = cred.batchEntry.pdfFileName ?? `${cred.code}.pdf`;

    let bytes: Buffer;
    if (objectKey && this.storage) {
      const obj = await this.storage.getObject(objectKey);
      bytes = obj.body;
    } else if (!expectedSha) {
      const rendered = await renderCertificatePdf({
        credentialId: cred.id,
        credentialCode: cred.code,
        organizationName: cred.organization.displayName,
        organizationCode: cred.organization.code,
        holderName: cred.batchEntry.holderNameSnapshot,
        subjectRef: cred.batchEntry.subjectRefSnapshot,
        courseName: cred.batchEntry.courseNameSnapshot,
        courseCode: cred.batch.course.code,
        result: cred.batchEntry.result,
        issuedAt: toRfc3339UtcSeconds(cred.issuedAt),
        expiresAt: cred.expiresAt ? toRfc3339UtcSeconds(cred.expiresAt) : null,
        verifyBaseUrl:
          this.config.get("PUBLIC_VERIFY_BASE_URL", { infer: true }) ?? "http://localhost:5173",
      });
      bytes = rendered.bytes;
    } else {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ERROR_CODES.NOT_FOUND,
        "Không tìm thấy tệp PDF gốc tương ứng với mã băm đã cam kết",
      );
    }

    const actualSha = computePdfSha256(bytes);
    if (expectedSha && actualSha.toLowerCase() !== expectedSha.toLowerCase()) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ERROR_CODES.CONFLICT,
        "Tệp PDF lưu trữ không khớp mã băm toàn vẹn đã cam kết",
      );
    }

    return {
      bytes,
      fileName,
      sha256: expectedSha ?? actualSha,
    };
  }

  async revoke(
    actor: AuthenticatedUser,
    credentialId: string,
    dto: RevokeCredentialDto,
    idempotencyKey: string | undefined,
    correlationId: string,
  ): Promise<CredentialResponse> {
    const reason = normalizeText(dto.reason);
    const credHeader = await this.prisma.credential.findUnique({
      where: { id: credentialId },
      select: { id: true, organizationId: true },
    });
    if (!credHeader) {
      throw new AppError(HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND, "Không tìm thấy chứng chỉ");
    }
    assertOrgScope(actor, credHeader.organizationId);

    return this.idempotencyService.executeInTransaction<CredentialResponse>({
      organizationId: credHeader.organizationId,
      scope: `credential:revoke:${credentialId}`,
      idempotencyKey,
      requestBody: { credentialId, reason },
      statusCode: HttpStatus.OK,
      authorize: () => {
        assertOrgScope(actor, credHeader.organizationId);
      },
      run: async (tx) => {
        await tx.$executeRaw`SELECT 1 FROM "credentials" WHERE "id" = ${credentialId} FOR UPDATE`;
        const cred = await tx.credential.findUnique({
          where: { id: credentialId },
          include: {
            ...CREDENTIAL_INCLUDE,
            organization: true,
          },
        });
        if (!cred) {
          throw new AppError(
            HttpStatus.NOT_FOUND,
            ERROR_CODES.NOT_FOUND,
            "Không tìm thấy chứng chỉ",
          );
        }
        assertOrgScope(actor, cred.organizationId);
        if (cred.organization.status !== OrganizationStatus.ACTIVE) {
          throw new AppError(
            HttpStatus.FORBIDDEN,
            ERROR_CODES.ORGANIZATION_NOT_ACTIVE,
            "Tổ chức phát hành không ở trạng thái ACTIVE",
          );
        }
        if (cred.batch.status !== BatchStatus.CONFIRMED) {
          throw new AppError(
            HttpStatus.CONFLICT,
            ERROR_CODES.INVALID_STATE_TRANSITION,
            "Chỉ thu hồi được chứng chỉ thuộc lô đã CONFIRMED",
          );
        }
        if (cred.status !== CredentialStatus.ISSUED) {
          throw new AppError(
            HttpStatus.CONFLICT,
            ERROR_CODES.INVALID_STATE_TRANSITION,
            `Chứng chỉ đang ở trạng thái ${cred.status}, không thể thu hồi`,
          );
        }

        const receipt = await this.issuancePort.revokeCredential({
          organizationId: cred.organizationId,
          batchId: cred.batchId,
          credentialId: cred.id,
          leaf: cred.leaf,
          reason,
        });

        if (receipt.status !== "CONFIRMED") {
          throw new AppError(
            HttpStatus.BAD_GATEWAY,
            ERROR_CODES.INVALID_STATE_TRANSITION,
            "Thu hồi chứng chỉ qua IssuancePort thất bại",
          );
        }

        const updatedCount = await tx.credential.updateMany({
          where: { id: cred.id, status: CredentialStatus.ISSUED },
          data: {
            status: CredentialStatus.REVOKED,
            revokedAt: receipt.confirmedAt,
            revocationReason: reason,
          },
        });
        if (updatedCount.count === 0) {
          throw new AppError(
            HttpStatus.CONFLICT,
            ERROR_CODES.INVALID_STATE_TRANSITION,
            "Trạng thái chứng chỉ đã thay đổi, không thể thu hồi",
          );
        }

        const updated = await tx.credential.findUniqueOrThrow({
          where: { id: cred.id },
          include: CREDENTIAL_INCLUDE,
        });

        await this.auditService.record(tx, {
          actorUserId: actor.userId,
          actorRole: actor.role,
          actorName: actor.displayName,
          organizationId: cred.organizationId,
          action: "CREDENTIAL_REVOKED",
          aggregateType: "CREDENTIAL",
          aggregateId: cred.id,
          correlationId,
          detail: `Thu hồi chứng chỉ ${cred.code} (${reason})`,
          metadata: {
            credentialCode: cred.code,
            batchId: cred.batchId,
            issuanceRef: receipt.reference,
            reason,
          },
        });

        return mapCredential(updated);
      },
    });
  }

  async revokeIntent(
    actor: AuthenticatedUser,
    credentialId: string,
    dto: RevokeCredentialDto,
    idempotencyKey: string | undefined,
    correlationId: string,
  ) {
    const reason = normalizeText(dto.reason);
    const sourceHeader = await this.prisma.credential.findUnique({
      where: { id: credentialId },
      select: { id: true, organizationId: true },
    });
    if (!sourceHeader) {
      throw new AppError(HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND, "Không tìm thấy chứng chỉ");
    }
    assertOrgScope(actor, sourceHeader.organizationId);

    const issuanceMode = this.config.get("ISSUANCE_MODE", { infer: true });

    return this.idempotencyService.executeInTransaction({
      organizationId: sourceHeader.organizationId,
      scope: `credential:revoke-intent:${credentialId}`,
      idempotencyKey,
      requestBody: { credentialId, reason },
      statusCode: HttpStatus.ACCEPTED,
      authorize: () => {
        assertOrgScope(actor, sourceHeader.organizationId);
      },
      run: async (tx) => {
        await tx.$executeRaw`SELECT 1 FROM "credentials" WHERE "id" = ${credentialId} FOR UPDATE`;
        const cred = await tx.credential.findUnique({
          where: { id: credentialId },
          include: {
            ...CREDENTIAL_INCLUDE,
            organization: true,
          },
        });
        if (!cred) {
          throw new AppError(
            HttpStatus.NOT_FOUND,
            ERROR_CODES.NOT_FOUND,
            "Không tìm thấy chứng chỉ",
          );
        }
        assertOrgScope(actor, cred.organizationId);
        if (cred.organization.status !== OrganizationStatus.ACTIVE) {
          throw new AppError(
            HttpStatus.FORBIDDEN,
            ERROR_CODES.ORGANIZATION_NOT_ACTIVE,
            "Tổ chức phát hành không ở trạng thái ACTIVE",
          );
        }
        if (cred.batch.status !== BatchStatus.CONFIRMED) {
          throw new AppError(
            HttpStatus.CONFLICT,
            ERROR_CODES.INVALID_STATE_TRANSITION,
            "Chỉ thu hồi được chứng chỉ thuộc lô đã CONFIRMED",
          );
        }
        if (cred.status !== CredentialStatus.ISSUED) {
          throw new AppError(
            HttpStatus.CONFLICT,
            ERROR_CODES.INVALID_STATE_TRANSITION,
            `Chứng chỉ đang ở trạng thái ${cred.status}, không thể tạo lệnh thu hồi`,
          );
        }

        const wallet = await tx.issuerWallet.findFirst({
          where: {
            organizationId: cred.organizationId,
            chainId: cred.batch.anchorChainId,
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
              cred.batch.anchorChainId,
              cred.batch.anchorRegistryAddress,
              cred.organizationId,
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

        const proofPath = Array.isArray(cred.batchEntry.proofJson)
          ? (cred.batchEntry.proofJson as string[])
          : [];
        const calldata = encodeRevokeCredentialCalldata(cred.batchId, cred.leaf, proofPath);
        const cleanKey = (idempotencyKey ?? "").trim();

        const btx = await tx.blockchainTransaction.create({
          data: {
            id: this.idGenerator.next("btx"),
            operation: BlockchainOperation.REVOKE_CREDENTIAL,
            chainId: cred.batch.anchorChainId,
            registryAddress: cred.batch.anchorRegistryAddress,
            organizationId: cred.organizationId,
            batchId: cred.batchId,
            credentialId: cred.id,
            walletAddress: wallet.address,
            idempotencyKey: cleanKey,
            calldata,
            reason,
            status: BlockchainTxStatus.AWAITING_SIGNATURE,
            createdById: actor.userId,
          },
        });

        await this.auditService.record(tx, {
          actorUserId: actor.userId,
          actorRole: actor.role,
          actorName: actor.displayName,
          organizationId: cred.organizationId,
          action: "CREDENTIAL_REVOKE_INTENT_CREATED",
          aggregateType: "CREDENTIAL",
          aggregateId: cred.id,
          correlationId,
          detail: `Tạo lệnh ký thu hồi chứng chỉ ${cred.code}`,
          metadata: {
            transactionId: btx.id,
            batchId: cred.batchId,
            walletAddress: wallet.address,
            chainId: cred.batch.anchorChainId,
          },
        });

        return {
          transactionId: btx.id,
          credentialId: cred.id,
          batchId: cred.batchId,
          chainId: cred.batch.anchorChainId,
          registryAddress: cred.batch.anchorRegistryAddress,
          issuerId: cred.organizationId,
          walletAddress: wallet.address,
          leaf: cred.leaf,
          proof: proofPath,
          calldata,
          idempotencyKey: cleanKey,
          status: btx.status,
        };
      },
    });
  }

  async reissue(
    actor: AuthenticatedUser,
    credentialId: string,
    dto: ReissueCredentialDto,
    idempotencyKey: string | undefined,
    correlationId: string,
  ): Promise<CredentialResponse> {
    const cleanResult = normalizeText(dto.result);
    const cleanReason = normalizeText(dto.reason);
    const cleanHolder = dto.holderName ? normalizeText(dto.holderName) : undefined;

    const sourceHeader = await this.prisma.credential.findUnique({
      where: { id: credentialId },
      select: { id: true, organizationId: true },
    });
    if (!sourceHeader) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ERROR_CODES.NOT_FOUND,
        "Không tìm thấy chứng chỉ gốc để cấp lại",
      );
    }
    assertOrgScope(actor, sourceHeader.organizationId);

    return this.idempotencyService.executeInTransaction<CredentialResponse>({
      organizationId: sourceHeader.organizationId,
      scope: `credential:reissue:${credentialId}`,
      idempotencyKey,
      requestBody: {
        credentialId,
        holderName: cleanHolder ?? null,
        result: cleanResult,
        expiresAt: dto.expiresAt ?? null,
        reason: cleanReason,
      },
      statusCode: HttpStatus.CREATED,
      authorize: () => {
        assertOrgScope(actor, sourceHeader.organizationId);
      },
      run: async (tx) => {
        await tx.$executeRaw`SELECT 1 FROM "credentials" WHERE "id" = ${credentialId} FOR UPDATE`;
        const source = await tx.credential.findUnique({
          where: { id: credentialId },
          include: {
            ...CREDENTIAL_INCLUDE,
            organization: true,
          },
        });
        if (!source) {
          throw new AppError(
            HttpStatus.NOT_FOUND,
            ERROR_CODES.NOT_FOUND,
            "Không tìm thấy chứng chỉ gốc để cấp lại",
          );
        }
        assertOrgScope(actor, source.organizationId);
        if (source.organization.status !== OrganizationStatus.ACTIVE) {
          throw new AppError(
            HttpStatus.FORBIDDEN,
            ERROR_CODES.ORGANIZATION_NOT_ACTIVE,
            "Tổ chức phát hành không ở trạng thái ACTIVE",
          );
        }
        if (
          source.status !== CredentialStatus.ISSUED &&
          source.status !== CredentialStatus.REVOKED
        ) {
          throw new AppError(
            HttpStatus.CONFLICT,
            ERROR_CODES.INVALID_STATE_TRANSITION,
            "Chỉ chứng chỉ đang ISSUED hoặc REVOKED mới có thể cấp lại",
          );
        }
        if (source.reissuedTo) {
          throw new AppError(
            HttpStatus.CONFLICT,
            ERROR_CODES.CONFLICT,
            "Chứng chỉ này đã có phiên bản cấp lại trước đó",
          );
        }

        const issuedAtDate = this.clock.now();
        const expiresAtDate = dto.expiresAt ? parseStrictIsoDate(dto.expiresAt) : null;
        if (expiresAtDate && expiresAtDate.getTime() <= issuedAtDate.getTime()) {
          throw new AppError(
            HttpStatus.BAD_REQUEST,
            ERROR_CODES.VALIDATION_ERROR,
            "Ngày hết hạn phải sau thời điểm cấp lại",
          );
        }

        const chainId = this.config.get("ANCHOR_CHAIN_ID", { infer: true });
        const registryAddress = normalizeAddress(
          this.config.get("ANCHOR_REGISTRY_ADDRESS", { infer: true }),
        );
        const holderName = cleanHolder ?? source.batchEntry.holderNameSnapshot;
        const newBatchId = this.idGenerator.next("bat");
        const newBatchCode = `BATCH-R-${newBatchId.slice(-6).toUpperCase()}`;
        const newEntryId = this.idGenerator.next("ent");
        const newCredId = this.idGenerator.next("cred");
        const newCredCode = await this.allocateUniqueCredentialCode(tx);
        const nonce = `n_${randomBytes(8).toString("hex")}`;

        let reissuedPdfFileName: string | null = null;
        let reissuedPdfObjectKey: string | null = null;
        let reissuedPdfSha256: string | null = null;

        if (this.storage) {
          const renderedPdf = await renderCertificatePdf({
            credentialId: newCredId,
            credentialCode: newCredCode,
            organizationName: source.organization.displayName,
            organizationCode: source.organization.code,
            holderName,
            subjectRef: source.batchEntry.subjectRefSnapshot,
            courseName: source.batch.course.name,
            courseCode: source.batch.course.code,
            result: cleanResult,
            issuedAt: toRfc3339UtcSeconds(issuedAtDate),
            expiresAt: expiresAtDate ? toRfc3339UtcSeconds(expiresAtDate) : null,
            verifyBaseUrl:
              this.config.get("PUBLIC_VERIFY_BASE_URL", { infer: true }) ?? "http://localhost:5173",
          });
          reissuedPdfObjectKey = `orgs/${source.organizationId}/batches/${newBatchId}/${newCredId}.pdf`;
          await this.storage.putObject(reissuedPdfObjectKey, renderedPdf.bytes, "application/pdf");
          reissuedPdfFileName = renderedPdf.fileName;
          reissuedPdfSha256 = renderedPdf.sha256;
        }

        const payload = normalizePayload({
          credentialId: newCredId,
          issuerId: source.organizationId,
          holder: holderName,
          courseId: source.batch.courseId,
          courseName: source.batch.course.name,
          result: cleanResult,
          issuedAt: toRfc3339UtcSeconds(issuedAtDate),
          expiresAt: expiresAtDate ? toRfc3339UtcSeconds(expiresAtDate) : null,
          nonce,
          pdfSha256: reissuedPdfSha256,
        });
        const payloadDigest = computePayloadDigest(payload);
        const anchor: CredentialAnchor = {
          chainId,
          registryAddress,
          batchId: newBatchId,
          issuerId: source.organizationId,
        };
        const tree = buildMerkleTree([{ key: newEntryId, anchor, payloadDigest }]);
        const leaf = tree.leaves[newEntryId];
        const proofPath = tree.proofs[newEntryId] ?? [];
        const inputDigest = computeInputDigest([payloadDigest]);

        const receipt = await this.issuancePort.publishBatch({
          organizationId: source.organizationId,
          batchId: newBatchId,
          merkleRoot: tree.root,
          entryCount: 1,
          anchorChainId: chainId,
          anchorRegistryAddress: registryAddress,
        });

        await tx.batch.create({
          data: {
            id: newBatchId,
            code: newBatchCode,
            organizationId: source.organizationId,
            courseId: source.batch.courseId,
            title: `Cấp lại từ ${source.code}`,
            status: BatchStatus.CONFIRMED,
            entryCount: 1,
            merkleRoot: tree.root,
            inputDigest,
            anchorChainId: chainId,
            anchorRegistryAddress: registryAddress,
            issuanceRef: receipt.reference,
            createdById: actor.userId,
            approvedById: actor.userId,
            frozenAt: issuedAtDate,
            confirmedAt: receipt.confirmedAt,
            reissueOfCredentialId: source.id,
          },
        });

        await tx.batchEntry.create({
          data: {
            id: newEntryId,
            batchId: newBatchId,
            learnerId: source.learnerId,
            credentialId: newCredId,
            credentialCode: newCredCode,
            subjectRefSnapshot: source.batchEntry.subjectRefSnapshot,
            holderNameSnapshot: holderName,
            courseNameSnapshot: source.batch.course.name,
            result: cleanResult,
            issuedAt: issuedAtDate,
            expiresAt: expiresAtDate,
            nonce,
            pdfFileName: reissuedPdfFileName,
            pdfObjectKey: reissuedPdfObjectKey,
            pdfSha256: reissuedPdfSha256,
            validationStatus: EntryValidationStatus.VALID,
            validationErrors: [],
            payloadJson: payload as unknown as Prisma.InputJsonValue,
            payloadDigest,
            leaf,
            proofJson: proofPath as unknown as Prisma.InputJsonValue,
          },
        });

        if (source.status === CredentialStatus.ISSUED) {
          await tx.credential.update({
            where: { id: source.id },
            data: { status: CredentialStatus.SUPERSEDED },
          });
        }

        const reissued = await tx.credential.create({
          data: {
            id: newCredId,
            code: newCredCode,
            organizationId: source.organizationId,
            batchId: newBatchId,
            batchEntryId: newEntryId,
            learnerId: source.learnerId,
            status: CredentialStatus.ISSUED,
            payloadDigest,
            leaf,
            pdfSha256: reissuedPdfSha256,
            pdfObjectKey: reissuedPdfObjectKey,
            issuedAt: issuedAtDate,
            expiresAt: expiresAtDate,
            reissuedFromId: source.id,
          },
          include: CREDENTIAL_INCLUDE,
        });

        await this.auditService.record(tx, {
          actorUserId: actor.userId,
          actorRole: actor.role,
          actorName: actor.displayName,
          organizationId: source.organizationId,
          action: "CREDENTIAL_REISSUED",
          aggregateType: "CREDENTIAL",
          aggregateId: reissued.id,
          correlationId,
          detail: `Cấp lại chứng chỉ ${reissued.code} thay thế ${source.code} (${cleanReason})`,
          metadata: {
            newCredentialCode: reissued.code,
            sourceCredentialId: source.id,
            sourceCredentialCode: source.code,
            newBatchId,
            issuanceRef: receipt.reference,
            reason: cleanReason,
          },
        });

        return mapCredential(reissued);
      },
    });
  }

  private async allocateUniqueCredentialCode(tx: Prisma.TransactionClient): Promise<string> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const candidate = generateCredentialCode();
      const exists = await tx.credential.findUnique({ where: { code: candidate } });
      if (!exists) {
        return candidate;
      }
    }
    return `CERT-${this.idGenerator.next("cred").slice(-8).toUpperCase()}`;
  }
}
