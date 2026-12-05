import { EvmBlockchainGateway, type BlockchainStateReader } from "@certchain/blockchain";
import {
  computeLeafHash,
  computePayloadDigest,
  computePdfSha256,
  normalizeAddress,
  normalizeAnchor,
  normalizePayload,
  normalizeText,
  verifyMerkleProof,
  type CredentialAnchor,
  type CredentialPackage,
  type CredentialPayload,
} from "@certchain/credential-core";
import { findTrustedChain } from "./trust-config";
import type {
  StepCheckStatus,
  TrustedChainConfig,
  VerdictGroup,
  VerificationStepKey,
  VerificationStepResult,
  VerificationResult,
  VerifierStatus,
  VerifyCredentialOptions,
} from "./types";

const DEFAULT_MAX_PACKAGE_BYTES = 64 * 1024;
const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;
const HEX32_REGEX = /^0x[a-fA-F0-9]{64}$/;

const STEP_META: Array<{ step: number; key: VerificationStepKey; label: string }> = [
  { step: 1, key: "json_structure", label: "1. Cấu trúc JSON gói chứng chỉ" },
  { step: 2, key: "schema_limits", label: "2. Schema trường bắt buộc & giới hạn 64 KB" },
  { step: 3, key: "trusted_config", label: "3. Đối chiếu Chain ID & Registry tin cậy" },
  { step: 4, key: "canonical_digest", label: "4. Chuẩn hóa JCS RFC 8785 & Payload Digest" },
  { step: 5, key: "leaf_recomputation", label: "5. Tạo lại Leaf Hash" },
  { step: 6, key: "merkle_proof", label: "6. Xác minh nhánh Merkle Proof" },
  { step: 7, key: "on_chain_root", label: "7. Đọc Merkle Root trên Smart Contract" },
  { step: 8, key: "issuer_batch_match", label: "8. Đối chiếu Issuer & Batch on-chain" },
  { step: 9, key: "expiry", label: "9. Kiểm tra thời hạn hiệu lực (expiresAt)" },
  { step: 10, key: "revocation", label: "10. Kiểm tra trạng thái thu hồi on-chain" },
  { step: 11, key: "pdf_sha256", label: "11. Đối chiếu mã băm SHA-256 tệp PDF" },
];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStrictNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function parseIsoTimestampMs(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    return null;
  }
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function buildStep(
  key: VerificationStepKey,
  status: StepCheckStatus,
  detail: string,
  metadata?: Record<string, unknown>,
): VerificationStepResult {
  const meta = STEP_META.find((item) => item.key === key);
  if (!meta) {
    throw new Error(`Unknown verification step key: ${key}`);
  }
  return {
    step: meta.step,
    key: meta.key,
    label: meta.label,
    status,
    detail,
    ...(metadata ? { metadata } : {}),
  };
}

