import type { CredentialPackage } from "./types";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readNonEmptyString(obj: Record<string, unknown>, field: string): string | null {
  const value = obj[field];
  if (typeof value !== "string" || !value.trim()) {
    return null;
  }
  return value;
}

export function validateCredentialPackage(
  raw: unknown,
): { ok: true; value: CredentialPackage } | { ok: false; error: string } {
  if (!isPlainRecord(raw)) {
    return { ok: false, error: "Gói chứng chỉ phải là một JSON object hợp lệ." };
  }

  const rawPayload = raw.payload;
  const rawAnchor = raw.anchor;
  const rawProof = raw.proof;

  if (!isPlainRecord(rawPayload) || !isPlainRecord(rawAnchor) || !isPlainRecord(rawProof)) {
    return {
      ok: false,
      error: "Cấu trúc JSON thiếu hoặc sai kiểu object cho payload, anchor hoặc proof.",
    };
  }

  const requiredPayloadStrings = [
    "credentialId",
    "issuerId",
    "holder",
    "courseId",
    "courseName",
    "result",
    "issuedAt",
    "nonce",
  ] as const;

  for (const field of requiredPayloadStrings) {
    if (readNonEmptyString(rawPayload, field) === null) {
      return {
        ok: false,
        error: `Trường payload.${field} bắt buộc là chuỗi ký tự hợp lệ (không được là object/số/rỗng).`,
      };
    }
  }

  if (rawPayload.expiresAt !== null && typeof rawPayload.expiresAt !== "string") {
    return {
      ok: false,
      error: "Trường payload.expiresAt phải là chuỗi ISO date hoặc null.",
    };
  }

  if (rawPayload.pdfSha256 !== null && typeof rawPayload.pdfSha256 !== "string") {
    return {
      ok: false,
      error: "Trường payload.pdfSha256 phải là chuỗi hex hoặc null.",
    };
  }

  if (
    typeof rawAnchor.chainId !== "number" ||
    !Number.isInteger(rawAnchor.chainId) ||
    rawAnchor.chainId <= 0
  ) {
    return {
      ok: false,
      error: "Trường anchor.chainId phải là số nguyên dương.",
    };
  }

  for (const field of ["registryAddress", "batchId", "issuerId"] as const) {
    if (readNonEmptyString(rawAnchor, field) === null) {
      return {
        ok: false,
        error: `Trường anchor.${field} bắt buộc là chuỗi ký tự hợp lệ.`,
      };
    }
  }

  if (readNonEmptyString(rawProof, "leaf") === null) {
    return { ok: false, error: "Trường proof.leaf bắt buộc là chuỗi hex hợp lệ." };
  }
  if (readNonEmptyString(rawProof, "root") === null) {
    return { ok: false, error: "Trường proof.root bắt buộc là chuỗi hex hợp lệ." };
  }
  if (!Array.isArray(rawProof.path) || !rawProof.path.every((item) => typeof item === "string")) {
    return { ok: false, error: "Trường proof.path bắt buộc là mảng chuỗi hex." };
  }

  return {
    ok: true,
    value: {
      payload: {
        credentialId: rawPayload.credentialId as string,
        issuerId: rawPayload.issuerId as string,
        holder: rawPayload.holder as string,
        courseId: rawPayload.courseId as string,
        courseName: rawPayload.courseName as string,
        result: rawPayload.result as string,
        issuedAt: rawPayload.issuedAt as string,
        expiresAt: rawPayload.expiresAt as string | null,
        nonce: rawPayload.nonce as string,
        pdfSha256: rawPayload.pdfSha256 as string | null,
      },
      anchor: {
        chainId: rawAnchor.chainId,
        registryAddress: rawAnchor.registryAddress as string,
        batchId: rawAnchor.batchId as string,
        issuerId: rawAnchor.issuerId as string,
      },
      proof: {
        leaf: rawProof.leaf as string,
        path: rawProof.path as string[],
        root: rawProof.root as string,
      },
    },
  };
}
