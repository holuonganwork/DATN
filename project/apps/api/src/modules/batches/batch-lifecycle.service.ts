import { HttpStatus, Inject, Injectable, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  BatchStatus,
  CredentialStatus,
  EntryValidationStatus,
  OrganizationStatus,
  Prisma,
} from "@prisma/client";
import { renderCertificatePdf } from "@certchain/pdf";
import {
  buildMerkleTree,
  computeInputDigest,
  computePayloadDigest,
  CredentialAnchor,
  CredentialPayload,
  generateCredentialCode,
  normalizePayload,
  normalizeText,
  toRfc3339UtcSeconds,
  verifyMerkleLeafProof,
} from "@certchain/credential-core";
import { AuthenticatedUser } from "../../common/auth/auth-user.interface";
import { assertOrgScope } from "../../common/auth/org-scope";
import { CLOCK_PORT, Clock } from "../../common/clock";
import { AppError } from "../../common/errors/app-error";
import { ERROR_CODES } from "../../common/errors/error-codes";
import { ID_GENERATOR_PORT, IdGenerator, UlidGenerator } from "../../common/id-generator";
import { AppEnv } from "../../config/env.schema";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { OBJECT_STORAGE_PORT, ObjectStoragePort } from "../storage/storage.port";
import { BatchResponse, mapBatch, runPolicy } from "./batch.mapper";
import {
  assertBatchApprovable,
  assertBatchFreezable,
  assertBatchValidatable,
  validateBatchEntries,
} from "./batch.policy";

