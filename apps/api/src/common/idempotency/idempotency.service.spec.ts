import { HttpStatus } from "@nestjs/common";
import { AppError } from "../errors/app-error";
import { ERROR_CODES } from "../errors/error-codes";
import { IdGenerator } from "../id-generator";
import { PrismaService } from "../../prisma/prisma.service";
import { IdempotencyService } from "./idempotency.service";

describe("IdempotencyService (unit)", () => {
  it("runs authorize check before reading cached idempotency record", async () => {
    const findUnique = jest.fn().mockResolvedValue({
      id: "idem_existing",
      scope: "org:org_a:batch:publish:bat_1",
      key: "shared-key",
      requestHash: "ignored",
      statusCode: 200,
      responseJson: { secret: true },
    });
    const prisma = {
      idempotencyRecord: { findUnique },
    } as unknown as PrismaService;

    const service = new IdempotencyService(prisma);

    await expect(
      service.executeInTransaction({
        organizationId: "org_a",
        scope: "batch:publish:bat_1",
        idempotencyKey: "shared-key",
        requestBody: { batchId: "bat_1" },
        authorize: () => {
          throw new AppError(HttpStatus.FORBIDDEN, ERROR_CODES.FORBIDDEN, "Không có quyền");
        },
        run: async () => ({ ok: true }),
      }),
    ).rejects.toMatchObject({
      code: ERROR_CODES.FORBIDDEN,
    });

    expect(findUnique).not.toHaveBeenCalled();
  });

  it("partitions idempotency scope by organizationId and acquires advisory lock", async () => {
    const findUnique = jest.fn().mockResolvedValue(null);
    const create = jest.fn().mockResolvedValue(undefined);
    const executeRaw = jest.fn().mockResolvedValue(1);
    const tx = {
      $executeRaw: executeRaw,
      idempotencyRecord: { findUnique, create },
    };
    const prisma = {
      idempotencyRecord: { findUnique },
      $transaction: jest.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
    } as unknown as PrismaService;

    const service = new IdempotencyService(prisma);

    await service.executeInTransaction({
      organizationId: "org_alpha",
      scope: "batch:publish:bat_1",
      idempotencyKey: "idem-001",
      requestBody: { batchId: "bat_1" },
      run: async () => ({ ok: true }),
    });

    expect(executeRaw).toHaveBeenCalledTimes(1);
    expect(findUnique).toHaveBeenCalledWith({
      where: {
        scope_key: {
          scope: "org:org_alpha:batch:publish:bat_1",
          key: "idem-001",
        },
      },
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          scope: "org:org_alpha:batch:publish:bat_1",
          key: "idem-001",
        }),
      }),
    );
  });

  it("uses injected IdGenerator port (DIP) when creating idempotency records", async () => {
    const findUnique = jest.fn().mockResolvedValue(null);
    const create = jest.fn().mockResolvedValue(undefined);
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      idempotencyRecord: { findUnique, create },
    };
    const prisma = {
      idempotencyRecord: { findUnique },
      $transaction: jest.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
    } as unknown as PrismaService;
    const mockIdGen: IdGenerator = { next: jest.fn().mockReturnValue("idem_deterministic_001") };

    const service = new IdempotencyService(prisma, mockIdGen);
    await service.executeInTransaction({
      organizationId: "org_alpha",
      scope: "batch:publish:bat_1",
      idempotencyKey: "idem-002",
      requestBody: { batchId: "bat_1" },
      run: async () => ({ ok: true }),
    });

    expect(mockIdGen.next).toHaveBeenCalledWith("idem");
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ id: "idem_deterministic_001" }),
      }),
    );
  });
});
