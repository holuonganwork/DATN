import { HttpStatus, Inject, Injectable, Optional } from "@nestjs/common";
import { Learner, OrganizationStatus, Prisma, Role } from "@prisma/client";
import { AuthenticatedUser } from "../../common/auth/auth-user.interface";
import { assertOrgScope, resolveActorOrganizationId } from "../../common/auth/org-scope";
import { AppError } from "../../common/errors/app-error";
import { ERROR_CODES } from "../../common/errors/error-codes";
import { ID_GENERATOR_PORT, IdGenerator, UlidGenerator } from "../../common/id-generator";
import { parseTabularImportInput, pickField } from "../../common/import/tabular-import.parser";
import { PaginationQueryDto } from "../../common/pagination.dto";
import { PaginatedPayload } from "../../common/response-envelope.interceptor";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { normalizeText } from "@certchain/credential-core";
import { CreateLearnerDto } from "./dto/create-learner.dto";
import { UpdateLearnerDto } from "./dto/update-learner.dto";

export interface LearnerResponse {
  id: string;
  organizationId: string;
  subjectRef: string;
  displayName: string;
  cohort: string | null;
  contactRef: string | null;
  createdAt: string;
  updatedAt: string;
}

const mapLearner = (learner: Learner): LearnerResponse => ({
  id: learner.id,
  organizationId: learner.organizationId,
  subjectRef: learner.subjectRef,
  displayName: learner.displayName,
  cohort: learner.cohort,
  contactRef: learner.contactRef,
  createdAt: learner.createdAt.toISOString(),
  updatedAt: learner.updatedAt.toISOString(),
});

