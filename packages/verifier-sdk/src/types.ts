import type { BlockchainStateReader } from "@certchain/blockchain";

export interface TrustedChainConfig {
  chainId: number;
  registryAddress: string;
  rpcUrl: string;
  label?: string;
  timeoutMs?: number;
}

export interface TrustConfig {
  trustedChains: TrustedChainConfig[];
}

export type StepCheckStatus = "PASS" | "FAIL" | "UNAVAILABLE" | "SKIPPED";

export type VerifierStatus = "VALID" | "INVALID" | "REVOKED" | "EXPIRED" | "INCOMPLETE";

export type VerdictGroup = "VALID" | "INVALID" | "INCOMPLETE";

export type VerificationStepKey =
  | "json_structure"
  | "schema_limits"
  | "trusted_config"
  | "canonical_digest"
  | "leaf_recomputation"
  | "merkle_proof"
  | "on_chain_root"
  | "issuer_batch_match"
  | "expiry"
  | "revocation"
  | "pdf_sha256";

export interface VerificationStepResult {
  step: number;
  key: VerificationStepKey;
  label: string;
  status: StepCheckStatus;
  detail: string;
  metadata?: Record<string, unknown>;
}

export interface VerifiedCredentialSummary {
  credentialId: string;
  issuerId: string;
  batchId: string;
  holder: string;
  courseId: string;
  courseName: string;
  result: string;
  issuedAt: string;
  expiresAt: string | null;
  pdfSha256: string | null;
}

export interface VerifiedAnchorSummary {
  chainId: number;
  registryAddress: string;
  rpcUrl: string;
  merkleRoot: string;
  leaf: string;
  publishedBy: string | null;
  publishedAt: string | null;
  revokedAt: string | null;
}

export interface VerificationResult {
  status: VerifierStatus;
  verdictGroup: VerdictGroup;
  verifiedAt: string;
  summary: string;
  credential: VerifiedCredentialSummary | null;
  anchor: VerifiedAnchorSummary | null;
  checks: VerificationStepResult[];
}

export interface VerifyCredentialOptions {
  packageInput: string | unknown;
  trustConfig: TrustConfig;
  pdfBytes?: Uint8Array;
  now?: Date;
  maxPackageBytes?: number;
  gatewayFactory?: (chain: TrustedChainConfig) => BlockchainStateReader;
}
