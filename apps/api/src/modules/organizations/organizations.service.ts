import { HttpStatus, Inject, Injectable, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  IssuerWallet,
  IssuerWalletStatus,
  Organization,
  OrganizationStatus,
  Prisma,
  Role,
} from "@prisma/client";
import {
  encodeAuthorizeIssuerWalletCalldata,
  encodeRegisterIssuerCalldata,
  encodeRevokeIssuerWalletCalldata,
} from "@certchain/blockchain";
import { normalizeAddress, normalizeText } from "@certchain/credential-core";
import { AuthenticatedUser } from "../../common/auth/auth-user.interface";
import { assertOrgScope } from "../../common/auth/org-scope";
import { CLOCK_PORT, Clock } from "../../common/clock";
import { AppError } from "../../common/errors/app-error";
import { ERROR_CODES } from "../../common/errors/error-codes";
import { ID_GENERATOR_PORT, IdGenerator, UlidGenerator } from "../../common/id-generator";
import { PaginationQueryDto } from "../../common/pagination.dto";
import { PaginatedPayload } from "../../common/response-envelope.interceptor";
import { AppEnv } from "../../config/env.schema";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../audit/audit.service";
import { AuthorizeWalletDto } from "./dto/authorize-wallet.dto";
import { CreateIssuerDto } from "./dto/create-issuer.dto";
import { UpdateIssuerStatusDto } from "./dto/update-issuer-status.dto";
import { UpdateIssuerDto } from "./dto/update-issuer.dto";

export interface IssuerWalletResponse {
  id: string;
  organizationId: string;
  chainId: number;
  address: string;
  status: IssuerWalletStatus;
  authorizedById: string | null;
  authorizedAt: string;
  revokedAt: string | null;
  revocationReason: string | null;
}

const mapWallet = (wallet: IssuerWallet): IssuerWalletResponse => ({
  id: wallet.id,
  organizationId: wallet.organizationId,
  chainId: wallet.chainId,
  address: wallet.address,
  status: wallet.status,
  authorizedById: wallet.authorizedById,
  authorizedAt: wallet.authorizedAt.toISOString(),
  revokedAt: wallet.revokedAt?.toISOString() ?? null,
  revocationReason: wallet.revocationReason,
});

export interface OrganizationResponse {
  id: string;
  code: string;
  legalName: string;
  displayName: string;
  verificationRef: string | null;
  status: OrganizationStatus;
  createdAt: string;
  updatedAt: string;
}

const ALLOWED_STATUS_TRANSITIONS: Record<OrganizationStatus, OrganizationStatus[]> = {
  [OrganizationStatus.PENDING]: [
    OrganizationStatus.ACTIVE,
    OrganizationStatus.SUSPENDED,
    OrganizationStatus.REVOKED,
  ],
  [OrganizationStatus.ACTIVE]: [OrganizationStatus.SUSPENDED, OrganizationStatus.REVOKED],
  [OrganizationStatus.SUSPENDED]: [OrganizationStatus.ACTIVE, OrganizationStatus.REVOKED],
  [OrganizationStatus.REVOKED]: [],
};

