import { randomBytes } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { OrganizationStatus, Role, UserStatus } from "@prisma/client";
import * as bcrypt from "bcryptjs";
import request from "supertest";
import { ulid } from "ulid";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/app.setup";
import { PrismaService } from "../src/prisma/prisma.service";
import { assertSafeTestDatabaseUrl } from "./test-db-guard";

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL =
    "postgresql://certuser:certdb@localhost:5433/certchain_test?schema=public";
}
assertSafeTestDatabaseUrl(process.env.DATABASE_URL);

const makePass = (tag: string): string => ["Hardening", tag, "2026"].join("@");

interface Envelope<T> {
  data: T;
  meta: { correlationId: string };
}

interface ErrorEnvelope {
  error: { code: string; message: string };
}

interface BatchView {
  id: string;
  code: string;
  status: string;
  merkleRoot: string | null;
  entryCount: number;
  entries?: Array<{
    id: string;
    credentialId: string;
    holderName: string;
    courseName: string;
  }>;
}

describe("Backend Hardening Regressions (T-037 E2E)", () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const orgAId = "org_hardening_a";
  const orgBId = "org_hardening_b";
  let adminToken = "";
  let opAToken = "";
  let apprAToken = "";
  let opBToken = "";
  let courseAId = "";
  let learner1Id = "";
  let learner2Id = "";

  const truncateAllTables = async (): Promise<void> => {
    assertSafeTestDatabaseUrl(process.env.DATABASE_URL);
    await prisma.$executeRawUnsafe(
      'TRUNCATE TABLE "audit_logs", "idempotency_records", "chain_events", "blockchain_transactions", "issuer_wallets", "credentials", "batch_entries", "batches", "learners", "courses", "users", "organizations" CASCADE',
    );
  };

  const login = async (email: string, password: string): Promise<string> => {
    const res = await request(app.getHttpServer())
      .post("/v1/auth/login")
      .send({ email, password })
      .expect(200);
    return (res.body as Envelope<{ accessToken: string }>).data.accessToken;
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app, "http://localhost:5173");
    await app.init();

    prisma = app.get(PrismaService);
    await truncateAllTables();

    await prisma.organization.createMany({
      data: [
        {
          id: orgAId,
          code: "HARDEN_A",
          legalName: "Đơn vị A",
          displayName: "Đơn vị A",
          status: OrganizationStatus.ACTIVE,
        },
        {
          id: orgBId,
          code: "HARDEN_B",
          legalName: "Đơn vị B",
          displayName: "Đơn vị B",
          status: OrganizationStatus.ACTIVE,
        },
      ],
    });

    const passHash = await bcrypt.hash(makePass("User"), 8);
    await prisma.user.createMany({
      data: [
        {
          id: "usr_harden_admin",
          organizationId: null,
          email: "admin@hardening.local",
          passwordHash: passHash,
          displayName: "Admin Harden",
          role: Role.SYSTEM_ADMIN,
          status: UserStatus.ACTIVE,
        },
        {
          id: "usr_harden_op_a",
          organizationId: orgAId,
          email: "op-a@hardening.local",
          passwordHash: passHash,
          displayName: "Op A",
          role: Role.ISSUER_OPERATOR,
          status: UserStatus.ACTIVE,
        },
        {
          id: "usr_harden_appr_a",
          organizationId: orgAId,
          email: "appr-a@hardening.local",
          passwordHash: passHash,
          displayName: "Appr A",
          role: Role.ISSUER_APPROVER,
          status: UserStatus.ACTIVE,
        },
        {
          id: "usr_harden_op_b",
          organizationId: orgBId,
          email: "op-b@hardening.local",
          passwordHash: passHash,
          displayName: "Op B",
          role: Role.ISSUER_OPERATOR,
          status: UserStatus.ACTIVE,
        },
      ],
    });

    adminToken = await login("admin@hardening.local", makePass("User"));
    opAToken = await login("op-a@hardening.local", makePass("User"));
    apprAToken = await login("appr-a@hardening.local", makePass("User"));
    opBToken = await login("op-b@hardening.local", makePass("User"));

    const courseRes = await request(app.getHttpServer())
      .post("/v1/courses")
      .set("Authorization", `Bearer ${opAToken}`)
      .send({
        code: "CRS-HARDEN-01",
        name: "Khóa học Gốc trước Duyệt",
        version: "1.0",
        durationHours: 40,
        gradingRule: "Đạt / Không đạt",
      })
      .expect(201);
    courseAId = (courseRes.body as Envelope<{ id: string }>).data.id;

    const l1Res = await request(app.getHttpServer())
      .post("/v1/learners")
      .set("Authorization", `Bearer ${opAToken}`)
      .send({
        subjectRef: "HV-HARDEN-01",
        displayName: "Nguyễn Văn Gốc",
      })
      .expect(201);
    learner1Id = (l1Res.body as Envelope<{ id: string }>).data.id;

    const l2Res = await request(app.getHttpServer())
      .post("/v1/learners")
      .set("Authorization", `Bearer ${opAToken}`)
      .send({
        subjectRef: "HV-HARDEN-02",
        displayName: "Trần Thị Hai",
      })
      .expect(201);
    learner2Id = (l2Res.body as Envelope<{ id: string }>).data.id;
  });

  afterAll(async () => {
    if (prisma) {
      await truncateAllTables();
    }
    if (app) {
      await app.close();
    }
  });

  it("1. Preserves approved merkleRoot and snapshot when course or learner is edited between approve and freeze", async () => {
    const createBatch = await request(app.getHttpServer())
      .post("/v1/batches")
      .set("Authorization", `Bearer ${opAToken}`)
      .send({ courseId: courseAId, title: "Lô kiểm tra bất biến snapshot" })
      .expect(201);
    const batchId = (createBatch.body as Envelope<BatchView>).data.id;

    await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/entries`)
      .set("Authorization", `Bearer ${opAToken}`)
      .send({
        learnerId: learner1Id,
        result: "Xuất sắc",
        issuedAt: "2026-11-20T00:00:00Z",
      })
      .expect(201);

    const validated = await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/validate`)
      .set("Authorization", `Bearer ${opAToken}`)
      .expect(200);
    const approved = await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/approve`)
      .set("Authorization", `Bearer ${apprAToken}`)
      .expect(200);

    const approvedRoot = (approved.body as Envelope<BatchView>).data.merkleRoot;
    expect(approvedRoot).toBe((validated.body as Envelope<BatchView>).data.merkleRoot);

    // Mutate course name & learner displayName AFTER approval and BEFORE freeze
    await request(app.getHttpServer())
      .patch(`/v1/courses/${courseAId}`)
      .set("Authorization", `Bearer ${opAToken}`)
      .send({ name: "Khóa học Đã Sửa Sau Duyệt" })
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/v1/learners/${learner1Id}`)
      .set("Authorization", `Bearer ${opAToken}`)
      .send({ displayName: "Nguyễn Văn Đã Sửa" })
      .expect(200);

    const frozenRes = await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/freeze`)
      .set("Authorization", `Bearer ${apprAToken}`)
      .expect(200);
    const frozen = (frozenRes.body as Envelope<BatchView>).data;

    expect(frozen.merkleRoot).toBe(approvedRoot);
    expect(frozen.entries?.[0]?.holderName).toBe("Nguyễn Văn Gốc");
    expect(frozen.entries?.[0]?.courseName).toBe("Khóa học Gốc trước Duyệt");

    await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/publish`)
      .set("Authorization", `Bearer ${opAToken}`)
      .set("Idempotency-Key", "idem_harden_snapshot_pub")
      .expect(200);

    const pkgRes = await request(app.getHttpServer())
      .get(`/v1/credentials/${frozen.entries?.[0]?.credentialId}/package`)
      .set("Authorization", `Bearer ${opAToken}`)
      .expect(200);

    const verifyRes = await request(app.getHttpServer())
      .post("/v1/verifications")
      .send({ package: (pkgRes.body as Envelope<Record<string, unknown>>).data })
      .expect(200);
    expect((verifyRes.body as Envelope<{ result: string }>).data.result).toBe("VALID");
  });

  it("2. Prevents concurrent update/approve overwrite and concurrent double publish with different idempotency keys", async () => {
    const createBatch = await request(app.getHttpServer())
      .post("/v1/batches")
      .set("Authorization", `Bearer ${opAToken}`)
      .send({ courseId: courseAId, title: "Lô kiểm tra đồng thời" })
      .expect(201);
    const batchId = (createBatch.body as Envelope<BatchView>).data.id;

    const entryRes = await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/entries`)
      .set("Authorization", `Bearer ${opAToken}`)
      .send({
        learnerId: learner2Id,
        result: "Đạt",
        issuedAt: "2026-11-20T00:00:00Z",
      })
      .expect(201);
    const entryId = (entryRes.body as Envelope<BatchView>).data.entries![0].id;

    await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/validate`)
      .set("Authorization", `Bearer ${opAToken}`)
      .expect(200);

    const [editOutcome, approveOutcome] = await Promise.all([
      request(app.getHttpServer())
        .patch(`/v1/batches/${batchId}/entries/${entryId}`)
        .set("Authorization", `Bearer ${opAToken}`)
        .send({ result: "Giỏi" }),
      request(app.getHttpServer())
        .post(`/v1/batches/${batchId}/approve`)
        .set("Authorization", `Bearer ${apprAToken}`),
    ]);

    const statuses = [editOutcome.status, approveOutcome.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const currentBatch = await request(app.getHttpServer())
      .get(`/v1/batches/${batchId}`)
      .set("Authorization", `Bearer ${opAToken}`)
      .expect(200);
    const currentStatus = (currentBatch.body as Envelope<BatchView>).data.status;
    if (approveOutcome.status === 200) {
      expect(currentStatus).toBe("APPROVED");
    } else {
      expect(currentStatus).toBe("DRAFT");
      await request(app.getHttpServer())
        .post(`/v1/batches/${batchId}/validate`)
        .set("Authorization", `Bearer ${opAToken}`)
        .expect(200);
      await request(app.getHttpServer())
        .post(`/v1/batches/${batchId}/approve`)
        .set("Authorization", `Bearer ${apprAToken}`)
        .expect(200);
    }

    await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/freeze`)
      .set("Authorization", `Bearer ${apprAToken}`)
      .expect(200);

    const [pubA, pubB] = await Promise.all([
      request(app.getHttpServer())
        .post(`/v1/batches/${batchId}/publish`)
        .set("Authorization", `Bearer ${opAToken}`)
        .set("Idempotency-Key", "idem_concurrent_pub_1"),
      request(app.getHttpServer())
        .post(`/v1/batches/${batchId}/publish`)
        .set("Authorization", `Bearer ${opAToken}`)
        .set("Idempotency-Key", "idem_concurrent_pub_2"),
    ]);

    const pubStatuses = [pubA.status, pubB.status].sort((a, b) => a - b);
    expect(pubStatuses).toEqual([200, 409]);
  });

  it("3. Rejects cross-tenant idempotency replay before cache read and hides revocationReason publicly", async () => {
    const createBatch = await request(app.getHttpServer())
      .post("/v1/batches")
      .set("Authorization", `Bearer ${opAToken}`)
      .send({ courseId: courseAId, title: "Lô kiểm tra idempotency & thu hồi" })
      .expect(201);
    const batchId = (createBatch.body as Envelope<BatchView>).data.id;

    await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/entries`)
      .set("Authorization", `Bearer ${opAToken}`)
      .send({
        learnerId: learner2Id,
        result: "Khá",
        issuedAt: "2026-11-20T00:00:00Z",
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/validate`)
      .set("Authorization", `Bearer ${opAToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/approve`)
      .set("Authorization", `Bearer ${apprAToken}`)
      .expect(200);
    const frozenRes = await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/freeze`)
      .set("Authorization", `Bearer ${apprAToken}`)
      .expect(200);
    const credId = (frozenRes.body as Envelope<BatchView>).data.entries![0].credentialId;

    const sharedPubKey = "idem_cross_tenant_pub_shared";
    await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/publish`)
      .set("Authorization", `Bearer ${opAToken}`)
      .set("Idempotency-Key", sharedPubKey)
      .expect(200);

    // Org B attempting to replay Org A's Idempotency-Key must receive 403 FORBIDDEN
    const crossPub = await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/publish`)
      .set("Authorization", `Bearer ${opBToken}`)
      .set("Idempotency-Key", sharedPubKey)
      .expect(403);
    expect((crossPub.body as ErrorEnvelope).error.code).toBe("FORBIDDEN");

    const sharedRevokeKey = "idem_cross_tenant_revoke_shared";
    const internalReason = "INTERNAL_NOTE_DO_NOT_LEAK_999";
    const revokeRes = await request(app.getHttpServer())
      .post(`/v1/credentials/${credId}/revoke`)
      .set("Authorization", `Bearer ${opAToken}`)
      .set("Idempotency-Key", sharedRevokeKey)
      .send({ reason: internalReason })
      .expect(200);
    const credCode = (revokeRes.body as Envelope<{ code: string }>).data.code;

    const crossRevoke = await request(app.getHttpServer())
      .post(`/v1/credentials/${credId}/revoke`)
      .set("Authorization", `Bearer ${opBToken}`)
      .set("Idempotency-Key", sharedRevokeKey)
      .send({ reason: internalReason })
      .expect(403);
    expect((crossRevoke.body as ErrorEnvelope).error.code).toBe("FORBIDDEN");

    const publicLookup = await request(app.getHttpServer())
      .get(`/v1/public/credentials/${credCode}`)
      .expect(200);
    const lookupData = (
      publicLookup.body as Envelope<{
        credential: { revokedReason: string | null };
        package: Record<string, unknown>;
      }>
    ).data;
    expect(lookupData.credential.revokedReason).toBeNull();
    expect(JSON.stringify(publicLookup.body)).not.toContain(internalReason);

    const verifyRevoked = await request(app.getHttpServer())
      .post("/v1/verifications")
      .send({ package: lookupData.package })
      .expect(200);
    expect((verifyRevoked.body as Envelope<{ result: string }>).data.result).toBe("REVOKED");
    expect(JSON.stringify(verifyRevoked.body)).not.toContain(internalReason);
  });

  it("4. Validates, approves, freezes, and publishes a 1,000-entry batch without transaction timeout", async () => {
    const bigBatchId = `bat_${ulid().toLowerCase()}`;
    const issuedAt = new Date("2026-11-20T00:00:00Z");

    const learnerRows = Array.from({ length: 1000 }, (_, index) => ({
      id: `lrn_1k_${String(index + 1).padStart(4, "0")}`,
      organizationId: orgAId,
      subjectRef: `HV-1K-${String(index + 1).padStart(4, "0")}`,
      displayName: `Học viên Lô Lớn ${index + 1}`,
    }));
    await prisma.learner.createMany({ data: learnerRows });

    await prisma.batch.create({
      data: {
        id: bigBatchId,
        code: `BATCH-1K-${bigBatchId.slice(-4).toUpperCase()}`,
        organizationId: orgAId,
        courseId: courseAId,
        title: "Lô kiểm thử 1.000 chứng chỉ",
        anchorChainId: 31337,
        anchorRegistryAddress: "0x0000000000000000000000000000000000000000",
        createdById: "usr_harden_op_a",
      },
    });

    const entryRows = learnerRows.map((learner, index) => ({
      id: `ent_1k_${String(index + 1).padStart(4, "0")}`,
      batchId: bigBatchId,
      learnerId: learner.id,
      credentialId: `cred_1k_${String(index + 1).padStart(4, "0")}`,
      subjectRefSnapshot: learner.subjectRef,
      holderNameSnapshot: learner.displayName,
      courseNameSnapshot: "Khóa học Đã Sửa Sau Duyệt",
      result: "Đạt",
      issuedAt,
      expiresAt: null,
      nonce: `n_${randomBytes(6).toString("hex")}`,
      validationErrors: [],
    }));
    await prisma.batchEntry.createMany({ data: entryRows });

    const validatedRes = await request(app.getHttpServer())
      .post(`/v1/batches/${bigBatchId}/validate`)
      .set("Authorization", `Bearer ${opAToken}`)
      .expect(200);
    const validated = (validatedRes.body as Envelope<BatchView>).data;
    expect(validated.status).toBe("VALIDATED");
    expect(validated.entryCount).toBe(1000);
    expect(validated.merkleRoot).toMatch(/^0x[a-f0-9]{64}$/);

    const approvedRes = await request(app.getHttpServer())
      .post(`/v1/batches/${bigBatchId}/approve`)
      .set("Authorization", `Bearer ${apprAToken}`)
      .expect(200);
    expect((approvedRes.body as Envelope<BatchView>).data.status).toBe("APPROVED");

    const frozenRes = await request(app.getHttpServer())
      .post(`/v1/batches/${bigBatchId}/freeze`)
      .set("Authorization", `Bearer ${apprAToken}`)
      .expect(200);
    const frozen = (frozenRes.body as Envelope<BatchView>).data;
    expect(frozen.status).toBe("FROZEN");
    expect(frozen.merkleRoot).toBe(validated.merkleRoot);

    const publishedRes = await request(app.getHttpServer())
      .post(`/v1/batches/${bigBatchId}/publish`)
      .set("Authorization", `Bearer ${opAToken}`)
      .set("Idempotency-Key", "idem_1k_batch_publish")
      .expect(200);
    expect((publishedRes.body as Envelope<BatchView>).data.status).toBe("CONFIRMED");

    const issuedCount = await prisma.credential.count({
      where: { batchId: bigBatchId, status: "ISSUED" },
    });
    expect(issuedCount).toBe(1000);

    const samplePkgRes = await request(app.getHttpServer())
      .get(`/v1/credentials/${entryRows[500].credentialId}/package`)
      .set("Authorization", `Bearer ${opAToken}`)
      .expect(200);

    const verifySampleRes = await request(app.getHttpServer())
      .post("/v1/verifications")
      .send({ package: (samplePkgRes.body as Envelope<Record<string, unknown>>).data })
      .expect(200);
    expect((verifySampleRes.body as Envelope<{ result: string }>).data.result).toBe("VALID");
  }, 60000);

  it("8. Prevents concurrent SUSPENDED->ACTIVE vs REVOKED race from resurrecting a revoked issuer (T-040)", async () => {
    const createIssuer = await request(app.getHttpServer())
      .post("/v1/issuers")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        code: `RACE-${ulid().slice(-6).toUpperCase()}`,
        legalName: "Đơn vị Kiểm thử Race Condition",
        displayName: "Race Test Org",
      })
      .expect(201);
    const raceOrgId = (createIssuer.body as Envelope<{ id: string }>).data.id;

    await request(app.getHttpServer())
      .patch(`/v1/issuers/${raceOrgId}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: OrganizationStatus.SUSPENDED })
      .expect(200);

    const [activeRes, revokeRes] = await Promise.all([
      request(app.getHttpServer())
        .patch(`/v1/issuers/${raceOrgId}/status`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ status: OrganizationStatus.ACTIVE }),
      request(app.getHttpServer())
        .patch(`/v1/issuers/${raceOrgId}/status`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ status: OrganizationStatus.REVOKED }),
    ]);

    expect([200, 409]).toContain(activeRes.status);
    expect([200, 409]).toContain(revokeRes.status);
    if (revokeRes.status === 409) {
      // If ACTIVE won the lock first, a follow-up REVOKED still succeeds, and never vice versa.
      await request(app.getHttpServer())
        .patch(`/v1/issuers/${raceOrgId}/status`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ status: OrganizationStatus.REVOKED })
        .expect(200);
    }

    const fetched = await request(app.getHttpServer())
      .get(`/v1/issuers/${raceOrgId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(200);
    expect((fetched.body as Envelope<{ status: string }>).data.status).toBe(
      OrganizationStatus.REVOKED,
    );

    const resurrect = await request(app.getHttpServer())
      .patch(`/v1/issuers/${raceOrgId}/status`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: OrganizationStatus.ACTIVE })
      .expect(409);
    expect((resurrect.body as ErrorEnvelope).error.code).toBe("INVALID_STATE_TRANSITION");
  });

  it("9. Rejects impossible calendar dates and null values on non-nullable optional fields (T-040)", async () => {
    const batchRes = await request(app.getHttpServer())
      .post("/v1/batches")
      .set("Authorization", `Bearer ${opAToken}`)
      .send({ courseId: courseAId, title: "Lô kiểm thử validation T-040" })
      .expect(201);
    const batchId = (batchRes.body as Envelope<BatchView>).data.id;

    const badDateEntry = await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/entries`)
      .set("Authorization", `Bearer ${opAToken}`)
      .send({
        learnerId: learner1Id,
        result: "Giỏi",
        issuedAt: "2026-02-31T00:00:00Z",
      })
      .expect(400);
    expect((badDateEntry.body as ErrorEnvelope).error.code).toBe("VALIDATION_ERROR");

    const okEntryRes = await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/entries`)
      .set("Authorization", `Bearer ${opAToken}`)
      .send({
        learnerId: learner1Id,
        result: "Giỏi",
        issuedAt: "2026-11-20T00:00:00Z",
      })
      .expect(201);
    const entryId = (okEntryRes.body as Envelope<BatchView>).data.entries?.[0]?.id as string;

    await request(app.getHttpServer())
      .patch(`/v1/batches/${batchId}/entries/${entryId}`)
      .set("Authorization", `Bearer ${opAToken}`)
      .send({ expiresAt: "2026-04-31T00:00:00Z" })
      .expect(400);

    const nullEntryResult = await request(app.getHttpServer())
      .patch(`/v1/batches/${batchId}/entries/${entryId}`)
      .set("Authorization", `Bearer ${opAToken}`)
      .send({ result: null })
      .expect(400);
    expect((nullEntryResult.body as ErrorEnvelope).error.code).toBe("VALIDATION_ERROR");

    const nullCourseName = await request(app.getHttpServer())
      .patch(`/v1/courses/${courseAId}`)
      .set("Authorization", `Bearer ${opAToken}`)
      .send({ name: null })
      .expect(400);
    expect((nullCourseName.body as ErrorEnvelope).error.code).toBe("VALIDATION_ERROR");

    const nullLearnerName = await request(app.getHttpServer())
      .patch(`/v1/learners/${learner1Id}`)
      .set("Authorization", `Bearer ${opAToken}`)
      .send({ displayName: null })
      .expect(400);
    expect((nullLearnerName.body as ErrorEnvelope).error.code).toBe("VALIDATION_ERROR");

    const clearCourseDesc = await request(app.getHttpServer())
      .patch(`/v1/courses/${courseAId}`)
      .set("Authorization", `Bearer ${opAToken}`)
      .send({ description: null })
      .expect(200);
    expect(
      (clearCourseDesc.body as Envelope<{ description: string | null }>).data.description,
    ).toBeNull();
  });

  it("10. Serializes concurrent requests sharing the same Idempotency-Key and body (T-040)", async () => {
    const batchRes = await request(app.getHttpServer())
      .post("/v1/batches")
      .set("Authorization", `Bearer ${opAToken}`)
      .send({ courseId: courseAId, title: "Lô kiểm thử idempotency đồng thời" })
      .expect(201);
    const batchId = (batchRes.body as Envelope<BatchView>).data.id;

    const entryRes = await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/entries`)
      .set("Authorization", `Bearer ${opAToken}`)
      .send({
        learnerId: learner1Id,
        result: "Đạt",
        issuedAt: "2026-11-20T00:00:00Z",
      })
      .expect(201);
    const credentialId = (entryRes.body as Envelope<BatchView>).data.entries?.[0]
      ?.credentialId as string;

    await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/validate`)
      .set("Authorization", `Bearer ${opAToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/approve`)
      .set("Authorization", `Bearer ${apprAToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/freeze`)
      .set("Authorization", `Bearer ${apprAToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/publish`)
      .set("Authorization", `Bearer ${opAToken}`)
      .set("Idempotency-Key", `idem_pub_${ulid()}`)
      .expect(200);

    const sharedKey = `idem_conc_rev_${ulid()}`;
    const [rev1, rev2] = await Promise.all([
      request(app.getHttpServer())
        .post(`/v1/credentials/${credentialId}/revoke`)
        .set("Authorization", `Bearer ${opAToken}`)
        .set("Idempotency-Key", sharedKey)
        .send({ reason: "Thu hồi đồng thời cùng key" }),
      request(app.getHttpServer())
        .post(`/v1/credentials/${credentialId}/revoke`)
        .set("Authorization", `Bearer ${opAToken}`)
        .set("Idempotency-Key", sharedKey)
        .send({ reason: "Thu hồi đồng thời cùng key" }),
    ]);

    expect(rev1.status).toBe(200);
    expect(rev2.status).toBe(200);
    expect((rev1.body as Envelope<{ status: string }>).data.status).toBe("REVOKED");
    expect((rev2.body as Envelope<{ status: string }>).data.status).toBe("REVOKED");

    const auditCount = await prisma.auditLog.count({
      where: { aggregateId: credentialId, action: "CREDENTIAL_REVOKED" },
    });
    expect(auditCount).toBe(1);
  });
});
