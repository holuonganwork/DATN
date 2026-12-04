import { randomBytes } from "node:crypto";
import { HttpStatus, Inject, Injectable, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  Batch,
  BatchEntry,
  BatchStatus,
  BlockchainOperation,
  BlockchainTxStatus,
  CourseStatus,
  CredentialStatus,
  EntryValidationStatus,
  IssuerWalletStatus,
  OrganizationStatus,
  Prisma,
  Role,
} from "@prisma/client";
import { ulid } from "ulid";
import { BlockchainGateway, encodePublishBatchCalldata } from "@certchain/blockchain";
import { AuthenticatedUser } from "../../common/auth/auth-user.interface";
import { assertOrgScope, resolveActorOrganizationId } from "../../common/auth/org-scope";
import { CLOCK_PORT, Clock } from "../../common/clock";
import { AppError } from "../../common/errors/app-error";
import { ERROR_CODES } from "../../common/errors/error-codes";
import { IdempotencyService } from "../../common/idempotency/idempotency.service";
import { parseTabularImportInput, pickField } from "../../common/import/tabular-import.parser";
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
  CredentialAnchor,
  CredentialPayload,
  generateCredentialCode,
  normalizeAddress,
  normalizePayload,
  normalizeText,
  toRfc3339UtcSeconds,
  verifyMerkleLeafProof,
} from "@certchain/credential-core";
import { BLOCKCHAIN_GATEWAY } from "../blockchain/blockchain.tokens";
import { ISSUANCE_PORT, IssuancePort } from "../issuance/issuance.port";
import {
  assertBatchApprovable,
  assertBatchEditable,
  assertBatchFreezable,
  assertBatchPublishable,
  assertBatchValidatable,
  BatchPolicyError,
  validateBatchEntries,
} from "./batch.policy";
import { CreateBatchDto } from "./dto/create-batch.dto";
import { UpdateBatchEntryDto } from "./dto/update-batch-entry.dto";
import { UpsertBatchEntryDto } from "./dto/upsert-batch-entry.dto";

export interface BatchEntryResponse {
  id: string;
  batchId: string;
  learnerId: string;
  credentialId: string;
  subjectRef: string;
  holderName: string;
  courseName: string;
  result: string;
  issuedAt: string;
  expiresAt: string | null;
  nonce: string;
  pdfFileName: string | null;
  pdfSha256: string | null;
  validationStatus: EntryValidationStatus;
  validationErrors: string[];
  payloadDigest: string | null;
  leaf: string | null;
  proofPath: string[];
}

export interface BatchResponse {
  id: string;
  code: string;
  organizationId: string;
  courseId: string;
  title: string;
  status: BatchStatus;
  chainId: number;
  registryAddress: string;
  merkleRoot: string | null;
  inputDigest: string | null;
  entryCount: number;
  issuanceRef: string | null;
  failureCode: string | null;
  createdById: string;
  approvedById: string | null;
  frozenAt: string | null;
  confirmedAt: string | null;
  reissueOfCredentialId: string | null;
  createdAt: string;
  updatedAt: string;
  entries?: BatchEntryResponse[];
}

const mapEntry = (entry: BatchEntry): BatchEntryResponse => ({
  id: entry.id,
  batchId: entry.batchId,
  learnerId: entry.learnerId,
  credentialId: entry.credentialId,
  subjectRef: entry.subjectRefSnapshot,
  holderName: entry.holderNameSnapshot,
  courseName: entry.courseNameSnapshot,
  result: entry.result,
  issuedAt: toRfc3339UtcSeconds(entry.issuedAt),
  expiresAt: entry.expiresAt ? toRfc3339UtcSeconds(entry.expiresAt) : null,
  nonce: entry.nonce,
  pdfFileName: entry.pdfFileName,
  pdfSha256: entry.pdfSha256,
  validationStatus: entry.validationStatus,
  validationErrors: Array.isArray(entry.validationErrors)
    ? (entry.validationErrors as string[])
    : [],
  payloadDigest: entry.payloadDigest,
  leaf: entry.leaf,
  proofPath: Array.isArray(entry.proofJson) ? (entry.proofJson as string[]) : [],
});