function validatePackageSchema(raw: unknown): { ok: true; pkg: CredentialPackage } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: "Gói chứng chỉ không phải object." };
  }
  const { payload, anchor, proof } = raw;
  if (!isPlainObject(payload) || !isPlainObject(anchor) || !isPlainObject(proof)) {
    return { ok: false, error: "Thiếu object payload, anchor hoặc proof." };
  }

  for (const field of [
    "credentialId",
    "issuerId",
    "holder",
    "courseId",
    "courseName",
    "result",
    "issuedAt",
    "nonce",
  ]) {
    if (!isStrictNonEmptyString(payload[field])) {
      return { ok: false, error: `Trường payload.${field} phải là chuỗi không rỗng.` };
    }
  }
  if (parseIsoTimestampMs(payload.issuedAt as string) === null) {
    return { ok: false, error: "Trường payload.issuedAt phải đúng chuẩn RFC 3339 / ISO-8601." };
  }
  if (payload.expiresAt !== null) {
    if (typeof payload.expiresAt !== "string" || parseIsoTimestampMs(payload.expiresAt) === null) {
      return { ok: false, error: "Trường payload.expiresAt phải là null hoặc chuỗi ISO-8601 hợp lệ." };
    }
  }
  if (payload.pdfSha256 !== null) {
    if (typeof payload.pdfSha256 !== "string" || !HEX32_REGEX.test(payload.pdfSha256)) {
      return { ok: false, error: "Trường payload.pdfSha256 phải là null hoặc 0x + 64 ký tự hex." };
    }
  }

  if (
    typeof anchor.chainId !== "number" ||
    !Number.isInteger(anchor.chainId) ||
    anchor.chainId <= 0
  ) {
    return { ok: false, error: "Trường anchor.chainId phải là số nguyên dương." };
  }
  if (typeof anchor.registryAddress !== "string" || !ADDRESS_REGEX.test(anchor.registryAddress)) {
    return { ok: false, error: "Trường anchor.registryAddress phải là địa chỉ EVM hợp lệ." };
  }
  if (!isStrictNonEmptyString(anchor.batchId) || !isStrictNonEmptyString(anchor.issuerId)) {
    return { ok: false, error: "Trường anchor.batchId và anchor.issuerId không được rỗng." };
  }
  if (normalizeText(payload.issuerId as string) !== normalizeText(anchor.issuerId as string)) {
    return { ok: false, error: "payload.issuerId không khớp anchor.issuerId." };
  }

  if (typeof proof.leaf !== "string" || !HEX32_REGEX.test(proof.leaf)) {
    return { ok: false, error: "Trường proof.leaf phải là hex 32 byte (0x...)." };
  }
  if (typeof proof.root !== "string" || !HEX32_REGEX.test(proof.root)) {
    return { ok: false, error: "Trường proof.root phải là hex 32 byte (0x...)." };
  }
  if (
    !Array.isArray(proof.path) ||
    !proof.path.every((node) => typeof node === "string" && HEX32_REGEX.test(node))
  ) {
    return { ok: false, error: "Trường proof.path phải là mảng hex 32 byte hợp lệ." };
  }

  return {
    ok: true,
    pkg: {
      payload: payload as unknown as CredentialPayload,
      anchor: anchor as unknown as CredentialAnchor,
      proof: {
        leaf: proof.leaf,
        path: proof.path as string[],
        root: proof.root,
      },
    },
  };
}

function finalizeOrderedChecks(
  map: Partial<Record<VerificationStepKey, VerificationStepResult>>,
  fallbackDetail: string,
): VerificationStepResult[] {
  return STEP_META.map(
    (meta) => map[meta.key] ?? buildStep(meta.key, "SKIPPED", fallbackDetail),
  );
}

function isChainMismatchError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("CHAIN_MISMATCH");
}

function defaultGatewayFactory(chain: TrustedChainConfig): BlockchainStateReader {
  return new EvmBlockchainGateway({
    rpcUrl: chain.rpcUrl,
    timeoutMs: chain.timeoutMs ?? 10000,
  });
}

function verdictGroupFor(status: VerifierStatus): VerdictGroup {
  if (status === "VALID") return "VALID";
  if (status === "INCOMPLETE") return "INCOMPLETE";
  return "INVALID";
}

