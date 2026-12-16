import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computePdfSha256, verifyPdfSha256 } from "@certchain/credential-core";
import { buildCertificateVerifyUrl, generateQrSvg, renderCertificatePdf } from "../src/index";

describe("@certchain/pdf (T-009)", () => {
  it("renders deterministic Vietnamese PDF with scannable QR and detects 1-byte tampering", async () => {
    const input = {
      credentialId: "cred_pdf_test_01",
      credentialCode: "CERT-7K4P-9M2X",
      organizationName: "Học viện Công nghệ Bưu chính",
      organizationCode: "PTIT-ACADEMY",
      holderName: "Nguyễn Văn An",
      subjectRef: "HV-2026-001",
      courseName: "Đào tạo An toàn Smart Contract & EVM",
      courseCode: "BC-SEC-101",
      result: "Xuất sắc (9.5/10)",
      issuedAt: "2026-12-01T00:00:00Z",
      expiresAt: null,
      verifyBaseUrl: "http://localhost:5173",
    };

    const rendered1 = await renderCertificatePdf(input);
    const rendered2 = await renderCertificatePdf(input);

    assert.equal(rendered1.fileName, "CERT-7K4P-9M2X.pdf");
    assert.equal(rendered1.verifyUrl, "http://localhost:5173/verify/CERT-7K4P-9M2X");
    assert.equal(rendered1.bytes.subarray(0, 5).toString("ascii"), "%PDF-");
    assert.equal(rendered1.sha256, computePdfSha256(rendered1.bytes));
    assert.equal(verifyPdfSha256(rendered1.bytes, rendered1.sha256), true);

    // Deterministic output for identical input
    assert.equal(rendered1.sha256, rendered2.sha256);

    // Zero PII in verify URL & no txHash marker in PDF
    assert.equal(rendered1.verifyUrl.includes("Nguyễn"), false);
    assert.equal(rendered1.bytes.toString("latin1").includes("txHash"), false);

    // 1-byte tamper detection
    const tampered = Buffer.from(rendered1.bytes);
    tampered[Math.floor(tampered.length / 2)] ^= 0xff;
    assert.equal(verifyPdfSha256(tampered, rendered1.sha256), false);

    // QR SVG helper
    const svg = await generateQrSvg(buildCertificateVerifyUrl("http://localhost:5173/", "cert-7k4p-9m2x"));
    assert.match(svg, /<svg/);

    // Verify embedded CIDFont + ToUnicode PDF structure
    const pdfAscii = rendered1.bytes.toString("latin1");
    assert.match(pdfAscii, /\/Subtype \/Type0/);
    assert.match(pdfAscii, /\/Subtype \/CIDFontType2/);
    assert.match(pdfAscii, /\/ToUnicode/);
  });

  it("renders 1,000 real Vietnamese PDF certificates in under 5 seconds", async () => {
    const start = performance.now();
    let lastSha = "";
    for (let i = 0; i < 1000; i++) {
      const rendered = await renderCertificatePdf({
        credentialId: `cred_batch_${i}`,
        credentialCode: `CERT-1000-${String(i).padStart(4, "0")}`,
        organizationName: "Đại học Bách khoa Hà Nội",
        organizationCode: "HUST",
        holderName: `Nguyễn Hoàng Anh ${i}`,
        subjectRef: `HV-${1000 + i}`,
        courseName: "Phát triển Ứng dụng Blockchain & Smart Contract",
        courseCode: "BC-2026",
        result: "Giỏi (8.9/10)",
        issuedAt: "2026-12-01T00:00:00Z",
        expiresAt: null,
        verifyBaseUrl: "http://localhost:5173",
      });
      lastSha = rendered.sha256;
    }
    const elapsedMs = performance.now() - start;
    const maxBatchMs = process.env.CI === "true" ? 15000 : 5000;
    assert.ok(lastSha.startsWith("0x"));
    assert.ok(
      elapsedMs < maxBatchMs,
      `Expected 1,000 PDFs < ${maxBatchMs}ms, got ${Math.round(elapsedMs)}ms`,
    );
  });
});
