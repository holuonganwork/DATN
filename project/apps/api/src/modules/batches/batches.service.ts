import { HttpStatus, Inject, Injectable, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { BatchStatus, CourseStatus, OrganizationStatus, Prisma, Role } from "@prisma/client";
import { normalizeAddress, normalizeText } from "@certchain/credential-core";
import { AuthenticatedUser } from "../../common/auth/auth-user.interface";
import { assertOrgScope, resolveActorOrganizationId } from "../../common/auth/org-scope";
import { AppError } from "../../common/errors/app-error";
import { ERROR_CODES } from "../../common/errors/error-codes";
import { ID_GENERATOR_PORT, IdGenerator, UlidGenerator } from "../../common/id-generator";
import { PaginationQueryDto } from "../../common/pagination.dto";
import { PaginatedPayload } from "../../common/response-envelope.interceptor";
import { AppEnv } from "../../config/env.schema";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { BatchEntriesService } from "./batch-entries.service";
import { BatchLifecycleService } from "./batch-lifecycle.service";
import { BatchPublishService } from "./batch-publish.service";
import { BatchEntryResponse, BatchResponse, mapBatch } from "./batch.mapper";
import { CreateBatchDto } from "./dto/create-batch.dto";
import { UpdateBatchEntryDto } from "./dto/update-batch-entry.dto";
import { UpsertBatchEntryDto } from "./dto/upsert-batch-entry.dto";

export type { BatchEntryResponse, BatchResponse };

@Injectable()
export class BatchesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppEnv, true>,
    private readonly auditService: AuditService,
    private readonly entriesService: BatchEntriesService,
    private readonly lifecycleService: BatchLifecycleService,
    private readonly publishService: BatchPublishService,
    @Optional()
    @Inject(ID_GENERATOR_PORT)
    private readonly idGenerator: IdGenerator = new UlidGenerator(),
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
    const batchId = this.idGenerator.next("bat");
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

  importEntries(
    actor: AuthenticatedUser,
    batchId: string,
    body: unknown,
    contentType: string | undefined,
    correlationId: string,
  ) {
    return this.entriesService.importEntries(actor, batchId, body, contentType, correlationId);
  }

  addEntry(
    actor: AuthenticatedUser,
    batchId: string,
    dto: UpsertBatchEntryDto,
    correlationId: string,
  ): Promise<BatchResponse> {
    return this.entriesService.addEntry(actor, batchId, dto, correlationId);
  }

  updateEntry(
    actor: AuthenticatedUser,
    batchId: string,
    entryId: string,
    dto: UpdateBatchEntryDto,
    correlationId: string,
  ): Promise<BatchResponse> {
    return this.entriesService.updateEntry(actor, batchId, entryId, dto, correlationId);
  }

  removeEntry(
    actor: AuthenticatedUser,
    batchId: string,
    entryId: string,
    correlationId: string,
  ): Promise<BatchResponse> {
    return this.entriesService.removeEntry(actor, batchId, entryId, correlationId);
  }

  uploadEntryPdf(
    actor: AuthenticatedUser,
    batchId: string,
    entryId: string,
    body: { fileName?: string; pdfBase64?: string },
    correlationId: string,
  ): Promise<BatchResponse> {
    return this.entriesService.uploadEntryPdf(actor, batchId, entryId, body, correlationId);
  }

  validate(
    actor: AuthenticatedUser,
    batchId: string,
    correlationId: string,
  ): Promise<BatchResponse> {
    return this.lifecycleService.validate(actor, batchId, correlationId);
  }

  approve(
    actor: AuthenticatedUser,
    batchId: string,
    correlationId: string,
  ): Promise<BatchResponse> {
    return this.lifecycleService.approve(actor, batchId, correlationId);
  }

  freeze(actor: AuthenticatedUser, batchId: string, correlationId: string): Promise<BatchResponse> {
    return this.lifecycleService.freeze(actor, batchId, correlationId);
  }

  publish(
    actor: AuthenticatedUser,
    batchId: string,
    idempotencyKey: string | undefined,
    correlationId: string,
  ): Promise<BatchResponse> {
    return this.publishService.publish(actor, batchId, idempotencyKey, correlationId);
  }

  publishIntent(
    actor: AuthenticatedUser,
    batchId: string,
    idempotencyKey: string | undefined,
    correlationId: string,
  ) {
    return this.publishService.publishIntent(actor, batchId, idempotencyKey, correlationId);
  }
}