export async function verifyCredentialPackage(
  options: VerifyCredentialOptions,
): Promise<VerificationResult> {
  const verifiedAtDate = options.now ?? new Date();
  const verifiedAt = verifiedAtDate.toISOString();
  const maxPackageBytes = options.maxPackageBytes ?? DEFAULT_MAX_PACKAGE_BYTES;
  const steps: Partial<Record<VerificationStepKey, VerificationStepResult>> = {};

  let parsedRaw: unknown;
  let serializedBytes = 0;

  if (typeof options.packageInput === "string") {
    serializedBytes = utf8ByteLength(options.packageInput);
    if (serializedBytes > maxPackageBytes) {
      steps.json_structure = buildStep(
        "json_structure",
        "PASS",
        "Đầu vào dạng chuỗi JSON.",
      );
      steps.schema_limits = buildStep(
        "schema_limits",
        "FAIL",
        `Kích thước gói (${serializedBytes} bytes) vượt quá giới hạn ${maxPackageBytes} bytes.`,
      );
      return {
        status: "INVALID",
        verdictGroup: "INVALID",
        verifiedAt,
        summary: "Gói chứng chỉ vượt quá giới hạn dung lượng cho phép.",
        credential: null,
        anchor: null,
        checks: finalizeOrderedChecks(steps, "Bỏ qua do vượt giới hạn dung lượng."),
      };
    }

    try {
      parsedRaw = JSON.parse(options.packageInput);
    } catch {
      steps.json_structure = buildStep(
        "json_structure",
        "FAIL",
        "Chuỗi JSON không đúng cú pháp.",
      );
      return {
        status: "INVALID",
        verdictGroup: "INVALID",
        verifiedAt,
        summary: "Không thể phân tích cú pháp JSON của gói chứng chỉ.",
        credential: null,
        anchor: null,
        checks: finalizeOrderedChecks(steps, "Bỏ qua do JSON lỗi cú pháp."),
      };
    }
  } else {
    parsedRaw = options.packageInput;
    try {
      serializedBytes = utf8ByteLength(JSON.stringify(parsedRaw ?? null));
    } catch {
      serializedBytes = maxPackageBytes + 1;
    }
  }

  if (
    !isPlainObject(parsedRaw) ||
    !isPlainObject(parsedRaw.payload) ||
    !isPlainObject(parsedRaw.anchor) ||
    !isPlainObject(parsedRaw.proof)
  ) {
    steps.json_structure = buildStep(
      "json_structure",
      "FAIL",
      "Gói JSON phải là object có đủ 3 khóa payload, anchor và proof.",
    );
    return {
      status: "INVALID",
      verdictGroup: "INVALID",
      verifiedAt,
      summary: "Cấu trúc gốc JSON không hợp lệ (thiếu payload, anchor hoặc proof).",
      credential: null,
      anchor: null,
      checks: finalizeOrderedChecks(steps, "Bỏ qua do cấu trúc JSON không hợp lệ."),
    };
  }

  steps.json_structure = buildStep(
    "json_structure",
    "PASS",
    "Cấu trúc JSON gồm đầy đủ payload, anchor và proof.",
  );

  if (serializedBytes > maxPackageBytes) {
    steps.schema_limits = buildStep(
      "schema_limits",
      "FAIL",
      `Kích thước gói (${serializedBytes} bytes) vượt quá giới hạn ${maxPackageBytes} bytes.`,
    );
    return {
      status: "INVALID",
      verdictGroup: "INVALID",
      verifiedAt,
      summary: "Gói chứng chỉ vượt quá giới hạn kích thước.",
      credential: null,
      anchor: null,
      checks: finalizeOrderedChecks(steps, "Bỏ qua do vượt giới hạn schema/kích thước."),
    };
  }

  const schemaCheck = validatePackageSchema(parsedRaw);
  if (!schemaCheck.ok) {
    steps.schema_limits = buildStep("schema_limits", "FAIL", schemaCheck.error);
    return {
      status: "INVALID",
      verdictGroup: "INVALID",
      verifiedAt,
      summary: schemaCheck.error,
      credential: null,
      anchor: null,
      checks: finalizeOrderedChecks(steps, "Bỏ qua do schema gói không hợp lệ."),
    };
  }

  steps.schema_limits = buildStep(
    "schema_limits",
    "PASS",
    `Schema hợp lệ (${serializedBytes} bytes <= ${maxPackageBytes} bytes).`,
  );

  const normalizedPayload = normalizePayload(schemaCheck.pkg.payload);
  const normalizedAnchor = normalizeAnchor(schemaCheck.pkg.anchor);
  const normalizedLeaf = normalizeAddress(schemaCheck.pkg.proof.leaf);
  const normalizedRoot = normalizeAddress(schemaCheck.pkg.proof.root);
  const normalizedPath = schemaCheck.pkg.proof.path.map(normalizeAddress);

  const credentialSummary = {
    credentialId: normalizedPayload.credentialId,
    issuerId: normalizedPayload.issuerId,
    batchId: normalizedAnchor.batchId,
    holder: normalizedPayload.holder,
    courseId: normalizedPayload.courseId,
    courseName: normalizedPayload.courseName,
    result: normalizedPayload.result,
    issuedAt: normalizedPayload.issuedAt,
    expiresAt: normalizedPayload.expiresAt,
    pdfSha256: normalizedPayload.pdfSha256,
  };

  const trustedChain = findTrustedChain(
    options.trustConfig,
    normalizedAnchor.chainId,
    normalizedAnchor.registryAddress,
  );

  if (!trustedChain) {
    steps.trusted_config = buildStep(
      "trusted_config",
      "FAIL",
      `Chain ID ${normalizedAnchor.chainId} hoặc registry ${normalizedAnchor.registryAddress} không nằm trong danh sách tin cậy.`,
    );
  } else {
    steps.trusted_config = buildStep(
      "trusted_config",
      "PASS",
      `Khớp cấu hình tin cậy (${trustedChain.label ?? `Chain ${trustedChain.chainId}`}).`,
      { chainId: trustedChain.chainId, registryAddress: trustedChain.registryAddress },
    );
  }

  let payloadDigest = "";
  try {
    payloadDigest = computePayloadDigest(normalizedPayload);
    steps.canonical_digest = buildStep(
      "canonical_digest",
      "PASS",
      `Chuẩn hóa JCS + NFC thành công (${payloadDigest.slice(0, 14)}...).`,
      { payloadDigest },
    );
  } catch (error) {
    steps.canonical_digest = buildStep(
      "canonical_digest",
      "FAIL",
      error instanceof Error ? error.message : "Không thể chuẩn hóa JSON payload.",
    );
  }

  let recomputedLeaf = "";
  let leafMatched = false;
  if (payloadDigest) {
    recomputedLeaf = computeLeafHash(normalizedAnchor, payloadDigest);
    leafMatched = recomputedLeaf === normalizedLeaf;
    steps.leaf_recomputation = buildStep(
      "leaf_recomputation",
      leafMatched ? "PASS" : "FAIL",
      leafMatched
        ? "Leaf tính lại từ anchor và payload digest trùng khớp proof.leaf."
        : "Leaf tính lại không khớp proof.leaf (payload hoặc anchor đã bị thay đổi).",
      { recomputedLeaf },
    );
  } else {
    steps.leaf_recomputation = buildStep(
      "leaf_recomputation",
      "SKIPPED",
      "Bỏ qua do bước canonical_digest thất bại.",
    );
  }

  let merkleMatched = false;
  if (payloadDigest && leafMatched) {
    merkleMatched = verifyMerkleProof(
      normalizedAnchor,
      payloadDigest,
      normalizedPath,
      normalizedRoot,
      normalizedLeaf,
    );
    steps.merkle_proof = buildStep(
      "merkle_proof",
      merkleMatched ? "PASS" : "FAIL",
      merkleMatched
        ? "Bằng chứng Merkle Proof dẫn tới đúng proof.root."
        : "Merkle Proof không hợp lệ hoặc không khớp proof.root.",
    );
  } else {
    steps.merkle_proof = buildStep(
      "merkle_proof",
      "FAIL",
      "Không thể đối chiếu Merkle Proof khi digest hoặc leaf không khớp.",
    );
  }

  let publishedBy: string | null = null;
  let publishedAt: string | null = null;
  let revokedAt: string | null = null;
  let chainRpcMismatch = false;
  let onChainBatchAvailable = false;

  if (!trustedChain) {
    steps.on_chain_root = buildStep(
      "on_chain_root",
      "SKIPPED",
      "Bỏ qua truy vấn RPC do chainId/registry không nằm trong cấu hình tin cậy.",
    );
    steps.issuer_batch_match = buildStep(
      "issuer_batch_match",
      "SKIPPED",
      "Bỏ qua đối chiếu on-chain do chainId/registry không đáng tin cậy.",
    );
  } else {
    const createGateway = options.gatewayFactory ?? defaultGatewayFactory;
    const gateway = createGateway(trustedChain);

    try {
      const onChainBatch = await gateway.getOnChainBatch(
        trustedChain.chainId,
        trustedChain.registryAddress,
        normalizedAnchor.batchId,
      );
      onChainBatchAvailable = true;

      if (!onChainBatch.exists) {
        steps.on_chain_root = buildStep(
          "on_chain_root",
          "FAIL",
          `Không tìm thấy lô ${normalizedAnchor.batchId} trên Smart Contract.`,
        );
        steps.issuer_batch_match = buildStep(
          "issuer_batch_match",
          "FAIL",
          "Lô phát hành chưa được neo lên Smart Contract.",
        );
      } else {
        publishedBy = onChainBatch.publishedBy;
        publishedAt =
          onChainBatch.publishedAt > 0
            ? new Date(onChainBatch.publishedAt * 1000).toISOString()
            : null;
        const onChainRoot = normalizeAddress(onChainBatch.merkleRoot);
        const rootMatched = onChainRoot === normalizedRoot;
        steps.on_chain_root = buildStep(
          "on_chain_root",
          rootMatched ? "PASS" : "FAIL",
          rootMatched
            ? "Merkle Root trên Smart Contract khớp tuyệt đối với proof.root."
            : "Merkle Root trên Smart Contract không khớp proof.root trong gói.",
          { onChainRoot },
        );

        const issuerMatches =
          normalizeText(onChainBatch.issuerId) === normalizedAnchor.issuerId &&
          normalizeText(onChainBatch.batchId) === normalizedAnchor.batchId;
        steps.issuer_batch_match = buildStep(
          "issuer_batch_match",
          issuerMatches ? "PASS" : "FAIL",
          issuerMatches
            ? `Khớp issuerId (${normalizedAnchor.issuerId}) và batchId (${normalizedAnchor.batchId}) trên hợp đồng.`
            : `Dữ liệu issuerId/batchId trên chuỗi (${onChainBatch.issuerId}/${onChainBatch.batchId}) không khớp gói chứng chỉ.`,
        );
      }
    } catch (error) {
      if (isChainMismatchError(error)) {
        chainRpcMismatch = true;
        const msg = error instanceof Error ? error.message : "RPC chainId không khớp.";
        steps.on_chain_root = buildStep("on_chain_root", "FAIL", msg);
        steps.issuer_batch_match = buildStep("issuer_batch_match", "FAIL", msg);
      } else {
        const msg =
          error instanceof Error
            ? `Không thể đọc trạng thái lô từ EVM RPC (${error.message}).`
            : "Không thể đọc trạng thái lô từ EVM RPC.";
        steps.on_chain_root = buildStep("on_chain_root", "UNAVAILABLE", msg);
        steps.issuer_batch_match = buildStep(
          "issuer_batch_match",
          "UNAVAILABLE",
          "Không thể đối chiếu issuer và batch khi kết nối RPC gián đoạn.",
        );
      }
    }

    const expiresMs = normalizedPayload.expiresAt
      ? parseIsoTimestampMs(normalizedPayload.expiresAt)
      : null;
    const isExpired = expiresMs !== null && expiresMs <= verifiedAtDate.getTime();
    steps.expiry = buildStep(
      "expiry",
      isExpired ? "FAIL" : "PASS",
      normalizedPayload.expiresAt
        ? isExpired
          ? `Chứng chỉ đã hết hạn vào ${normalizedPayload.expiresAt}.`
          : `Chứng chỉ còn hiệu lực đến ${normalizedPayload.expiresAt}.`
        : "Chứng chỉ không giới hạn thời hạn.",
    );

    if (chainRpcMismatch) {
      steps.revocation = buildStep(
        "revocation",
        "FAIL",
        "Bỏ qua do RPC Chain ID không khớp cấu hình tin cậy.",
      );
    } else {
      try {
        const revocationState = await gateway.isLeafRevoked(
          trustedChain.chainId,
          trustedChain.registryAddress,
          normalizedAnchor.batchId,
          normalizedLeaf,
        );
        if (revocationState.revoked) {
          revokedAt =
            revocationState.revokedAt > 0
              ? new Date(revocationState.revokedAt * 1000).toISOString()
              : null;
          steps.revocation = buildStep(
            "revocation",
            "FAIL",
            revokedAt
              ? `Chứng chỉ đã bị thu hồi trên Smart Contract lúc ${revokedAt}.`
              : "Chứng chỉ đã bị thu hồi trên Smart Contract.",
          );
        } else {
          steps.revocation = buildStep(
            "revocation",
            "PASS",
            "Chứng chỉ chưa bị thu hồi trên Smart Contract.",
          );
        }
      } catch (error) {
        if (isChainMismatchError(error)) {
          steps.revocation = buildStep(
            "revocation",
            "FAIL",
            error instanceof Error ? error.message : "RPC chainId không khớp.",
          );
        } else {
          const msg =
            error instanceof Error
              ? `Không thể kiểm tra trạng thái thu hồi qua EVM RPC (${error.message}).`
              : "Không thể kiểm tra trạng thái thu hồi qua EVM RPC.";
          steps.revocation = buildStep("revocation", "UNAVAILABLE", msg);
        }
      }
    }
  }

  if (!steps.expiry) {
    const expiresMs = normalizedPayload.expiresAt
      ? parseIsoTimestampMs(normalizedPayload.expiresAt)
      : null;
    const isExpired = expiresMs !== null && expiresMs <= verifiedAtDate.getTime();
    steps.expiry = buildStep(
      "expiry",
      isExpired ? "FAIL" : "PASS",
      normalizedPayload.expiresAt
        ? isExpired
          ? `Chứng chỉ đã hết hạn vào ${normalizedPayload.expiresAt}.`
          : `Chứng chỉ còn hiệu lực đến ${normalizedPayload.expiresAt}.`
        : "Chứng chỉ không giới hạn thời hạn.",
    );
  }

  if (!steps.revocation) {
    steps.revocation = buildStep(
      "revocation",
      "SKIPPED",
      "Bỏ qua kiểm tra thu hồi on-chain do cấu hình tin cậy không hợp lệ.",
    );
  }

  if (options.pdfBytes) {
    const computedPdfHash = computePdfSha256(options.pdfBytes);
    if (!normalizedPayload.pdfSha256) {
      steps.pdf_sha256 = buildStep(
        "pdf_sha256",
        "FAIL",
        "Đã cung cấp tệp PDF nhưng gói chứng chỉ không khai báo payload.pdfSha256.",
        { computedPdfHash },
      );
    } else if (computedPdfHash !== normalizedPayload.pdfSha256) {
      steps.pdf_sha256 = buildStep(
        "pdf_sha256",
        "FAIL",
        `Mã băm PDF không khớp (gói: ${normalizedPayload.pdfSha256}, tệp thực tế: ${computedPdfHash}).`,
        { computedPdfHash, expectedPdfHash: normalizedPayload.pdfSha256 },
      );
    } else {
      steps.pdf_sha256 = buildStep(
        "pdf_sha256",
        "PASS",
        "Mã băm SHA-256 của tệp PDF khớp chính xác với payload.pdfSha256.",
        { computedPdfHash },
      );
    }
  } else {
    steps.pdf_sha256 = buildStep(
      "pdf_sha256",
      "SKIPPED",
      "Không đính kèm tệp PDF để đối chiếu (tùy chọn).",
    );
  }

  const orderedChecks = finalizeOrderedChecks(steps, "Bỏ qua.");

  const integrityInvalidKeys: VerificationStepKey[] = [
    "json_structure",
    "schema_limits",
    "trusted_config",
    "canonical_digest",
    "leaf_recomputation",
    "merkle_proof",
    "on_chain_root",
    "issuer_batch_match",
    "pdf_sha256",
  ];
  const hasIntegrityFail = orderedChecks.some(
    (c) => integrityInvalidKeys.includes(c.key) && c.status === "FAIL",
  );
  const hasRequiredRpcUnavailable = orderedChecks.some(
    (c) =>
      (c.key === "on_chain_root" ||
        c.key === "issuer_batch_match" ||
        c.key === "revocation") &&
      c.status === "UNAVAILABLE",
  );
  const revocationFailed =
    orderedChecks.find((c) => c.key === "revocation")?.status === "FAIL";
  const expiryFailed = orderedChecks.find((c) => c.key === "expiry")?.status === "FAIL";

  let status: VerifierStatus;
  let summary: string;

  if (hasIntegrityFail) {
    status = "INVALID";
    summary =
      "Chứng chỉ KHÔNG HỢP LỆ do sai cấu trúc, cấu hình tin cậy, bằng chứng mật mã, gốc Merkle on-chain hoặc tệp PDF.";
  } else if (hasRequiredRpcUnavailable) {
    status = "INCOMPLETE";
    summary =
      "KHÔNG ĐỦ DỮ LIỆU KẾT LUẬN (INCOMPLETE): không đọc được trạng thái bắt buộc từ EVM RPC. Không thể coi là VALID.";
  } else if (revocationFailed) {
    status = "REVOKED";
    summary = "Chứng chỉ đã bị đơn vị đào tạo THU HỒI trên Smart Contract.";
  } else if (expiryFailed) {
    status = "EXPIRED";
    summary = "Chứng chỉ hợp lệ về mặt mật mã nhưng đã QUÁ HẠN hiệu lực.";
  } else {
    status = "VALID";
    summary =
      "Chứng chỉ HỢP LỆ: toàn bộ bằng chứng JCS, Merkle Proof và trạng thái trên Smart Contract đều trùng khớp.";
  }

  const anchorSummary = trustedChain
    ? {
        chainId: trustedChain.chainId,
        registryAddress: trustedChain.registryAddress,
        rpcUrl: trustedChain.rpcUrl,
        merkleRoot: normalizedRoot,
        leaf: normalizedLeaf,
        publishedBy,
        publishedAt: onChainBatchAvailable ? publishedAt : null,
        revokedAt,
      }
    : {
        chainId: normalizedAnchor.chainId,
        registryAddress: normalizedAnchor.registryAddress,
        rpcUrl: "",
        merkleRoot: normalizedRoot,
        leaf: normalizedLeaf,
        publishedBy: null,
        publishedAt: null,
        revokedAt: null,
      };

  return {
    status,
    verdictGroup: verdictGroupFor(status),
    verifiedAt,
    summary,
    credential: credentialSummary,
    anchor: anchorSummary,
    checks: orderedChecks,
  };
}
