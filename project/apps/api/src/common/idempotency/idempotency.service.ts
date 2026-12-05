import { createHash } from "node:crypto";
import { HttpStatus, Inject, Injectable, Optional } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import canonicalize from "canonicalize";
import { PrismaService } from "../../prisma/prisma.service";
import { AppError } from "../errors/app-error";
import { ERROR_CODES } from "../errors/error-codes";
import { ID_GENERATOR_PORT, IdGenerator, UlidGenerator } from "../id-generator";

@Injectable()
export class IdempotencyService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    @Inject(ID_GENERATOR_PORT)
    private readonly idGenerator: IdGenerator = new UlidGenerator(),
  ) {}

  async executeInTransaction<T>(params: {
    organizationId: string;
    scope: string;
    idempotencyKey: string | undefined;
    requestBody: unknown;
    statusCode?: number;
    authorize?: () => Promise<void> | void;
    run: (tx: Prisma.TransactionClient) => Promise<T>;
  }): Promise<T> {
    if (!params.organizationId?.trim()) {
      throw new AppError(
        HttpStatus.FORBIDDEN,
        ERROR_CODES.FORBIDDEN,
        "Thiếu phạm vi tổ chức cho thao tác idempotency",
      );
    }

    if (params.authorize) {
      await params.authorize();
    }

    const key = params.idempotencyKey?.trim();
    if (!key || key.length > 128) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ERROR_CODES.VALIDATION_ERROR,
        "Header Idempotency-Key là bắt buộc (từ 1 đến 128 ký tự)",
      );
    }

    const scopedScope = `org:${params.organizationId}:${params.scope}`;
    const serialized = canonicalize(params.requestBody ?? {}) ?? "{}";
    const requestHash = createHash("sha256").update(serialized).digest("hex");

    const existing = await this.prisma.idempotencyRecord.findUnique({
      where: { scope_key: { scope: scopedScope, key } },
    });
    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw new AppError(
          HttpStatus.CONFLICT,
          ERROR_CODES.IDEMPOTENCY_CONFLICT,
          "Idempotency-Key đã được dùng cho một nội dung yêu cầu khác",
        );
      }
      return existing.responseJson as unknown as T;
    }

    const lockKey = createHash("sha256").update(`${scopedScope}:${key}`).digest().readBigInt64BE(0);

    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${lockKey})`;

        const inside = await tx.idempotencyRecord.findUnique({
          where: { scope_key: { scope: scopedScope, key } },
        });
        if (inside) {
          if (inside.requestHash !== requestHash) {
            throw new AppError(
              HttpStatus.CONFLICT,
              ERROR_CODES.IDEMPOTENCY_CONFLICT,
              "Idempotency-Key đã được dùng cho một nội dung yêu cầu khác",
            );
          }
          return inside.responseJson as unknown as T;
        }

        const result = await params.run(tx);

        await tx.idempotencyRecord.create({
          data: {
            id: this.idGenerator.next("idem"),
            scope: scopedScope,
            key,
            requestHash,
            statusCode: params.statusCode ?? HttpStatus.OK,
            responseJson: result as unknown as Prisma.InputJsonValue,
          },
        });

        return result;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const raced = await this.prisma.idempotencyRecord.findUnique({
          where: { scope_key: { scope: scopedScope, key } },
        });
        if (raced) {
          if (raced.requestHash !== requestHash) {
            throw new AppError(
              HttpStatus.CONFLICT,
              ERROR_CODES.IDEMPOTENCY_CONFLICT,
              "Idempotency-Key đã được dùng cho một nội dung yêu cầu khác",
            );
          }
          return raced.responseJson as unknown as T;
        }
      }
      throw error;
    }
  }
}