const mapBatch = (batch: Batch, entries?: BatchEntry[]): BatchResponse => ({
  id: batch.id,
  code: batch.code,
  organizationId: batch.organizationId,
  courseId: batch.courseId,
  title: batch.title,
  status: batch.status,
  chainId: batch.anchorChainId,
  registryAddress: batch.anchorRegistryAddress,
  merkleRoot: batch.merkleRoot,
  inputDigest: batch.inputDigest,
  entryCount: batch.entryCount,
  issuanceRef: batch.issuanceRef,
  failureCode: batch.failureCode,
  createdById: batch.createdById,
  approvedById: batch.approvedById,
  frozenAt: batch.frozenAt?.toISOString() ?? null,
  confirmedAt: batch.confirmedAt?.toISOString() ?? null,
  reissueOfCredentialId: batch.reissueOfCredentialId,
  createdAt: batch.createdAt.toISOString(),
  updatedAt: batch.updatedAt.toISOString(),
  ...(entries ? { entries: entries.map(mapEntry) } : {}),
});

const runPolicy = <T>(fn: () => T): T => {
  try {
    return fn();
  } catch (error) {
    if (error instanceof BatchPolicyError) {
      throw new AppError(error.statusCode, error.code, error.message, error.details);
    }
    throw error;
  }
};

