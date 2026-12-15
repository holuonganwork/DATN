import { randomBytes } from "node:crypto";
import { HttpStatus, Inject, Injectable, Optional } from "@nestjs/common";
import { BatchStatus, EntryValidationStatus, Prisma } from "@prisma/client";
import { computePdfSha256, normalizeText } from "@certchain/credential-core";
import { AuthenticatedUser } from "../../common/auth/auth-user.interface";
import { assertOrgScope } from "../../common/auth/org-scope";
import { AppError } from "../../common/errors/app-error";
import { ERROR_CODES } from "../../common/errors/error-codes";
import { ID_GENERATOR_PORT, IdGenerator, UlidGenerator } from "../../common/id-generator";
import { parseTabularImportInput, pickField } from "../../common/import/tabular-import.parser";
import { parseStrictIsoDate } from "../../common/validators/strict-iso-date.validator";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { OBJECT_STORAGE_PORT, ObjectStoragePort } from "../storage/storage.port";
import { BatchResponse, mapBatch, runPolicy } from "./batch.mapper";
import { assertBatchEditable } from "./batch.policy";
import { UpdateBatchEntryDto } from "./dto/update-batch-entry.dto";
import { UpsertBatchEntryDto } from "./dto/upsert-batch-entry.dto";

@Injectable()
export class BatchEntriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    @Optional()
    @Inject(ID_GENERATOR_PORT)
    private readonly idGenerator: IdGenerator = new UlidGenerator(),
    @Optional()
    @Inject(OBJECT_STORAGE_PORT)
    private readonly storage?: ObjectStoragePort,
  ) {}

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

      const newLearnerId = this.idGenerator.next("lrn");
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
      id: this.idGenerator.next("ent"),
      batchId,
      learnerId: item.learnerId,
      credentialId: this.idGenerator.next("cred"),
      subjectRefSnapshot: item.subjectRef,
      holderNameSnapshot: item.displayName,
      courseNameSnapshot: normalizeText(batch.course.name),
      result: item.result,
      issuedAt: item.issuedAt,
      expiresAt: item.expiresAt,
      nonce: `n_${randomBytes(8).toString("hex")}`,
      pdfFileName: null,
      pdfObjectKey: null,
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

    const entryId = this.idGenerator.next("ent");
    const credentialId = this.idGenerator.next("cred");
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
          pdfObjectKey: null,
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
          pdfFileName: null,
          pdfObjectKey: null,
          pdfSha256: null,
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

  async uploadEntryPdf(
    actor: AuthenticatedUser,
    batchId: string,
    entryId: string,
    body: { fileName?: string; pdfBase64?: string },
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

    if (!body?.pdfBase64 || typeof body.pdfBase64 !== "string") {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ERROR_CODES.VALIDATION_ERROR,
        "Thiếu dữ liệu pdfBase64 hợp lệ",
      );
    }
    const cleanBase64 = body.pdfBase64.replace(/^data:application\/pdf;base64,/i, "").trim();
    const bytes = Buffer.from(cleanBase64, "base64");
    if (bytes.length === 0 || bytes.length > 5 * 1024 * 1024) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ERROR_CODES.VALIDATION_ERROR,
        "Tệp PDF phải có dung lượng từ 1 byte đến tối đa 5 MB",
      );
    }
    if (bytes.subarray(0, 5).toString("ascii") !== "%PDF-") {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ERROR_CODES.VALIDATION_ERROR,
        "Tệp tải lên không đúng định dạng PDF (%PDF-)",
      );
    }
    if (!this.storage) {
      throw new AppError(
        HttpStatus.SERVICE_UNAVAILABLE,
        ERROR_CODES.CONFLICT,
        "Kho lưu trữ PDF chưa được cấu hình",
      );
    }

    const pdfSha256 = computePdfSha256(bytes);
    const rawName = (body.fileName ?? `${entry.credentialCode ?? entry.credentialId}.pdf`).trim();
    const safeFileName = rawName.replace(/[^A-Za-z0-9._-]/g, "_") || `${entry.credentialId}.pdf`;
    const normalizedFileName = safeFileName.toLowerCase().endsWith(".pdf")
      ? safeFileName
      : `${safeFileName}.pdf`;
    const pdfObjectKey = `orgs/${batch.organizationId}/batches/${batch.id}/${entry.credentialId}-custom.pdf`;

    await this.storage.putObject(pdfObjectKey, bytes, "application/pdf");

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
          pdfFileName: normalizedFileName,
          pdfObjectKey,
          pdfSha256,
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
        action: "BATCH_ENTRY_PDF_UPLOADED",
        aggregateType: "BATCH",
        aggregateId: batch.id,
        correlationId,
        detail: `Tải PDF chứng chỉ riêng cho dòng ${entryId} trong lô ${batch.code}`,
        metadata: { batchCode: batch.code, entryId, pdfFileName: normalizedFileName, pdfSha256 },
      });

      return saved;
    });

    return mapBatch(updatedBatch, updatedBatch.entries);
  }
}