@Injectable()
export class LearnersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    @Optional()
    @Inject(ID_GENERATOR_PORT)
    private readonly idGenerator: IdGenerator = new UlidGenerator(),
  ) {}

  async create(
    actor: AuthenticatedUser,
    dto: CreateLearnerDto,
    correlationId: string,
  ): Promise<LearnerResponse> {
    const organizationId = resolveActorOrganizationId(actor, dto.organizationId);
    const org = await this.prisma.organization.findUnique({ where: { id: organizationId } });
    if (!org) {
      throw new AppError(HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND, "Không tìm thấy tổ chức");
    }
    if (org.status !== OrganizationStatus.ACTIVE) {
      throw new AppError(
        HttpStatus.FORBIDDEN,
        ERROR_CODES.ORGANIZATION_NOT_ACTIVE,
        "Chỉ tổ chức đang ACTIVE mới được tạo hồ sơ học viên",
      );
    }

    const subjectRef = normalizeText(dto.subjectRef).toUpperCase();
    const existing = await this.prisma.learner.findUnique({
      where: { organizationId_subjectRef: { organizationId, subjectRef } },
    });
    if (existing) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ERROR_CODES.CONFLICT,
        `Mã học viên ${subjectRef} đã tồn tại trong tổ chức`,
      );
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const learner = await tx.learner.create({
        data: {
          id: this.idGenerator.next("lrn"),
          organizationId,
          subjectRef,
          displayName: normalizeText(dto.displayName),
          cohort: dto.cohort ? normalizeText(dto.cohort) : null,
          contactRef: dto.contactRef ? normalizeText(dto.contactRef) : null,
        },
      });
      await this.auditService.record(tx, {
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorName: actor.displayName,
        organizationId,
        action: "LEARNER_CREATED",
        aggregateType: "LEARNER",
        aggregateId: learner.id,
        correlationId,
        detail: `Tạo hồ sơ học viên ${learner.subjectRef}`,
        metadata: { subjectRef: learner.subjectRef },
      });
      return learner;
    });

    return mapLearner(created);
  }

  async findAll(
    user: AuthenticatedUser,
    query: PaginationQueryDto & { organizationId?: string; search?: string },
  ): Promise<PaginatedPayload<LearnerResponse>> {
    const scopedOrgId =
      user.role === Role.SYSTEM_ADMIN ? query.organizationId : (user.organizationId ?? "__none__");
    const search = query.search?.trim();

    const where: Prisma.LearnerWhereInput = {
      ...(scopedOrgId ? { organizationId: scopedOrgId } : {}),
      ...(search
        ? {
            OR: [
              { subjectRef: { contains: search, mode: "insensitive" } },
              { displayName: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
    };
    const skip = (query.page - 1) * query.pageSize;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.learner.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: query.pageSize,
      }),
      this.prisma.learner.count({ where }),
    ]);

    return {
      items: rows.map(mapLearner),
      pagination: { page: query.page, pageSize: query.pageSize, total },
    };
  }

  async findOne(user: AuthenticatedUser, id: string): Promise<LearnerResponse> {
    const learner = await this.prisma.learner.findUnique({ where: { id } });
    if (!learner) {
      throw new AppError(HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND, "Không tìm thấy học viên");
    }
    assertOrgScope(user, learner.organizationId);
    return mapLearner(learner);
  }

  async update(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateLearnerDto,
    correlationId: string,
  ): Promise<LearnerResponse> {
    const existing = await this.prisma.learner.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError(HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND, "Không tìm thấy học viên");
    }
    assertOrgScope(actor, existing.organizationId);

    const updated = await this.prisma.$transaction(async (tx) => {
      const learner = await tx.learner.update({
        where: { id },
        data: {
          ...(dto.displayName !== undefined ? { displayName: normalizeText(dto.displayName) } : {}),
          ...(dto.cohort !== undefined
            ? { cohort: dto.cohort === null ? null : normalizeText(dto.cohort) }
            : {}),
          ...(dto.contactRef !== undefined
            ? { contactRef: dto.contactRef === null ? null : normalizeText(dto.contactRef) }
            : {}),
        },
      });
      await this.auditService.record(tx, {
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorName: actor.displayName,
        organizationId: learner.organizationId,
        action: "LEARNER_UPDATED",
        aggregateType: "LEARNER",
        aggregateId: learner.id,
        correlationId,
        detail: `Cập nhật hồ sơ học viên ${learner.subjectRef}`,
        metadata: { subjectRef: learner.subjectRef },
      });
      return learner;
    });

    return mapLearner(updated);
  }

  async importBulk(
    actor: AuthenticatedUser,
    body: unknown,
    contentType: string | undefined,
    queryOrgId: string | undefined,
    correlationId: string,
  ) {
    const bodyOrgId =
      body &&
      typeof body === "object" &&
      !Array.isArray(body) &&
      typeof (body as Record<string, unknown>).organizationId === "string"
        ? ((body as Record<string, unknown>).organizationId as string)
        : undefined;
    const organizationId = resolveActorOrganizationId(actor, queryOrgId ?? bodyOrgId);

    const org = await this.prisma.organization.findUnique({ where: { id: organizationId } });
    if (!org) {
      throw new AppError(HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND, "Không tìm thấy tổ chức");
    }
    if (org.status !== OrganizationStatus.ACTIVE) {
      throw new AppError(
        HttpStatus.FORBIDDEN,
        ERROR_CODES.ORGANIZATION_NOT_ACTIVE,
        "Chỉ tổ chức đang ACTIVE mới được nhập hồ sơ học viên",
      );
    }

    const { sourceFormat, rows } = parseTabularImportInput(body, contentType);
    const rowErrors: Array<{ row: number; subjectRef?: string; errors: string[] }> = [];
    const seenSubjectRefs = new Set<string>();
    const prepared: Array<{
      rowNumber: number;
      subjectRef: string;
      displayName: string;
      cohort: string | null;
      contactRef: string | null;
    }> = [];

    for (const row of rows) {
      const errors: string[] = [];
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

      const subjectRef = rawSubject ? normalizeText(rawSubject).toUpperCase() : "";
      const displayName = rawName ? normalizeText(rawName) : "";
      const cohort = rawCohort ? normalizeText(rawCohort) : null;
      const contactRef = rawContact ? normalizeText(rawContact) : null;

      if (subjectRef.length < 2 || subjectRef.length > 64) {
        errors.push("subjectRef phải có từ 2 đến 64 ký tự");
      }
      if (displayName.length < 2 || displayName.length > 120) {
        errors.push("displayName phải có từ 2 đến 120 ký tự");
      }
      if (cohort && cohort.length > 80) {
        errors.push("cohort không được vượt quá 80 ký tự");
      }
      if (contactRef && contactRef.length > 120) {
        errors.push("contactRef không được vượt quá 120 ký tự");
      }
      if (subjectRef && seenSubjectRefs.has(subjectRef)) {
        errors.push(`Trùng mã học viên ${subjectRef} trong dữ liệu nhập`);
      }
      if (subjectRef) {
        seenSubjectRefs.add(subjectRef);
      }

      if (errors.length > 0) {
        rowErrors.push({ row: row.rowNumber, subjectRef: subjectRef || undefined, errors });
      } else {
        prepared.push({
          rowNumber: row.rowNumber,
          subjectRef,
          displayName,
          cohort,
          contactRef,
        });
      }
    }

    if (prepared.length > 0) {
      const existing = await this.prisma.learner.findMany({
        where: {
          organizationId,
          subjectRef: { in: prepared.map((item) => item.subjectRef) },
        },
        select: { subjectRef: true },
      });
      const existingRefs = new Set(existing.map((item) => item.subjectRef));
      for (const item of prepared) {
        if (existingRefs.has(item.subjectRef)) {
          rowErrors.push({
            row: item.rowNumber,
            subjectRef: item.subjectRef,
            errors: [`Mã học viên ${item.subjectRef} đã tồn tại trong tổ chức`],
          });
        }
      }
    }

    if (rowErrors.length > 0) {
      rowErrors.sort((a, b) => a.row - b.row);
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ERROR_CODES.VALIDATION_ERROR,
        `Dữ liệu nhập học viên có ${rowErrors.length} dòng lỗi`,
        { rowErrors, errorCount: rowErrors.length, totalRows: rows.length },
      );
    }

    const createdRows = prepared.map((item) => ({
      id: this.idGenerator.next("lrn"),
      organizationId,
      subjectRef: item.subjectRef,
      displayName: item.displayName,
      cohort: item.cohort,
      contactRef: item.contactRef,
    }));

    await this.prisma.$transaction(
      async (tx) => {
        for (let offset = 0; offset < createdRows.length; offset += 500) {
          await tx.learner.createMany({ data: createdRows.slice(offset, offset + 500) });
        }
        await this.auditService.record(tx, {
          actorUserId: actor.userId,
          actorRole: actor.role,
          actorName: actor.displayName,
          organizationId,
          action: "LEARNERS_IMPORTED",
          aggregateType: "LEARNER",
          aggregateId: organizationId,
          correlationId,
          detail: `Nhập hàng loạt ${createdRows.length} học viên (${sourceFormat})`,
          metadata: { importedCount: createdRows.length, sourceFormat },
        });
      },
      { maxWait: 10000, timeout: 30000 },
    );

    return {
      importedCount: createdRows.length,
      sourceFormat,
      learnerIds: createdRows.map((item) => item.id),
    };
  }
}
