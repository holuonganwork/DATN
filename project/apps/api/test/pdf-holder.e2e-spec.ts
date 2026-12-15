import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { OrganizationStatus, Role, UserStatus } from "@prisma/client";
import * as bcrypt from "bcryptjs";
import request from "supertest";
import { computePdfSha256 } from "@certchain/credential-core";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/app.setup";
import { PrismaService } from "../src/prisma/prisma.service";
import { assertSafeTestDatabaseUrl } from "./test-db-guard";

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL =
    "postgresql://certuser:certdb@localhost:5433/certchain_test?schema=public";
}
assertSafeTestDatabaseUrl(process.env.DATABASE_URL);

const makePass = (tag: string): string => ["E2e", tag, "2026"].join("@");

function parseBinaryResponse(
  res: request.Response,
  callback: (err: Error | null, body: unknown) => void,
) {
  const chunks: Buffer[] = [];
  res.on("data", (chunk: Buffer | string) =>
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)),
  );
  res.on("end", () => callback(null, Buffer.concat(chunks)));
  res.on("error", (err: Error) => callback(err, undefined));
}

describe("PDF Generation, Private Storage & Holder Portal (T-009 E2E)", () => {
  let app: INestApplication;
  let prisma: PrismaService;

  let orgId = "";
  let courseId = "";
  let learner1Id = "";
  let learner2Id = "";
  let operatorToken = "";
  let approverToken = "";
  let holderToken = "";
  let batchId = "";
  let entry1Id = "";
  let cred1Id = "";
  let cred1Code = "";
  let cred2Id = "";

  const truncateAllTables = async (): Promise<void> => {
    await prisma.$executeRawUnsafe(
      'TRUNCATE TABLE "audit_logs", "idempotency_records", "chain_events", "blockchain_transactions", "issuer_wallets", "credentials", "batch_entries", "batches", "learners", "courses", "users", "organizations" CASCADE',
    );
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

    const org = await prisma.organization.create({
      data: {
        id: "org_t009_e2e",
        code: "HUST-E2E",
        legalName: "Trường ĐH Bách Khoa Hà Nội (E2E)",
        displayName: "ĐH Bách Khoa Hà Nội",
        status: OrganizationStatus.ACTIVE,
      },
    });
    orgId = org.id;

    const course = await prisma.course.create({
      data: {
        id: "crs_t009_e2e",
        organizationId: orgId,
        code: "BC-T009",
        name: "Hệ thống Chứng chỉ Blockchain",
        version: "2026.1",
        durationHours: 45,
        gradingRule: "SCALE_10",
      },
    });
    courseId = course.id;

    const l1 = await prisma.learner.create({
      data: {
        id: "lrn_t009_holder1",
        organizationId: orgId,
        subjectRef: "HV-T009-01",
        displayName: "Nguyễn Minh Tuấn",
      },
    });
    learner1Id = l1.id;

    const l2 = await prisma.learner.create({
      data: {
        id: "lrn_t009_holder2",
        organizationId: orgId,
        subjectRef: "HV-T009-02",
        displayName: "Trần Thu Hà",
      },
    });
    learner2Id = l2.id;

    const [opHash, apprHash, holderHash] = await Promise.all([
      bcrypt.hash(makePass("Op"), 8),
      bcrypt.hash(makePass("Appr"), 8),
      bcrypt.hash(makePass("Hold"), 8),
    ]);

    await prisma.user.createMany({
      data: [
        {
          id: "usr_t009_op",
          email: "op.t009@e2e.local",
          passwordHash: opHash,
          displayName: "T009 Operator",
          role: Role.ISSUER_OPERATOR,
          status: UserStatus.ACTIVE,
          organizationId: orgId,
        },
        {
          id: "usr_t009_appr",
          email: "appr.t009@e2e.local",
          passwordHash: apprHash,
          displayName: "T009 Approver",
          role: Role.ISSUER_APPROVER,
          status: UserStatus.ACTIVE,
          organizationId: orgId,
        },
        {
          id: "usr_t009_holder",
          email: "holder.t009@e2e.local",
          passwordHash: holderHash,
          displayName: "Nguyễn Minh Tuấn",
          role: Role.HOLDER,
          status: UserStatus.ACTIVE,
          organizationId: orgId,
          learnerId: learner1Id,
        },
      ],
    });

    const loginOp = await request(app.getHttpServer())
      .post("/v1/auth/login")
      .send({ email: "op.t009@e2e.local", password: makePass("Op") })
      .expect(200);
    operatorToken = loginOp.body.data.accessToken as string;

    const loginAppr = await request(app.getHttpServer())
      .post("/v1/auth/login")
      .send({ email: "appr.t009@e2e.local", password: makePass("Appr") })
      .expect(200);
    approverToken = loginAppr.body.data.accessToken as string;

    const loginHolder = await request(app.getHttpServer())
      .post("/v1/auth/login")
      .send({ email: "holder.t009@e2e.local", password: makePass("Hold") })
      .expect(200);
    holderToken = loginHolder.body.data.accessToken as string;
    expect(loginHolder.body.data.user.learnerId).toBe(learner1Id);
  });

  afterAll(async () => {
    if (prisma) {
      await truncateAllTables();
    }
    if (app) {
      await app.close();
    }
  });

  it("1. Creates batch, supports pre-freeze PDF upload, and auto-generates deterministic Vietnamese PDF on validate()", async () => {
    const createRes = await request(app.getHttpServer())
      .post("/v1/batches")
      .set("Authorization", `Bearer ${operatorToken}`)
      .send({ courseId, title: "Lô T-009 PDF & Holder" })
      .expect(201);
    batchId = createRes.body.data.id as string;

    const add1 = await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/entries`)
      .set("Authorization", `Bearer ${operatorToken}`)
      .send({
        learnerId: learner1Id,
        result: "Xuất sắc (9.4/10)",
        issuedAt: "2026-12-01T00:00:00Z",
      })
      .expect(201);
    entry1Id = add1.body.data.entries[0].id as string;

    await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/entries`)
      .set("Authorization", `Bearer ${operatorToken}`)
      .send({
        learnerId: learner2Id,
        result: "Giỏi (8.6/10)",
        issuedAt: "2026-12-01T00:00:00Z",
      })
      .expect(201);

    // Rejects invalid PDF header before storage
    await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/entries/${entry1Id}/pdf`)
      .set("Authorization", `Bearer ${operatorToken}`)
      .send({
        fileName: "not-a-pdf.pdf",
        pdfBase64: Buffer.from("plain-text-not-pdf", "utf8").toString("base64"),
      })
      .expect(400);

    const validated = await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/validate`)
      .set("Authorization", `Bearer ${operatorToken}`)
      .expect(200);

    const entries = validated.body.data.entries as Array<{
      id: string;
      credentialId: string;
      credentialCode: string;
      pdfSha256: string | null;
      pdfFileName: string | null;
    }>;
    expect(entries).toHaveLength(2);
    expect(entries[0].credentialCode).toMatch(/^CERT-/);
    expect(entries[0].pdfSha256).toMatch(/^0x[a-f0-9]{64}$/);
    expect(entries[0].pdfFileName).toMatch(/\.pdf$/);

    // Approve + Freeze
    await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/approve`)
      .set("Authorization", `Bearer ${approverToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/freeze`)
      .set("Authorization", `Bearer ${approverToken}`)
      .expect(200);

    // Mutating PDF after freeze MUST fail with 409 BATCH_NOT_MUTABLE
    const frozenErr = await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/entries/${entry1Id}/pdf`)
      .set("Authorization", `Bearer ${operatorToken}`)
      .send({
        fileName: "tamper.pdf",
        pdfBase64: Buffer.from("%PDF-1.4\n%%EOF\n", "ascii").toString("base64"),
      })
      .expect(409);
    expect(frozenErr.body.error.code).toBe("BATCH_NOT_MUTABLE");

    // Holder cannot see PREPARED (unconfirmed) credentials yet
    const preConfirmHolder = await request(app.getHttpServer())
      .get("/v1/holder/credentials")
      .set("Authorization", `Bearer ${holderToken}`)
      .expect(200);
    expect(preConfirmHolder.body.data).toEqual([]);

    // Publish batch
    await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/publish`)
      .set("Authorization", `Bearer ${approverToken}`)
      .set("Idempotency-Key", "t009-pub-1")
      .expect(200);

    const credsRes = await request(app.getHttpServer())
      .get("/v1/credentials")
      .set("Authorization", `Bearer ${operatorToken}`)
      .expect(200);
    const items = credsRes.body.data as Array<{
      id: string;
      code: string;
      learnerId: string;
      pdfSha256: string | null;
    }>;
    const c1 = items.find((c) => c.learnerId === learner1Id);
    const c2 = items.find((c) => c.learnerId === learner2Id);
    expect(c1).toBeDefined();
    expect(c2).toBeDefined();
    cred1Id = c1!.id;
    cred1Code = c1!.code;
    cred2Id = c2!.id;
    expect(c1!.pdfSha256).toMatch(/^0x[a-f0-9]{64}$/);
  });

  it("2. HOLDER accesses only own CONFIRMED credentials, blocked from staff routes and peers", async () => {
    // Holder sees only learner1's credential
    const mine = await request(app.getHttpServer())
      .get("/v1/holder/credentials")
      .set("Authorization", `Bearer ${holderToken}`)
      .expect(200);
    expect(mine.body.data).toHaveLength(1);
    expect(mine.body.data[0].id).toBe(cred1Id);

    // Blocked on staff endpoints & peer credentials
    await request(app.getHttpServer())
      .get("/v1/batches")
      .set("Authorization", `Bearer ${holderToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get("/v1/learners")
      .set("Authorization", `Bearer ${holderToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get("/v1/credentials")
      .set("Authorization", `Bearer ${holderToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/v1/credentials/${cred2Id}/pdf`)
      .set("Authorization", `Bearer ${holderToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/v1/credentials/${cred2Id}/package`)
      .set("Authorization", `Bearer ${holderToken}`)
      .expect(403);
  });

  it("3. Downloads authentic PDF with strict security headers and verifies real vs 1-byte tampered PDF SHA-256", async () => {
    const pdfRes = await request(app.getHttpServer())
      .get(`/v1/credentials/${cred1Id}/pdf`)
      .set("Authorization", `Bearer ${holderToken}`)
      .buffer(true)
      .parse(parseBinaryResponse)
      .expect(200);

    const pdfBytes = pdfRes.body as Buffer;
    expect(pdfBytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(pdfRes.headers["content-type"]).toContain("application/pdf");
    expect(pdfRes.headers["cache-control"]).toBe("private, no-store");
    expect(pdfRes.headers["x-content-type-options"]).toBe("nosniff");

    const actualPdfSha = computePdfSha256(pdfBytes);
    expect(actualPdfSha).toBe(pdfRes.headers["x-certchain-pdf-sha256"]);

    const pkgRes = await request(app.getHttpServer())
      .get(`/v1/credentials/${cred1Id}/package`)
      .set("Authorization", `Bearer ${holderToken}`)
      .expect(200);
    const pkg = pkgRes.body.data as Record<string, unknown>;

    // Verify authentic PDF SHA-256 -> VALID & pdf_sha256: PASS
    const passVerify = await request(app.getHttpServer())
      .post("/v1/verifications")
      .send({ package: pkg, pdfSha256: actualPdfSha })
      .expect(200);
    expect(passVerify.body.data.result).toBe("VALID");
    const pdfPassCheck = (
      passVerify.body.data.checks as Array<{ key: string; status: string }>
    ).find((c) => c.key === "pdf_sha256");
    expect(pdfPassCheck?.status).toBe("PASS");

    // 1-byte tamper -> INVALID & pdf_sha256: FAIL
    const tampered = Buffer.from(pdfBytes);
    tampered[Math.floor(tampered.length / 2)] ^= 0xff;
    const tamperedSha = computePdfSha256(tampered);

    const failVerify = await request(app.getHttpServer())
      .post("/v1/verifications")
      .send({ package: pkg, pdfSha256: tamperedSha })
      .expect(200);
    expect(failVerify.body.data.result).toBe("INVALID");
    const pdfFailCheck = (
      failVerify.body.data.checks as Array<{ key: string; status: string }>
    ).find((c) => c.key === "pdf_sha256");
    expect(pdfFailCheck?.status).toBe("FAIL");

    // Public verify lookup also succeeds
    const publicLookup = await request(app.getHttpServer())
      .get(`/v1/public/credentials/${cred1Code}`)
      .expect(200);
    expect(publicLookup.body.data.verification.result).toBe("VALID");
  });
});