@Injectable()
export class BatchLifecycleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    @Inject(CLOCK_PORT) private readonly clock: Clock,
    @Optional()
    @Inject(ID_GENERATOR_PORT)
    private readonly idGenerator: IdGenerator = new UlidGenerator(),
    @Optional()
    @Inject(OBJECT_STORAGE_PORT)
    private readonly storage?: ObjectStoragePort,
    @Optional()
    private readonly config?: ConfigService<AppEnv, true>,
  ) {}

  async validate(
    actor: AuthenticatedUser,
    batchId: string,
    correlationId: string,
  ): Promise<BatchResponse> {
    const batch = await this.prisma.batch.findUnique({
      where: { id: batchId },
      include: {
        organization: true,
        course: true,
        entries: {
          orderBy: { createdAt: "asc" },
          include: { learner: true },
        },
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
    runPolicy(() => assertBatchValidatable(batch.status));

    const candidates = batch.entries.map((entry) => ({
      id: entry.id,
      learnerId: entry.learnerId,
      subjectRef: entry.learner.subjectRef,
      holderName: entry.learner.displayName,
      result: entry.result,
      issuedAt: entry.issuedAt,
      expiresAt: entry.expiresAt,
    }));

    const { allValid, outcomes } = runPolicy(() => validateBatchEntries(candidates));
    const outcomeMap = new Map(outcomes.map((o) => [o.entryId, o]));

    if (!allValid) {
      await this.prisma.$transaction(
        async (tx) => {
          const locked = await tx.batch.updateMany({
            where: {
              id: batch.id,
              status: { in: [BatchStatus.DRAFT, BatchStatus.VALIDATED] },
              updatedAt: batch.updatedAt,
            },
            data: {
              status: BatchStatus.DRAFT,
              merkleRoot: null,
              inputDigest: null,
              approvedById: null,
            },
          });
          if (locked.count === 0) {
            throw new AppError(
              HttpStatus.CONFLICT,
              ERROR_CODES.INVALID_STATE_TRANSITION,
              "Trạng thái lô đã thay đổi khi kiểm tra dữ liệu",
            );
          }

          await this.bulkUpdateBatchEntryErrors(
            tx,
            batch.id,
            batch.entries.map((entry) => {
              const outcome = outcomeMap.get(entry.id);
              return {
                id: entry.id,
                validationStatus:
                  outcome?.status === "VALID"
                    ? EntryValidationStatus.VALID
                    : EntryValidationStatus.INVALID,
                validationErrors: outcome?.errors ?? [],
              };
            }),
          );

          await this.auditService.record(tx, {
            actorUserId: actor.userId,
            actorRole: actor.role,
            actorName: actor.displayName,
            organizationId: batch.organizationId,
            action: "BATCH_VALIDATION_FAILED",
            aggregateType: "BATCH",
            aggregateId: batch.id,
            correlationId,
            detail: `Kiểm tra lô ${batch.code} phát hiện dòng không hợp lệ`,
            metadata: {
              batchCode: batch.code,
              invalidCount: outcomes.filter((o) => o.status === "INVALID").length,
            },
          });
        },
        { maxWait: 10000, timeout: 30000 },
      );

      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ERROR_CODES.VALIDATION_ERROR,
        "Phát hiện lỗi dữ liệu trong danh sách học viên",
        { invalidEntries: outcomes.filter((o) => o.status === "INVALID") },
      );
    }

    const anchor: CredentialAnchor = {
      chainId: batch.anchorChainId,
      registryAddress: batch.anchorRegistryAddress,
      batchId: batch.id,
      issuerId: batch.organizationId,
    };

    const entriesMissingCode = batch.entries.filter((entry) => !entry.credentialCode);
    const allocatedCodes = await this.allocateUniqueCredentialCodes(
      this.prisma,
      entriesMissingCode.length,
    );
    const codeByEntryId = new Map<string, string>();
    let codeCursor = 0;
    for (const entry of batch.entries) {
      if (entry.credentialCode) {
        codeByEntryId.set(entry.id, entry.credentialCode);
      } else {
        codeByEntryId.set(entry.id, allocatedCodes[codeCursor++]);
      }
    }

    const verifyBaseUrl =
      this.config?.get("PUBLIC_VERIFY_BASE_URL", { infer: true }) ?? "http://localhost:5173";

    const builtItems: Array<{
      entry: (typeof batch.entries)[number];
      credentialCode: string;
      pdfFileName: string | null;
      pdfObjectKey: string | null;
      pdfSha256: string | null;
      payload: CredentialPayload;
      payloadDigest: string;
    }> = [];

    const chunkSize = 25;
    for (let offset = 0; offset < batch.entries.length; offset += chunkSize) {
      const slice = batch.entries.slice(offset, offset + chunkSize);
      const renderedSlice = await Promise.all(
        slice.map(async (entry) => {
          const credentialCode = codeByEntryId.get(entry.id) as string;
          let pdfFileName = entry.pdfFileName;
          let pdfObjectKey = entry.pdfObjectKey;
          let pdfSha256 = entry.pdfSha256;

          const hasCustomPdf = Boolean(pdfObjectKey?.endsWith("-custom.pdf") && pdfSha256);
          if (!hasCustomPdf && this.storage) {
            const rendered = await renderCertificatePdf({
              credentialId: entry.credentialId,
              credentialCode,
              organizationName: batch.organization.displayName,
              organizationCode: batch.organization.code,
              holderName: entry.learner.displayName,
              subjectRef: entry.learner.subjectRef,
              courseName: batch.course.name,
              courseCode: batch.course.code,
              result: entry.result,
              issuedAt: toRfc3339UtcSeconds(entry.issuedAt),
              expiresAt: entry.expiresAt ? toRfc3339UtcSeconds(entry.expiresAt) : null,
              verifyBaseUrl,
            });
            pdfObjectKey = `orgs/${batch.organizationId}/batches/${batch.id}/${entry.credentialId}.pdf`;
            await this.storage.putObject(pdfObjectKey, rendered.bytes, "application/pdf");
            pdfFileName = rendered.fileName;
            pdfSha256 = rendered.sha256;
          }

          const payload = normalizePayload({
            credentialId: entry.credentialId,
            issuerId: batch.organizationId,
            holder: entry.learner.displayName,
            courseId: batch.course.id,
            courseName: batch.course.name,
            result: entry.result,
            issuedAt: toRfc3339UtcSeconds(entry.issuedAt),
            expiresAt: entry.expiresAt ? toRfc3339UtcSeconds(entry.expiresAt) : null,
            nonce: entry.nonce,
            pdfSha256: pdfSha256 ?? null,
          });
          const payloadDigest = computePayloadDigest(payload);
          return {
            entry,
            credentialCode,
            pdfFileName,
            pdfObjectKey,
            pdfSha256: pdfSha256 ?? null,
            payload,
            payloadDigest,
          };
        }),
      );
      builtItems.push(...renderedSlice);
    }

    const tree = buildMerkleTree(
      builtItems.map((item) => ({
        key: item.entry.id,
        anchor,
        payloadDigest: item.payloadDigest,
      })),
    );
    const inputDigest = computeInputDigest(builtItems.map((item) => item.payloadDigest));

    const updatedBatch = await this.prisma.$transaction(
      async (tx) => {
        const locked = await tx.batch.updateMany({
          where: {
            id: batch.id,
            status: { in: [BatchStatus.DRAFT, BatchStatus.VALIDATED] },
            updatedAt: batch.updatedAt,
          },
          data: {
            status: BatchStatus.VALIDATED,
            entryCount: builtItems.length,
            merkleRoot: tree.root,
            inputDigest,
            approvedById: null,
          },
        });
        if (locked.count === 0) {
          throw new AppError(
            HttpStatus.CONFLICT,
            ERROR_CODES.INVALID_STATE_TRANSITION,
            "Trạng thái lô đã thay đổi khi kiểm tra dữ liệu",
          );
        }

        await this.bulkUpdateValidatedBatchEntries(
          tx,
          batch.id,
          builtItems.map((item) => ({
            id: item.entry.id,
            credentialCode: item.credentialCode,
            subjectRefSnapshot: normalizeText(item.entry.learner.subjectRef),
            holderNameSnapshot: normalizeText(item.entry.learner.displayName),
            courseNameSnapshot: normalizeText(batch.course.name),
            pdfFileName: item.pdfFileName,
            pdfObjectKey: item.pdfObjectKey,
            pdfSha256: item.pdfSha256,
            payloadJson: item.payload,
            payloadDigest: item.payloadDigest,
            leaf: tree.leaves[item.entry.id],
            proofJson: tree.proofs[item.entry.id] ?? [],
          })),
        );

        const saved = await tx.batch.findUniqueOrThrow({
          where: { id: batch.id },
          include: { entries: { orderBy: { createdAt: "asc" } } },
        });

        await this.auditService.record(tx, {
          actorUserId: actor.userId,
          actorRole: actor.role,
          actorName: actor.displayName,
          organizationId: batch.organizationId,
          action: "BATCH_VALIDATED",
          aggregateType: "BATCH",
          aggregateId: batch.id,
          correlationId,
          detail: `Đã chuẩn hóa và kiểm tra hợp lệ ${builtItems.length} dòng trong lô ${batch.code}`,
          metadata: { batchCode: batch.code, entryCount: builtItems.length, merkleRoot: tree.root },
        });

        return saved;
      },
      { maxWait: 10000, timeout: 30000 },
    );

    return mapBatch(updatedBatch, updatedBatch.entries);
  }

  async approve(
    actor: AuthenticatedUser,
    batchId: string,
    correlationId: string,
  ): Promise<BatchResponse> {
    const batch = await this.prisma.batch.findUnique({
      where: { id: batchId },
    });
    if (!batch) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ERROR_CODES.NOT_FOUND,
        "Không tìm thấy lô chứng chỉ",
      );
    }
    assertOrgScope(actor, batch.organizationId);
    runPolicy(() => assertBatchApprovable(batch.status));

    const updatedBatch = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.batch.updateMany({
        where: {
          id: batch.id,
          status: BatchStatus.VALIDATED,
          merkleRoot: { not: null },
          inputDigest: { not: null },
          updatedAt: batch.updatedAt,
        },
        data: {
          status: BatchStatus.APPROVED,
          approvedById: actor.userId,
        },
      });
      if (locked.count === 0) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ERROR_CODES.INVALID_STATE_TRANSITION,
          "Trạng thái lô đã thay đổi, không thể phê duyệt",
        );
      }

      const saved = await tx.batch.findUniqueOrThrow({
        where: { id: batch.id },
        include: { entries: { orderBy: { createdAt: "asc" } } },
      });

      await this.auditService.record(tx, {
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorName: actor.displayName,
        organizationId: batch.organizationId,
        action: "BATCH_APPROVED",
        aggregateType: "BATCH",
        aggregateId: batch.id,
        correlationId,
        detail: `Phê duyệt lô ${batch.code} (${batch.entryCount} học viên)`,
        metadata: { batchCode: batch.code, entryCount: batch.entryCount },
      });

      return saved;
    });

    return mapBatch(updatedBatch, updatedBatch.entries);
  }

  async freeze(
    actor: AuthenticatedUser,
    batchId: string,
    correlationId: string,
  ): Promise<BatchResponse> {
    const batch = await this.prisma.batch.findUnique({
      where: { id: batchId },
      include: {
        organization: true,
        entries: {
          orderBy: { createdAt: "asc" },
        },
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
        "Tổ chức phát hành không ở trạng thái ACTIVE",
      );
    }
    runPolicy(() => assertBatchFreezable(batch.status));

    if (!batch.merkleRoot || !batch.inputDigest || batch.entries.length === 0) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ERROR_CODES.CONFLICT,
        "Snapshot lô không đầy đủ; vui lòng kiểm tra và duyệt lại",
      );
    }

    const digests: string[] = [];
    for (const entry of batch.entries) {
      if (
        entry.validationStatus !== EntryValidationStatus.VALID ||
        !entry.payloadJson ||
        !entry.payloadDigest ||
        !entry.leaf ||
        !Array.isArray(entry.proofJson)
      ) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ERROR_CODES.CONFLICT,
          "Snapshot lô không khớp với bản đã duyệt; vui lòng kiểm tra và duyệt lại",
        );
      }

      const payload = entry.payloadJson as unknown as CredentialPayload;
      const proofPath = entry.proofJson as string[];
      if (
        payload.credentialId !== entry.credentialId ||
        payload.issuerId !== batch.organizationId ||
        payload.courseId !== batch.courseId ||
        (entry.pdfSha256 ?? null) !== (payload.pdfSha256 ?? null) ||
        computePayloadDigest(payload) !== entry.payloadDigest ||
        !verifyMerkleLeafProof(entry.leaf, proofPath, batch.merkleRoot)
      ) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ERROR_CODES.CONFLICT,
          "Snapshot lô không khớp với bản đã duyệt; vui lòng kiểm tra và duyệt lại",
        );
      }

      digests.push(entry.payloadDigest);
    }

    if (computeInputDigest(digests) !== batch.inputDigest) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ERROR_CODES.CONFLICT,
        "Snapshot lô không khớp với bản đã duyệt; vui lòng kiểm tra và duyệt lại",
      );
    }

    const frozenAt = this.clock.now();
    const expectedRoot = batch.merkleRoot;
    const expectedInputDigest = batch.inputDigest;

    const updatedBatch = await this.prisma.$transaction(
      async (tx) => {
        const locked = await tx.batch.updateMany({
          where: {
            id: batch.id,
            status: BatchStatus.APPROVED,
            merkleRoot: expectedRoot,
            inputDigest: expectedInputDigest,
          },
          data: {
            status: BatchStatus.FROZEN,
            entryCount: batch.entries.length,
            frozenAt,
          },
        });
        if (locked.count === 0) {
          throw new AppError(
            HttpStatus.CONFLICT,
            ERROR_CODES.INVALID_STATE_TRANSITION,
            "Trạng thái lô đã thay đổi, không thể đóng băng",
          );
        }

        const existingCreds = await tx.credential.findMany({
          where: { batchId: batch.id },
          select: { batchEntryId: true },
        });
        const existingEntryIds = new Set(existingCreds.map((row) => row.batchEntryId));
        const entriesToCreate = batch.entries.filter((entry) => !existingEntryIds.has(entry.id));

        if (entriesToCreate.length > 0) {
          const missingCodeCount = entriesToCreate.filter((entry) => !entry.credentialCode).length;
          const fallbackCodes = await this.allocateUniqueCredentialCodes(tx, missingCodeCount);
          let fallbackIdx = 0;
          const createRows = entriesToCreate.map((entry) => ({
            id: entry.credentialId,
            code: entry.credentialCode ?? fallbackCodes[fallbackIdx++],
            organizationId: batch.organizationId,
            batchId: batch.id,
            batchEntryId: entry.id,
            learnerId: entry.learnerId,
            status: CredentialStatus.PREPARED,
            payloadDigest: entry.payloadDigest as string,
            leaf: entry.leaf as string,
            pdfSha256: entry.pdfSha256,
            pdfObjectKey: entry.pdfObjectKey,
            issuedAt: entry.issuedAt,
            expiresAt: entry.expiresAt,
          }));

          for (let offset = 0; offset < createRows.length; offset += 500) {
            await tx.credential.createMany({
              data: createRows.slice(offset, offset + 500),
            });
          }
        }

        const saved = await tx.batch.findUniqueOrThrow({
          where: { id: batch.id },
          include: { entries: { orderBy: { createdAt: "asc" } } },
        });

        await this.auditService.record(tx, {
          actorUserId: actor.userId,
          actorRole: actor.role,
          actorName: actor.displayName,
          organizationId: batch.organizationId,
          action: "BATCH_FROZEN",
          aggregateType: "BATCH",
          aggregateId: batch.id,
          correlationId,
          detail: `Đóng băng lô ${batch.code} với Merkle root ${expectedRoot.slice(0, 18)}...`,
          metadata: {
            batchCode: batch.code,
            merkleRoot: expectedRoot,
            entryCount: batch.entries.length,
          },
        });

        return saved;
      },
      { maxWait: 10000, timeout: 30000 },
    );

    return mapBatch(updatedBatch, updatedBatch.entries);
  }

  private async bulkUpdateBatchEntryErrors(
    tx: Prisma.TransactionClient,
    batchId: string,
    items: Array<{
      id: string;
      validationStatus: EntryValidationStatus;
      validationErrors: string[];
    }>,
  ): Promise<void> {
    for (let offset = 0; offset < items.length; offset += 500) {
      const chunk = items.slice(offset, offset + 500);
      const ids = chunk.map((item) => item.id);
      const statuses = chunk.map((item) => item.validationStatus);
      const errorsJson = chunk.map((item) => JSON.stringify(item.validationErrors));

      await tx.$executeRaw(Prisma.sql`
        UPDATE "batch_entries" AS be
        SET
          "validation_status" = v.validation_status::"EntryValidationStatus",
          "validation_errors" = v.validation_errors::jsonb,
          "updated_at" = NOW()
        FROM UNNEST(
          ${ids}::text[],
          ${statuses}::text[],
          ${errorsJson}::text[]
        ) AS v(id, validation_status, validation_errors)
        WHERE be."id" = v.id AND be."batch_id" = ${batchId}
      `);
    }
  }

  private async bulkUpdateValidatedBatchEntries(
    tx: Prisma.TransactionClient,
    batchId: string,
    items: Array<{
      id: string;
      credentialCode: string;
      subjectRefSnapshot: string;
      holderNameSnapshot: string;
      courseNameSnapshot: string;
      pdfFileName: string | null;
      pdfObjectKey: string | null;
      pdfSha256: string | null;
      payloadJson: CredentialPayload;
      payloadDigest: string;
      leaf: string;
      proofJson: string[];
    }>,
  ): Promise<void> {
    for (let offset = 0; offset < items.length; offset += 500) {
      const chunk = items.slice(offset, offset + 500);
      const ids = chunk.map((item) => item.id);
      const credentialCodes = chunk.map((item) => item.credentialCode);
      const subjectRefs = chunk.map((item) => item.subjectRefSnapshot);
      const holderNames = chunk.map((item) => item.holderNameSnapshot);
      const courseNames = chunk.map((item) => item.courseNameSnapshot);
      const pdfFileNames = chunk.map((item) => item.pdfFileName);
      const pdfObjectKeys = chunk.map((item) => item.pdfObjectKey);
      const pdfSha256s = chunk.map((item) => item.pdfSha256);
      const payloadJsons = chunk.map((item) => JSON.stringify(item.payloadJson));
      const payloadDigests = chunk.map((item) => item.payloadDigest);
      const leaves = chunk.map((item) => item.leaf);
      const proofJsons = chunk.map((item) => JSON.stringify(item.proofJson));

      await tx.$executeRaw(Prisma.sql`
        UPDATE "batch_entries" AS be
        SET
          "credential_code" = v.credential_code,
          "subject_ref_snapshot" = v.subject_ref_snapshot,
          "holder_name_snapshot" = v.holder_name_snapshot,
          "course_name_snapshot" = v.course_name_snapshot,
          "pdf_file_name" = v.pdf_file_name,
          "pdf_object_key" = v.pdf_object_key,
          "pdf_sha256" = v.pdf_sha256,
          "validation_status" = 'VALID'::"EntryValidationStatus",
          "validation_errors" = '[]'::jsonb,
          "payload_json" = v.payload_json::jsonb,
          "payload_digest" = v.payload_digest,
          "leaf" = v.leaf,
          "proof_json" = v.proof_json::jsonb,
          "updated_at" = NOW()
        FROM UNNEST(
          ${ids}::text[],
          ${credentialCodes}::text[],
          ${subjectRefs}::text[],
          ${holderNames}::text[],
          ${courseNames}::text[],
          ${pdfFileNames}::text[],
          ${pdfObjectKeys}::text[],
          ${pdfSha256s}::text[],
          ${payloadJsons}::text[],
          ${payloadDigests}::text[],
          ${leaves}::text[],
          ${proofJsons}::text[]
        ) AS v(
          id,
          credential_code,
          subject_ref_snapshot,
          holder_name_snapshot,
          course_name_snapshot,
          pdf_file_name,
          pdf_object_key,
          pdf_sha256,
          payload_json,
          payload_digest,
          leaf,
          proof_json
        )
        WHERE be."id" = v.id AND be."batch_id" = ${batchId}
      `);
    }
  }

  private async allocateUniqueCredentialCodes(
    tx: Prisma.TransactionClient | PrismaService,
    count: number,
  ): Promise<string[]> {
    if (count === 0) {
      return [];
    }
    const allocated: string[] = [];
    const reserved = new Set<string>();

    for (let round = 0; round < 5 && allocated.length < count; round += 1) {
      const needed = count - allocated.length;
      const candidates: string[] = [];
      while (candidates.length < needed) {
        const candidate = generateCredentialCode();
        if (!reserved.has(candidate)) {
          reserved.add(candidate);
          candidates.push(candidate);
        }
      }

      const [existingCreds, existingEntries] = await Promise.all([
        tx.credential.findMany({
          where: { code: { in: candidates } },
          select: { code: true },
        }),
        tx.batchEntry.findMany({
          where: { credentialCode: { in: candidates } },
          select: { credentialCode: true },
        }),
      ]);
      const taken = new Set([
        ...existingCreds.map((row) => row.code),
        ...existingEntries
          .map((row) => row.credentialCode)
          .filter((code): code is string => Boolean(code)),
      ]);
      for (const candidate of candidates) {
        if (!taken.has(candidate)) {
          allocated.push(candidate);
        }
      }
    }

    while (allocated.length < count) {
      const fallback = `CERT-${this.idGenerator.next("cred").slice(-8).toUpperCase()}-${allocated.length}`;
      if (!reserved.has(fallback)) {
        reserved.add(fallback);
        allocated.push(fallback);
      }
    }

    return allocated;
  }
}