const mapOrganization = (org: Organization): OrganizationResponse => ({
  id: org.id,
  code: org.code,
  legalName: org.legalName,
  displayName: org.displayName,
  verificationRef: org.verificationRef,
  status: org.status,
  createdAt: org.createdAt.toISOString(),
  updatedAt: org.updatedAt.toISOString(),
});

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppEnv, true>,
    private readonly auditService: AuditService,
    @Inject(CLOCK_PORT) private readonly clock: Clock,
    @Optional()
    @Inject(ID_GENERATOR_PORT)
    private readonly idGenerator: IdGenerator = new UlidGenerator(),
  ) {}

  async create(
    actor: AuthenticatedUser,
    dto: CreateIssuerDto,
    correlationId: string,
  ): Promise<OrganizationResponse> {
    const code = normalizeText(dto.code).toUpperCase();
    const legalName = normalizeText(dto.legalName);
    const displayName = normalizeText(dto.displayName);
    const verificationRef = dto.verificationRef ? normalizeText(dto.verificationRef) : null;

    const existing = await this.prisma.organization.findUnique({ where: { code } });
    if (existing) {
      throw new AppError(
        HttpStatus.CONFLICT,
        ERROR_CODES.CONFLICT,
        `Mã tổ chức ${code} đã tồn tại`,
      );
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const org = await tx.organization.create({
        data: {
          id: this.idGenerator.next("org"),
          code,
          legalName,
          displayName,
          verificationRef,
          status: OrganizationStatus.PENDING,
        },
      });
      await this.auditService.record(tx, {
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorName: actor.displayName,
        organizationId: org.id,
        action: "ORGANIZATION_CREATED",
        aggregateType: "ORGANIZATION",
        aggregateId: org.id,
        correlationId,
        detail: `Đăng ký tổ chức mới ${org.code} (${org.displayName}) ở trạng thái PENDING`,
        metadata: { code: org.code, status: org.status },
      });
      return org;
    });

    return mapOrganization(created);
  }

  async findAll(
    user: AuthenticatedUser,
    query: PaginationQueryDto & { status?: OrganizationStatus },
  ): Promise<PaginatedPayload<OrganizationResponse>> {
    const where: Prisma.OrganizationWhereInput = {
      ...(user.role !== Role.SYSTEM_ADMIN ? { id: user.organizationId ?? "__none__" } : {}),
      ...(query.status ? { status: query.status } : {}),
    };
    const skip = (query.page - 1) * query.pageSize;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.organization.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: query.pageSize,
      }),
      this.prisma.organization.count({ where }),
    ]);

    return {
      items: rows.map(mapOrganization),
      pagination: { page: query.page, pageSize: query.pageSize, total },
    };
  }

  async findPublicDirectory(
    query: PaginationQueryDto,
  ): Promise<PaginatedPayload<OrganizationResponse>> {
    const where: Prisma.OrganizationWhereInput = { status: OrganizationStatus.ACTIVE };
    const skip = (query.page - 1) * query.pageSize;
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.organization.findMany({
        where,
        orderBy: { displayName: "asc" },
        skip,
        take: query.pageSize,
      }),
      this.prisma.organization.count({ where }),
    ]);

    return {
      items: rows.map(mapOrganization),
      pagination: { page: query.page, pageSize: query.pageSize, total },
    };
  }

  async findOne(user: AuthenticatedUser, id: string): Promise<OrganizationResponse> {
    assertOrgScope(user, id);
    const org = await this.prisma.organization.findUnique({ where: { id } });
    if (!org) {
      throw new AppError(HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND, "Không tìm thấy tổ chức");
    }
    return mapOrganization(org);
  }

  async update(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateIssuerDto,
    correlationId: string,
  ): Promise<OrganizationResponse> {
    const existing = await this.prisma.organization.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError(HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND, "Không tìm thấy tổ chức");
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const org = await tx.organization.update({
        where: { id },
        data: {
          ...(dto.legalName !== undefined ? { legalName: normalizeText(dto.legalName) } : {}),
          ...(dto.displayName !== undefined ? { displayName: normalizeText(dto.displayName) } : {}),
          ...(dto.verificationRef !== undefined
            ? {
                verificationRef:
                  dto.verificationRef === null ? null : normalizeText(dto.verificationRef),
              }
            : {}),
        },
      });
      await this.auditService.record(tx, {
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorName: actor.displayName,
        organizationId: org.id,
        action: "ORGANIZATION_UPDATED",
        aggregateType: "ORGANIZATION",
        aggregateId: org.id,
        correlationId,
        detail: `Cập nhật thông tin tổ chức ${org.code}`,
        metadata: { code: org.code },
      });
      return org;
    });

    return mapOrganization(updated);
  }

  async updateStatus(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateIssuerStatusDto,
    correlationId: string,
  ): Promise<OrganizationResponse> {
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "organizations" WHERE "id" = ${id} FOR UPDATE`;
      const existing = await tx.organization.findUnique({ where: { id } });
      if (!existing) {
        throw new AppError(HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND, "Không tìm thấy tổ chức");
      }

      if (existing.status === dto.status) {
        return existing;
      }

      const allowed = ALLOWED_STATUS_TRANSITIONS[existing.status] ?? [];
      if (!allowed.includes(dto.status)) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ERROR_CODES.INVALID_STATE_TRANSITION,
          `Không thể chuyển trạng thái tổ chức từ ${existing.status} sang ${dto.status}`,
        );
      }

      const locked = await tx.organization.updateMany({
        where: {
          id,
          status: existing.status,
          updatedAt: existing.updatedAt,
        },
        data: { status: dto.status },
      });
      if (locked.count === 0) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ERROR_CODES.INVALID_STATE_TRANSITION,
          "Trạng thái tổ chức đã bị thay đổi bởi một thao tác khác",
        );
      }

      const org = await tx.organization.findUniqueOrThrow({ where: { id } });
      await this.auditService.record(tx, {
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorName: actor.displayName,
        organizationId: org.id,
        action: "ORGANIZATION_STATUS_UPDATED",
        aggregateType: "ORGANIZATION",
        aggregateId: org.id,
        correlationId,
        detail: `Chuyển trạng thái tổ chức ${org.code}: ${existing.status} → ${dto.status}`,
        metadata: { previousStatus: existing.status, newStatus: dto.status },
      });
      return org;
    });

    return mapOrganization(updated);
  }

  async listWallets(
    actor: AuthenticatedUser,
    organizationId: string,
  ): Promise<IssuerWalletResponse[]> {
    assertOrgScope(actor, organizationId);
    const org = await this.prisma.organization.findUnique({ where: { id: organizationId } });
    if (!org) {
      throw new AppError(HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND, "Không tìm thấy tổ chức");
    }
    const rows = await this.prisma.issuerWallet.findMany({
      where: { organizationId },
      orderBy: [{ status: "asc" }, { authorizedAt: "desc" }],
    });
    return rows.map(mapWallet);
  }

  async authorizeWallet(
    actor: AuthenticatedUser,
    organizationId: string,
    dto: AuthorizeWalletDto,
    correlationId: string,
  ) {
    const chainId = Number(dto.chainId ?? this.config.get("ANCHOR_CHAIN_ID", { infer: true }));
    const registryAddress = normalizeAddress(
      this.config.get("ANCHOR_REGISTRY_ADDRESS", { infer: true }),
    );
    const walletAddress = normalizeAddress(dto.address);
    const now = this.clock.now();

    const wallet = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM "organizations" WHERE "id" = ${organizationId} FOR UPDATE`;
      const org = await tx.organization.findUnique({ where: { id: organizationId } });
      if (!org) {
        throw new AppError(HttpStatus.NOT_FOUND, ERROR_CODES.NOT_FOUND, "Không tìm thấy tổ chức");
      }
      if (org.status === OrganizationStatus.REVOKED) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ERROR_CODES.INVALID_STATE_TRANSITION,
          "Không thể ủy quyền ví cho tổ chức đã bị thu hồi vĩnh viễn",
        );
      }

      const existingAddress = await tx.issuerWallet.findUnique({
        where: { chainId_address: { chainId, address: walletAddress } },
      });
      if (existingAddress && existingAddress.organizationId !== organizationId) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ERROR_CODES.CONFLICT,
          `Ví ${walletAddress} đã được gán cho tổ chức khác trên chain ${chainId}`,
        );
      }

      if (
        existingAddress &&
        existingAddress.organizationId === organizationId &&
        existingAddress.status === IssuerWalletStatus.AUTHORIZED
      ) {
        return existingAddress;
      }

      await tx.issuerWallet.updateMany({
        where: {
          organizationId,
          chainId,
          status: IssuerWalletStatus.AUTHORIZED,
        },
        data: {
          status: IssuerWalletStatus.REVOKED,
          revokedAt: now,
          revocationReason: "Thay thế bằng ví mới",
        },
      });

      const saved = existingAddress
        ? await tx.issuerWallet.update({
            where: { id: existingAddress.id },
            data: {
              status: IssuerWalletStatus.AUTHORIZED,
              authorizedById: actor.userId,
              authorizedAt: now,
              revokedAt: null,
              revocationReason: null,
            },
          })
        : await tx.issuerWallet.create({
            data: {
              id: this.idGenerator.next("wal"),
              organizationId,
              chainId,
              address: walletAddress,
              status: IssuerWalletStatus.AUTHORIZED,
              authorizedById: actor.userId,
              authorizedAt: now,
            },
          });

      await this.auditService.record(tx, {
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorName: actor.displayName,
        organizationId,
        action: "ISSUER_WALLET_AUTHORIZED",
        aggregateType: "ORGANIZATION",
        aggregateId: organizationId,
        correlationId,
        detail: `Ủy quyền ví ${walletAddress} cho tổ chức ${org.code} (chainId=${chainId})`,
        metadata: { walletId: saved.id, address: walletAddress, chainId },
      });

      return saved;
    });

    return {
      wallet: mapWallet(wallet),
      onChainIntents: {
        chainId,
        registryAddress,
        issuerId: organizationId,
        walletAddress,
        registerIssuerCalldata: encodeRegisterIssuerCalldata(organizationId),
        authorizeWalletCalldata: encodeAuthorizeIssuerWalletCalldata(organizationId, walletAddress),
      },
    };
  }

  async revokeWallet(
    actor: AuthenticatedUser,
    organizationId: string,
    walletId: string,
    correlationId: string,
  ) {
    const registryAddress = normalizeAddress(
      this.config.get("ANCHOR_REGISTRY_ADDRESS", { infer: true }),
    );
    const now = this.clock.now();

    const wallet = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.issuerWallet.findUnique({ where: { id: walletId } });
      if (!existing || existing.organizationId !== organizationId) {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          ERROR_CODES.NOT_FOUND,
          "Không tìm thấy ví ủy quyền của tổ chức",
        );
      }
      if (existing.status !== IssuerWalletStatus.AUTHORIZED) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ERROR_CODES.INVALID_STATE_TRANSITION,
          "Ví này đã ở trạng thái REVOKED",
        );
      }

      const updated = await tx.issuerWallet.update({
        where: { id: walletId },
        data: {
          status: IssuerWalletStatus.REVOKED,
          revokedAt: now,
          revocationReason: "Thu hồi ủy quyền ví bởi quản trị viên",
        },
      });

      await this.auditService.record(tx, {
        actorUserId: actor.userId,
        actorRole: actor.role,
        actorName: actor.displayName,
        organizationId,
        action: "ISSUER_WALLET_REVOKED",
        aggregateType: "ORGANIZATION",
        aggregateId: organizationId,
        correlationId,
        detail: `Thu hồi ủy quyền ví ${updated.address} (chainId=${updated.chainId})`,
        metadata: { walletId: updated.id, address: updated.address, chainId: updated.chainId },
      });

      return updated;
    });

    return {
      wallet: mapWallet(wallet),
      onChainIntents: {
        chainId: wallet.chainId,
        registryAddress,
        issuerId: organizationId,
        walletAddress: wallet.address,
        revokeWalletCalldata: encodeRevokeIssuerWalletCalldata(organizationId),
      },
    };
  }
}