@Injectable()
export class BatchesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppEnv, true>,
    private readonly auditService: AuditService,
    private readonly idempotencyService: IdempotencyService,
    @Inject(ISSUANCE_PORT) private readonly issuancePort: IssuancePort,
    @Inject(CLOCK_PORT) private readonly clock: Clock,
    @Optional() @Inject(BLOCKCHAIN_GATEWAY) private readonly blockchainGateway?: BlockchainGateway,
  ) {}

  async create(
    actor: AuthenticatedUser,
    dto: CreateBatchDto,
    correlationId: string,
  ): Promise<BatchResponse> {
    const organizationId = resolveActorOrganizationId(actor, dto.organizationId);
    const org = await this.prisma.organization.findUnique({ where: { id: organizationId } });
    if (!org) {
      throw new AppError(HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND, "Không tìm thấy tổ chức");
    }
    if (org.status !== OrganizationStatus.ACTIVE) {
      throw new AppError(
        HttpStatus.FORBIDDEN,
        ERROR_CODES.ORGANIZATION_NOT_ACTIVE,
        "Chỉ tổ chức đang ACTIVE mới được tạo lô chứng chỉ",
      );
    }

    const course = await this.prisma.course.findUnique({ where: { id: dto.courseId } });
    if (!course || course.organizationId !== organizationId) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ERROR_CODES.NOT_FOUND,
        "Không tìm thấy khóa học thuộc tổ chức",
      );
    }
    if (course.status !== CourseStatus.ACTIVE) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ERROR_CODES.CONFLICT,
        "Không thể tạo lô mới cho khóa học đã lưu trữ",
      );
    }

    const chainId = this.config.get("ANCHOR_CHAIN_ID", { infer: true });
    const registryAddress = normalizeAddress(
      this.config.get("ANCHOR_REGISTRY_ADDRESS", { infer: true }),
    );
    const batchId = `bat_${ulid().toLowerCase()}`;
    const code = `BATCH-${batchId.slice(-6).toUpperCase()}`;

    const created = await this.prisma.$transaction(async (tx) => {
      const batch = await tx.batch.create({
        data: {
          id: batchId,
          code,
          organizationId,
          courseId: course.id,
          title: normalizeText(dto.title),
          status: BatchStatus.DRAFT,
          anchorChainId: chainId,
          anchorRegistryAddress: registryAddress,
          createdById: actor.userId,
        },
      });
      await this.auditService.record(tx, {
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorName: actor.displayName,
        organizationId,
        action: "BATCH_CREATED",
        aggregateType: "BATCH",
        aggregateId: batch.id,
        correlationId,
        detail: `Tạo lô chứng chỉ ${batch.code} (${batch.title})`,
        metadata: { code: batch.code, courseId: course.id, status: batch.status },
      });
      return batch;
    });

    return mapBatch(created, []);
  }

  async findAll(
    user: AuthenticatedUser,
    query: PaginationQueryDto & {
      organizationId?: string;
      status?: BatchStatus;
      courseId?: string;
    },
  ): Promise<PaginatedPayload<BatchResponse>> {
    const scopedOrgId =
      user.role === Role.SYSTEM_ADMIN ? query.organizationId : (user.organizationId ?? "__none__");

    const where: Prisma.BatchWhereInput = {
      ...(scopedOrgId ? { organizationId: scopedOrgId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.courseId ? { courseId: query.courseId } : {}),
    };

    const skip = (query.page - 1) * query.pageSize;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.batch.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: query.pageSize,
      }),
      this.prisma.batch.count({ where }),
    ]);

    return {
      items: rows.map((row) => mapBatch(row)),
      pagination: { page: query.page, pageSize: query.pageSize, total },
    };
  }

  async findOne(user: AuthenticatedUser, id: string): Promise<BatchResponse> {
    const batch = await this.prisma.batch.findUnique({
      where: { id },
      include: {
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
    assertOrgScope(user, batch.organizationId);
    return mapBatch(batch, batch.entries);
  }

  async importEntries(
    actor: AuthenticatedUser,
    batchId: string,
    body: unknown,
    contentType: string | undefined,
    correlationId: string,
  ) {
    const batch = await this.prisma.batch.findUnique({
      where: { id: batchId },
      include: { course: true },
    });
    if (!batch) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ERROR_CODES.NOT_FOUND,
        "Không tìm thấy lô chứng chỉ",
      );
    }
    assertOrgScope(actor, batch.organizationId);
    runPolicy(() => assertBatchEditable(batch.status));

    const { sourceFormat, rows } = parseTabularImportInput(body, contentType);
    const rowErrors: Array<{ row: number; subjectRef?: string; errors: string[] }> = [];
    const seenKeys = new Set<string>();

    const parsedRows: Array<{
      rowNumber: number;
      learnerIdInput: string | null;
      subjectRef: string | null;
      displayName: string | null;
      cohort: string | null;
      contactRef: string | null;
      result: string;
      issuedAt: Date;
      expiresAt: Date | null;
    }> = [];

    for (const row of rows) {
      const errors: string[] = [];
      const rawLearnerId = pickField(row.raw, ["learnerId", "learner_id"]);
      const rawSubject = pickField(row.raw, ["subjectRef", "subject_ref", "ma_hoc_vien"]);
      const rawName = pickField(row.raw, [
        "displayName",
        "display_name",
        "holderName",
        "holder_name",
        "ho_ten",
      ]);
      const rawCohort = pickField(row.raw, ["cohort", "lop", "khoa"]);
      const rawContact = pickField(row.raw, ["contactRef", "contact_ref", "lien_he"]);
      const rawResult = pickField(row.raw, ["result", "ket_qua", "diem"]);
      const rawIssuedAt = pickField(row.raw, ["issuedAt", "issued_at", "ngay_cap"]);
      const rawExpiresAt = pickField(row.raw, ["expiresAt", "expires_at", "ngay_het_han"]);

      const learnerIdInput = rawLearnerId ? normalizeText(rawLearnerId) : null;
      const subjectRef = rawSubject ? normalizeText(rawSubject).toUpperCase() : null;
      const displayName = rawName ? normalizeText(rawName) : null;
      const cohort = rawCohort ? normalizeText(rawCohort) : null;
      const contactRef = rawContact ? normalizeText(rawContact) : null;
      const result = rawResult ? normalizeText(rawResult) : "";

      if (!learnerIdInput && !subjectRef) {
        errors.push("Cần cung cấp learnerId hoặc subjectRef");
      }
      if (subjectRef && (subjectRef.length < 2 || subjectRef.length > 64)) {
        errors.push("subjectRef phải có từ 2 đến 64 ký tự");
      }
      if (displayName && (displayName.length < 2 || displayName.length > 120)) {
        errors.push("displayName phải có từ 2 đến 120 ký tự");
      }
      if (result.length < 1 || result.length > 120) {
        errors.push("result phải có từ 1 đến 120 ký tự");
      }

      let issuedAt = new Date(Number.NaN);
      if (!rawIssuedAt) {
        errors.push("Thiếu ngày cấp issuedAt");
      } else {
        try {
          issuedAt = parseStrictIsoDate(rawIssuedAt);
        } catch (err) {
          errors.push(err instanceof Error ? err.message : "Ngày cấp issuedAt không hợp lệ");
        }
      }

      let expiresAt: Date | null = null;
      if (rawExpiresAt) {
        try {
          expiresAt = parseStrictIsoDate(rawExpiresAt);
          if (!Number.isNaN(issuedAt.getTime()) && expiresAt.getTime() <= issuedAt.getTime()) {
            errors.push("Ngày hết hạn expiresAt phải sau ngày cấp");
          }
        } catch (err) {
          errors.push(err instanceof Error ? err.message : "Ngày hết hạn expiresAt không hợp lệ");
        }
      }

      const dedupeKey = learnerIdInput
        ? `id:${learnerIdInput}`
        : subjectRef
          ? `ref:${subjectRef}`
          : "";
      if (dedupeKey && seenKeys.has(dedupeKey)) {
        errors.push(`Học viên bị trùng trong dữ liệu nhập (${subjectRef ?? learnerIdInput})`);
      }
      if (dedupeKey) {
        seenKeys.add(dedupeKey);
      }

      if (errors.length > 0) {
        rowErrors.push({ row: row.rowNumber, subjectRef: subjectRef ?? undefined, errors });
      } else {
        parsedRows.push({
          rowNumber: row.rowNumber,
          learnerIdInput,
          subjectRef,
          displayName,
          cohort,
          contactRef,
          result,
          issuedAt,
          expiresAt,
        });
      }
    }

    const inputIds = parsedRows.map((r) => r.learnerIdInput).filter((v): v is string => Boolean(v));
    const inputRefs = parsedRows.map((r) => r.subjectRef).filter((v): v is string => Boolean(v));

    const existingLearners =
      inputIds.length > 0 || inputRefs.length > 0
        ? await this.prisma.learner.findMany({
            where: {
              organizationId: batch.organizationId,
              OR: [
                ...(inputIds.length > 0 ? [{ id: { in: inputIds } }] : []),
                ...(inputRefs.length > 0 ? [{ subjectRef: { in: inputRefs } }] : []),
              ],
            },
          })
        : [];

    const byId = new Map(existingLearners.map((l) => [l.id, l]));
    const byRef = new Map(existingLearners.map((l) => [l.subjectRef, l]));

    const learnersToCreate: Array<{
      id: string;
      organizationId: string;
      subjectRef: string;
      displayName: string;
      cohort: string | null;
      contactRef: string | null;
    }> = [];

    const resolvedRows: Array<{
      rowNumber: number;
      learnerId: string;
      subjectRef: string;
      displayName: string;
      result: string;
      issuedAt: Date;
      expiresAt: Date | null;
    }> = [];

    for (const item of parsedRows) {
      const existing = item.learnerIdInput
        ? byId.get(item.learnerIdInput)
        : item.subjectRef
          ? byRef.get(item.subjectRef)
          : undefined;

      if (existing) {
        resolvedRows.push({
          rowNumber: item.rowNumber,
          learnerId: existing.id,
          subjectRef: existing.subjectRef,
          displayName: existing.displayName,
          result: item.result,
          issuedAt: item.issuedAt,
          expiresAt: item.expiresAt,
        });
        continue;
      }

      if (item.learnerIdInput && !item.subjectRef) {
        rowErrors.push({
          row: item.rowNumber,
          errors: [`Không tìm thấy học viên ${item.learnerIdInput} thuộc tổ chức`],
        });
        continue;
      }

      if (!item.subjectRef || !item.displayName) {
        rowErrors.push({
          row: item.rowNumber,
          subjectRef: item.subjectRef ?? undefined,
          errors: ["Học viên chưa có trong hệ thống: cần cung cấp cả subjectRef và displayName"],
        });
        continue;
      }

      const newLearnerId = `lrn_${ulid().toLowerCase()}`;
      learnersToCreate.push({
        id: newLearnerId,
        organizationId: batch.organizationId,
        subjectRef: item.subjectRef,
        displayName: item.displayName,
        cohort: item.cohort,
        contactRef: item.contactRef,
      });
      resolvedRows.push({
        rowNumber: item.rowNumber,
        learnerId: newLearnerId,
        subjectRef: item.subjectRef,
        displayName: item.displayName,
        result: item.result,
        issuedAt: item.issuedAt,
        expiresAt: item.expiresAt,
      });
    }

    if (resolvedRows.length > 0) {
      const existingEntries = await this.prisma.batchEntry.findMany({
        where: {
          batchId,
          learnerId: { in: resolvedRows.map((r) => r.learnerId) },
        },
        select: { learnerId: true },
      });
      const inBatchSet = new Set(existingEntries.map((e) => e.learnerId));
      for (const item of resolvedRows) {
        if (inBatchSet.has(item.learnerId)) {
          rowErrors.push({
            row: item.rowNumber,
            subjectRef: item.subjectRef,
            errors: [`Học viên ${item.subjectRef} đã có trong lô ${batch.code}`],
          });
        }
      }
    }

    if (rowErrors.length > 0) {
      rowErrors.sort((a, b) => a.row - b.row);
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ERROR_CODES.VALIDATION_ERROR,
        `Dữ liệu nhập vào lô có ${rowErrors.length} dòng lỗi`,
        { rowErrors, errorCount: rowErrors.length, totalRows: rows.length },
      );
    }

    const entryCreateRows = resolvedRows.map((item) => ({
      id: `ent_${ulid().toLowerCase()}`,
      batchId,
      learnerId: item.learnerId,
      credentialId: `cred_${ulid().toLowerCase()}`,
      subjectRefSnapshot: item.subjectRef,
      holderNameSnapshot: item.displayName,
      courseNameSnapshot: normalizeText(batch.course.name),
      result: item.result,
      issuedAt: item.issuedAt,
      expiresAt: item.expiresAt,
      nonce: `n_${randomBytes(8).toString("hex")}`,
      pdfFileName: null,
      pdfSha256: null,
      validationStatus: EntryValidationStatus.PENDING,
      validationErrors: [],
    }));

    const savedBatch = await this.prisma.$transaction(
      async (tx) => {
        const locked = await tx.batch.updateMany({
          where: {
            id: batchId,
            status: { in: [BatchStatus.DRAFT, BatchStatus.VALIDATED] },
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
            ERROR_CODES.BATCH_NOT_MUTABLE,
            "Lô không ở trạng thái cho phép chỉnh sửa danh sách",
          );
        }

        for (let offset = 0; offset < learnersToCreate.length; offset += 500) {
          await tx.learner.createMany({ data: learnersToCreate.slice(offset, offset + 500) });
        }
        for (let offset = 0; offset < entryCreateRows.length; offset += 500) {
          await tx.batchEntry.createMany({ data: entryCreateRows.slice(offset, offset + 500) });
        }

        const totalEntries = await tx.batchEntry.count({ where: { batchId } });
        const updated = await tx.batch.update({
          where: { id: batchId },
          data: {
            status: BatchStatus.DRAFT,
            entryCount: totalEntries,
            merkleRoot: null,
            inputDigest: null,
            approvedById: null,
          },
        });

        await this.auditService.record(tx, {
          actorUserId: actor.userId,
          actorRole: actor.role,
          actorName: actor.displayName,
          organizationId: batch.organizationId,
          action: "BATCH_ENTRIES_IMPORTED",
          aggregateType: "BATCH",
          aggregateId: batch.id,
          correlationId,
          detail: `Nhập hàng loạt ${entryCreateRows.length} dòng vào lô ${batch.code} (${sourceFormat})`,
          metadata: {
            batchCode: batch.code,
            importedCount: entryCreateRows.length,
            createdLearnersCount: learnersToCreate.length,
            sourceFormat,
          },
        });

        return updated;
      },
      { maxWait: 10000, timeout: 30000 },
    );

    return {
      batch: mapBatch(savedBatch),
      importedCount: entryCreateRows.length,
      createdLearnersCount: learnersToCreate.length,
      sourceFormat,
    };
  }

  async addEntry(
    actor: AuthenticatedUser,
    batchId: string,
    dto: UpsertBatchEntryDto,
    correlationId: string,
  ): Promise<BatchResponse> {
    const batch = await this.prisma.batch.findUnique({
      where: { id: batchId },
      include: { course: true },
    });
    if (!batch) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ERROR_CODES.NOT_FOUND,
        "Không tìm thấy lô chứng chỉ",
      );
    }
    assertOrgScope(actor, batch.organizationId);
    runPolicy(() => assertBatchEditable(batch.status));

    const learner = await this.prisma.learner.findUnique({ where: { id: dto.learnerId } });
    if (!learner || learner.organizationId !== batch.organizationId) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ERROR_CODES.NOT_FOUND,
        "Không tìm thấy học viên thuộc tổ chức",
      );
    }

    const duplicate = await this.prisma.batchEntry.findUnique({
      where: { batchId_learnerId: { batchId, learnerId: learner.id } },
    });
    if (duplicate) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ERROR_CODES.CONFLICT,
        `Học viên ${learner.subjectRef} đã có trong lô ${batch.code}`,
      );
    }

    const entryId = `ent_${ulid().toLowerCase()}`;
    const credentialId = `cred_${ulid().toLowerCase()}`;
    const nonce = `n_${randomBytes(8).toString("hex")}`;

    const updatedBatch = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.batch.updateMany({
        where: {
          id: batchId,
          status: { in: [BatchStatus.DRAFT, BatchStatus.VALIDATED] },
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
          ERROR_CODES.BATCH_NOT_MUTABLE,
          "Lô không ở trạng thái cho phép chỉnh sửa danh sách",
        );
      }

      const duplicateInsideTx = await tx.batchEntry.findUnique({
        where: { batchId_learnerId: { batchId, learnerId: learner.id } },
      });
      if (duplicateInsideTx) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ERROR_CODES.CONFLICT,
          `Học viên ${learner.subjectRef} đã có trong lô ${batch.code}`,
        );
      }

      await tx.batchEntry.create({
        data: {
          id: entryId,
          batchId,
          learnerId: learner.id,
          credentialId,
          subjectRefSnapshot: normalizeText(learner.subjectRef),
          holderNameSnapshot: normalizeText(learner.displayName),
          courseNameSnapshot: normalizeText(batch.course.name),
          result: normalizeText(dto.result),
          issuedAt: parseStrictIsoDate(dto.issuedAt),
          expiresAt: dto.expiresAt ? parseStrictIsoDate(dto.expiresAt) : null,
          nonce,
          pdfFileName: null,
          pdfSha256: null,
          validationStatus: EntryValidationStatus.PENDING,
          validationErrors: [],
        },
      });

      const count = await tx.batchEntry.count({ where: { batchId } });
      const saved = await tx.batch.update({
        where: { id: batchId },
        data: {
          status: BatchStatus.DRAFT,
          entryCount: count,
          merkleRoot: null,
          inputDigest: null,
          approvedById: null,
        },
        include: { entries: { orderBy: { createdAt: "asc" } } },
      });

      await this.auditService.record(tx, {
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorName: actor.displayName,
        organizationId: batch.organizationId,
        action: "BATCH_ENTRY_ADDED",
        aggregateType: "BATCH",
        aggregateId: batch.id,
        correlationId,
        detail: `Thêm học viên ${learner.subjectRef} vào lô ${batch.code}`,
        metadata: { batchCode: batch.code, entryId, subjectRef: learner.subjectRef },
      });

      return saved;
    });

    return mapBatch(updatedBatch, updatedBatch.entries);
  }

  async updateEntry(
    actor: AuthenticatedUser,
    batchId: string,
    entryId: string,
    dto: UpdateBatchEntryDto,
    correlationId: string,
  ): Promise<BatchResponse> {
    const batch = await this.prisma.batch.findUnique({ where: { id: batchId } });
    if (!batch) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ERROR_CODES.NOT_FOUND,
        "Không tìm thấy lô chứng chỉ",
      );
    }
    assertOrgScope(actor, batch.organizationId);
    runPolicy(() => assertBatchEditable(batch.status));

    const entry = await this.prisma.batchEntry.findUnique({ where: { id: entryId } });
    if (!entry || entry.batchId !== batchId) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ERROR_CODES.NOT_FOUND,
        "Không tìm thấy dòng chứng chỉ",
      );
    }

    const updatedBatch = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.batch.updateMany({
        where: {
          id: batchId,
          status: { in: [BatchStatus.DRAFT, BatchStatus.VALIDATED] },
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
          ERROR_CODES.BATCH_NOT_MUTABLE,
          "Lô không ở trạng thái cho phép chỉnh sửa danh sách",
        );
      }

      await tx.batchEntry.update({
        where: { id: entryId },
        data: {
          ...(dto.result !== undefined ? { result: normalizeText(dto.result) } : {}),
          ...(dto.issuedAt !== undefined ? { issuedAt: parseStrictIsoDate(dto.issuedAt) } : {}),
          ...(dto.expiresAt !== undefined
            ? { expiresAt: dto.expiresAt === null ? null : parseStrictIsoDate(dto.expiresAt) }
            : {}),
          validationStatus: EntryValidationStatus.PENDING,
          validationErrors: [],
          payloadJson: Prisma.DbNull,
          payloadDigest: null,
          leaf: null,
          proofJson: Prisma.DbNull,
        },
      });

      const saved = await tx.batch.findUniqueOrThrow({
        where: { id: batchId },
        include: { entries: { orderBy: { createdAt: "asc" } } },
      });

      await this.auditService.record(tx, {
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorName: actor.displayName,
        organizationId: batch.organizationId,
        action: "BATCH_ENTRY_UPDATED",
        aggregateType: "BATCH",
        aggregateId: batch.id,
        correlationId,
        detail: `Cập nhật dòng ${entryId} trong lô ${batch.code}`,
        metadata: { batchCode: batch.code, entryId },
      });

      return saved;
    });

    return mapBatch(updatedBatch, updatedBatch.entries);
  }

  async removeEntry(
    actor: AuthenticatedUser,
    batchId: string,
    entryId: string,
    correlationId: string,
  ): Promise<BatchResponse> {
    const batch = await this.prisma.batch.findUnique({ where: { id: batchId } });
    if (!batch) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ERROR_CODES.NOT_FOUND,
        "Không tìm thấy lô chứng chỉ",
      );
    }
    assertOrgScope(actor, batch.organizationId);
    runPolicy(() => assertBatchEditable(batch.status));

    const entry = await this.prisma.batchEntry.findUnique({ where: { id: entryId } });
    if (!entry || entry.batchId !== batchId) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ERROR_CODES.NOT_FOUND,
        "Không tìm thấy dòng chứng chỉ",
      );
    }

    const updatedBatch = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.batch.updateMany({
        where: {
          id: batchId,
          status: { in: [BatchStatus.DRAFT, BatchStatus.VALIDATED] },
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
          ERROR_CODES.BATCH_NOT_MUTABLE,
          "Lô không ở trạng thái cho phép chỉnh sửa danh sách",
        );
      }

      await tx.batchEntry.delete({ where: { id: entryId } });
      const count = await tx.batchEntry.count({ where: { batchId } });
      const saved = await tx.batch.update({
        where: { id: batchId },
        data: {
          status: BatchStatus.DRAFT,
          entryCount: count,
          merkleRoot: null,
          inputDigest: null,
          approvedById: null,
        },
        include: { entries: { orderBy: { createdAt: "asc" } } },
      });

      await this.auditService.record(tx, {
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorName: actor.displayName,
        organizationId: batch.organizationId,
        action: "BATCH_ENTRY_REMOVED",
        aggregateType: "BATCH",
        aggregateId: batch.id,
        correlationId,
        detail: `Xóa dòng ${entryId} khỏi lô ${batch.code}`,
        metadata: { batchCode: batch.code, entryId },
      });

      return saved;
    });

    return mapBatch(updatedBatch, updatedBatch.entries);
  }

  async validate(
    actor: AuthenticatedUser,
    batchId: string,
    correlationId: string,
  ): Promise<BatchResponse> {
    const batch = await this.prisma.batch.findUnique({
      where: { id: batchId },
      include: {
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

    const builtItems = batch.entries.map((entry) => {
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
        pdfSha256: null,
      });
      const payloadDigest = computePayloadDigest(payload);
      return { entry, payload, payloadDigest };
    });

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
            subjectRefSnapshot: normalizeText(item.entry.learner.subjectRef),
            holderNameSnapshot: normalizeText(item.entry.learner.displayName),
            courseNameSnapshot: normalizeText(batch.course.name),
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
          const codes = await this.allocateUniqueCredentialCodes(tx, entriesToCreate.length);
          const createRows = entriesToCreate.map((entry, idx) => ({
            id: entry.credentialId,
            code: codes[idx],
            organizationId: batch.organizationId,
            batchId: batch.id,
            batchEntryId: entry.id,
            learnerId: entry.learnerId,
            status: CredentialStatus.PREPARED,
            payloadDigest: entry.payloadDigest as string,
            leaf: entry.leaf as string,
            pdfSha256: entry.pdfSha256,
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
            id: `btx_${ulid().toLowerCase()}`,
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
      subjectRefSnapshot: string;
      holderNameSnapshot: string;
      courseNameSnapshot: string;
      payloadJson: CredentialPayload;
      payloadDigest: string;
      leaf: string;
      proofJson: string[];
    }>,
  ): Promise<void> {
    for (let offset = 0; offset < items.length; offset += 500) {
      const chunk = items.slice(offset, offset + 500);
      const ids = chunk.map((item) => item.id);
      const subjectRefs = chunk.map((item) => item.subjectRefSnapshot);
      const holderNames = chunk.map((item) => item.holderNameSnapshot);
      const courseNames = chunk.map((item) => item.courseNameSnapshot);
      const payloadJsons = chunk.map((item) => JSON.stringify(item.payloadJson));
      const payloadDigests = chunk.map((item) => item.payloadDigest);
      const leaves = chunk.map((item) => item.leaf);
      const proofJsons = chunk.map((item) => JSON.stringify(item.proofJson));

      await tx.$executeRaw(Prisma.sql`
        UPDATE "batch_entries" AS be
        SET
          "subject_ref_snapshot" = v.subject_ref_snapshot,
          "holder_name_snapshot" = v.holder_name_snapshot,
          "course_name_snapshot" = v.course_name_snapshot,
          "validation_status" = 'VALID'::"EntryValidationStatus",
          "validation_errors" = '[]'::jsonb,
          "payload_json" = v.payload_json::jsonb,
          "payload_digest" = v.payload_digest,
          "leaf" = v.leaf,
          "proof_json" = v.proof_json::jsonb,
          "updated_at" = NOW()
        FROM UNNEST(
          ${ids}::text[],
          ${subjectRefs}::text[],
          ${holderNames}::text[],
          ${courseNames}::text[],
          ${payloadJsons}::text[],
          ${payloadDigests}::text[],
          ${leaves}::text[],
          ${proofJsons}::text[]
        ) AS v(
          id,
          subject_ref_snapshot,
          holder_name_snapshot,
          course_name_snapshot,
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
    tx: Prisma.TransactionClient,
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

      const existing = await tx.credential.findMany({
        where: { code: { in: candidates } },
        select: { code: true },
      });
      const taken = new Set(existing.map((row) => row.code));
      for (const candidate of candidates) {
        if (!taken.has(candidate)) {
          allocated.push(candidate);
        }
      }
    }

    while (allocated.length < count) {
      const fallback = `CERT-${ulid().slice(-8).toUpperCase()}-${allocated.length}`;
      if (!reserved.has(fallback)) {
        reserved.add(fallback);
        allocated.push(fallback);
      }
    }

    return allocated;
  }
}
