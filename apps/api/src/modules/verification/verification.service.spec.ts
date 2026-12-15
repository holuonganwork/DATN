import { Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Clock } from "../../common/clock";
import { AppEnv } from "../../config/env.schema";
import { PrismaService } from "../../prisma/prisma.service";
import {
  buildMerkleTree,
  computePayloadDigest,
  CredentialAnchor,
  CredentialPackage,
} from "@certchain/credential-core";
import { MockBlockchainGateway } from "@certchain/blockchain";
import { VerificationService } from "./verification.service";

describe("VerificationService (unit)", () => {
  const fixedNow = new Date("2026-11-14T10:00:00Z");
  const clock: Clock = { now: () => fixedNow };

  const chainId = 31337;
  const registryAddress = "0x0000000000000000000000000000000000000000";

  const mockConfig = {
    get: jest.fn((key: keyof AppEnv) => {
      if (key === "ANCHOR_CHAIN_ID") return chainId;
      if (key === "ANCHOR_REGISTRY_ADDRESS") return registryAddress;
      return undefined;
    }),
  } as unknown as ConfigService<AppEnv, true>;

  const anchor: CredentialAnchor = {
    chainId,
    registryAddress,
    batchId: "bat_unit_001",
    issuerId: "org_unit_001",
  };

  const payload = {
    credentialId: "crd_unit_001",
    issuerId: "org_unit_001",
    holder: "Nguyễn Văn An",
    courseId: "crs_unit_001",
    courseName: "Blockchain Fundamentals",
    result: "Đạt (9.0/10)",
    issuedAt: "2026-11-01T00:00:00Z",
    expiresAt: null,
    nonce: "nonce-unit-1",
    pdfSha256: null,
  };

  const makeValidPackage = (): CredentialPackage => {
    const payloadDigest = computePayloadDigest(payload);
    const tree = buildMerkleTree([{ key: payload.credentialId, anchor, payloadDigest }]);
    return {
      payload,
      anchor,
      proof: {
        leaf: tree.leaves[payload.credentialId],
        path: tree.proofs[payload.credentialId],
        root: tree.root,
      },
    };
  };

  beforeEach(() => {
    jest.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("returns INDETERMINATE with UNAVAILABLE checks when DB lookup throws, and SKIPPED for off-chain/pdf checks", async () => {
    const failingPrisma = {
      batch: {
        findUnique: jest.fn().mockRejectedValue(new Error("ECONNREFUSED")),
      },
    } as unknown as PrismaService;

    const service = new VerificationService(failingPrisma, mockConfig, clock);
    const report = await service.verifyPackage(makeValidPackage());

    expect(report.result).toBe("INDETERMINATE");
    expect(report.verifiedAt).toBe(fixedNow.toISOString());

    const byKey = Object.fromEntries(report.checks.map((check) => [check.key, check.status]));
    expect(byKey.schema).toBe("PASS");
    expect(byKey.trusted_anchor).toBe("PASS");
    expect(byKey.payload_digest).toBe("PASS");
    expect(byKey.merkle_proof).toBe("PASS");
    expect(byKey.issuer_record).toBe("UNAVAILABLE");
    expect(byKey.revocation).toBe("UNAVAILABLE");
    expect(byKey.expiry).toBe("PASS");
    expect(byKey.on_chain_anchor).toBe("SKIPPED");
    expect(byKey.pdf_sha256).toBe("SKIPPED");
  });

  it("hides internal revocationReason in verifyByCode and verifyPackage public responses", async () => {
    const pkg = makeValidPackage();
    const internalNote = "Ghi chú nội bộ: sai điểm nhập từ phòng đào tạo";

    const mockPrisma = {
      credential: {
        findUnique: jest.fn().mockResolvedValue({
          id: pkg.payload.credentialId,
          code: "CERT-ABCD-1234",
          organizationId: pkg.anchor.issuerId,
          batchId: pkg.anchor.batchId,
          status: "REVOKED",
          payloadDigest: computePayloadDigest(pkg.payload),
          leaf: pkg.proof.leaf,
          issuedAt: new Date(pkg.payload.issuedAt),
          expiresAt: null,
          revokedAt: new Date("2026-11-14T09:00:00Z"),
          revocationReason: internalNote,
          reissuedFromId: null,
          reissuedTo: null,
          organization: {
            id: pkg.anchor.issuerId,
            code: "ORG_UNIT",
            displayName: "Đơn vị mẫu",
          },
          batch: {
            id: pkg.anchor.batchId,
            code: "BATCH-001",
            organizationId: pkg.anchor.issuerId,
            status: "CONFIRMED",
            anchorChainId: chainId,
            anchorRegistryAddress: registryAddress,
            merkleRoot: pkg.proof.root,
            course: { code: "CRS-1" },
          },
          batchEntry: {
            holderNameSnapshot: pkg.payload.holder,
            courseNameSnapshot: pkg.payload.courseName,
            result: pkg.payload.result,
            payloadJson: pkg.payload,
            proofJson: pkg.proof.path,
          },
        }),
      },
      batch: {
        findUnique: jest.fn().mockResolvedValue({
          id: pkg.anchor.batchId,
          code: "BATCH-001",
          organizationId: pkg.anchor.issuerId,
          status: "CONFIRMED",
          merkleRoot: pkg.proof.root,
        }),
      },
    } as unknown as PrismaService;

    const service = new VerificationService(mockPrisma, mockConfig, clock);
    const byCode = await service.verifyByCode("CERT-ABCD-1234");

    expect(byCode.credential.status).toBe("REVOKED");
    expect(byCode.credential.revokedReason).toBeNull();
    expect(byCode.verification.result).toBe("REVOKED");

    const revocationCheck = byCode.verification.checks.find((c) => c.key === "revocation");
    expect(revocationCheck?.status).toBe("FAIL");
    expect(revocationCheck?.detail).not.toContain(internalNote);
    expect(JSON.stringify(byCode)).not.toContain(internalNote);
  });

  it("verifies on-chain batch root, on-chain revocation, and returns INDETERMINATE on RPC errors when ISSUANCE_MODE=mock", async () => {
    const pkg = makeValidPackage();
    const mockGateway = new MockBlockchainGateway();
    mockGateway.seedBatch(pkg.anchor.batchId, {
      issuerId: pkg.anchor.issuerId,
      merkleRoot: pkg.proof.root,
      publishedBy: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
      publishedAt: 1700000000,
    });

    const mockModeConfig = {
      get: jest.fn((key: keyof AppEnv) => {
        if (key === "ANCHOR_CHAIN_ID") return chainId;
        if (key === "ANCHOR_REGISTRY_ADDRESS") return registryAddress;
        if (key === "ISSUANCE_MODE") return "mock";
        return undefined;
      }),
    } as unknown as ConfigService<AppEnv, true>;

    const mockPrisma = {
      batch: {
        findUnique: jest.fn().mockResolvedValue({
          id: pkg.anchor.batchId,
          code: "BATCH-001",
          organizationId: pkg.anchor.issuerId,
          status: "CONFIRMED",
          merkleRoot: pkg.proof.root,
        }),
      },
      credential: {
        findUnique: jest.fn().mockResolvedValue({
          id: pkg.payload.credentialId,
          code: "CERT-UNIT-9999",
          batchId: pkg.anchor.batchId,
          status: "ISSUED",
          leaf: pkg.proof.leaf,
          payloadDigest: computePayloadDigest(pkg.payload),
        }),
      },
    } as unknown as PrismaService;

    const service = new VerificationService(mockPrisma, mockModeConfig, clock, mockGateway);

    const validReport = await service.verifyPackage(pkg);
    expect(validReport.result).toBe("VALID");
    expect(validReport.checks.find((c) => c.key === "on_chain_anchor")?.status).toBe("PASS");

    mockGateway.seedRevocation(pkg.anchor.batchId, pkg.proof.leaf, 1700000500);
    const revokedReport = await service.verifyPackage(pkg);
    expect(revokedReport.result).toBe("REVOKED");
    expect(revokedReport.checks.find((c) => c.key === "revocation")?.status).toBe("FAIL");

    mockGateway.setScenario("rpc-unavailable");
    const indeterminateReport = await service.verifyPackage(pkg);
    expect(indeterminateReport.result).toBe("INDETERMINATE");
    expect(indeterminateReport.checks.find((c) => c.key === "on_chain_anchor")?.status).toBe(
      "UNAVAILABLE",
    );
  });

  it("verifies pdfSha256 when provided (PASS on match, INVALID on mismatch, SKIPPED when omitted)", async () => {
    const pdfHash = `0x${"a".repeat(64)}`;
    const payloadWithPdf = {
      ...payload,
      pdfSha256: pdfHash,
    };
    const payloadDigest = computePayloadDigest(payloadWithPdf);
    const tree = buildMerkleTree([{ key: payloadWithPdf.credentialId, anchor, payloadDigest }]);
    const pkgWithPdf: CredentialPackage = {
      payload: payloadWithPdf,
      anchor,
      proof: {
        leaf: tree.leaves[payloadWithPdf.credentialId],
        path: tree.proofs[payloadWithPdf.credentialId],
        root: tree.root,
      },
    };

    const mockPrisma = {
      batch: {
        findUnique: jest.fn().mockResolvedValue({
          id: anchor.batchId,
          code: "BATCH-001",
          organizationId: anchor.issuerId,
          status: "CONFIRMED",
          merkleRoot: pkgWithPdf.proof.root,
        }),
      },
      credential: {
        findUnique: jest.fn().mockResolvedValue({
          id: payloadWithPdf.credentialId,
          code: "CERT-PDF-0001",
          batchId: anchor.batchId,
          status: "ISSUED",
          leaf: pkgWithPdf.proof.leaf,
          payloadDigest,
        }),
      },
    } as unknown as PrismaService;

    const service = new VerificationService(mockPrisma, mockConfig, clock);

    const skippedReport = await service.verifyPackage(pkgWithPdf);
    expect(skippedReport.result).toBe("VALID");
    expect(skippedReport.checks.find((c) => c.key === "pdf_sha256")?.status).toBe("SKIPPED");

    const passReport = await service.verifyPackage(pkgWithPdf, pdfHash.toUpperCase());
    expect(passReport.result).toBe("VALID");
    expect(passReport.checks.find((c) => c.key === "pdf_sha256")?.status).toBe("PASS");

    const failReport = await service.verifyPackage(pkgWithPdf, `0x${"b".repeat(64)}`);
    expect(failReport.result).toBe("INVALID");
    expect(failReport.checks.find((c) => c.key === "pdf_sha256")?.status).toBe("FAIL");
  });
});
