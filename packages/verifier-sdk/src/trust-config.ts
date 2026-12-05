import { normalizeAddress } from "@certchain/credential-core";
import type { TrustConfig, TrustedChainConfig } from "./types";

const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function parseTrustConfig(raw: unknown): TrustConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Cấu hình tin cậy phải là JSON object chứa trường trustedChains.");
  }
  const obj = raw as { trustedChains?: unknown };
  if (!Array.isArray(obj.trustedChains) || obj.trustedChains.length === 0) {
    throw new Error("Cấu hình tin cậy phải có mảng trustedChains không rỗng.");
  }

  const normalizedChains: TrustedChainConfig[] = obj.trustedChains.map((item, idx) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error(`trustedChains[${idx}] không phải object hợp lệ.`);
    }
    const entry = item as Record<string, unknown>;
    if (typeof entry.chainId !== "number" || !Number.isInteger(entry.chainId) || entry.chainId <= 0) {
      throw new Error(`trustedChains[${idx}].chainId phải là số nguyên dương.`);
    }
    if (typeof entry.registryAddress !== "string" || !ADDRESS_REGEX.test(entry.registryAddress.trim())) {
      throw new Error(`trustedChains[${idx}].registryAddress phải là địa chỉ EVM 0x 40 ký tự hex.`);
    }
    if (typeof entry.rpcUrl !== "string" || !isHttpUrl(entry.rpcUrl.trim())) {
      throw new Error(`trustedChains[${idx}].rpcUrl phải là URL http:// hoặc https:// hợp lệ.`);
    }
    if (
      entry.timeoutMs !== undefined &&
      (typeof entry.timeoutMs !== "number" || !Number.isInteger(entry.timeoutMs) || entry.timeoutMs <= 0)
    ) {
      throw new Error(`trustedChains[${idx}].timeoutMs phải là số nguyên dương.`);
    }

    return {
      chainId: entry.chainId,
      registryAddress: normalizeAddress(entry.registryAddress),
      rpcUrl: entry.rpcUrl.trim(),
      ...(typeof entry.label === "string" && entry.label.trim()
        ? { label: entry.label.trim() }
        : {}),
      ...(typeof entry.timeoutMs === "number" ? { timeoutMs: entry.timeoutMs } : {}),
    };
  });

  return { trustedChains: normalizedChains };
}

export function findTrustedChain(
  trustConfig: TrustConfig,
  chainId: number,
  registryAddress: string,
): TrustedChainConfig | null {
  const normalizedRegistry = normalizeAddress(registryAddress);
  return (
    trustConfig.trustedChains.find(
      (item) =>
        item.chainId === chainId && normalizeAddress(item.registryAddress) === normalizedRegistry,
    ) ?? null
  );
}
