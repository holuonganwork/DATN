export type OrganizationStatus = "PENDING" | "ACTIVE" | "SUSPENDED" | "REVOKED";
export type UserRole =
  | "SYSTEM_ADMIN"
  | "ISSUER_OPERATOR"
  | "ISSUER_APPROVER"
  | "AUDITOR"
  | "HOLDER";
export type CourseStatus = "ACTIVE" | "ARCHIVED";

export type BatchStatus =
  | "DRAFT"
  | "VALIDATED"
  | "APPROVED"
  | "FROZEN"
  | "PENDING_CHAIN"
  | "CONFIRMED"
  | "FAILED";

export type EntryValidationStatus = "PENDING" | "VALID" | "INVALID";
export type CredentialStatus = "PREPARED" | "ISSUED" | "REVOKED" | "SUPERSEDED";

export type VerifyResult =
  | "VALID"
  | "INVALID"
  | "REVOKED"
  | "SUPERSEDED"
  | "EXPIRED"
  | "INDETERMINATE"
  | "NOT_FOUND";

export type VerificationCheckStatus = "PASS" | "FAIL" | "UNAVAILABLE" | "SKIPPED";
export type CheckStatus = VerificationCheckStatus;
export type IssuanceMode = "OFF_CHAIN" | "MOCK" | "EVM";
export type BlockchainOperation = "PUBLISH_BATCH" | "REVOKE_CREDENTIAL";
export type BlockchainTxStatus =
  | "AWAITING_SIGNATURE"
  | "SUBMITTED"
  | "CONFIRMED"
  | "FAILED"
  | "UNKNOWN";

export interface HealthStatus {
  status: string;
  database: string;
  mode: IssuanceMode;
}

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
}

export interface PaginatedList<T> {
  items: T[];
  pagination: PaginationMeta;
}

export interface IssuerWallet {
  id: string;
  organizationId: string;
  chainId: number;
  address: string;
  status: "AUTHORIZED" | "REVOKED";
  authorizedById: string;
  authorizedAt: string;
  revokedAt: string | null;
  revocationReason: string | null;
}

export interface WalletAuthorizeResponse {
  wallet: IssuerWallet;
  onChainIntents: {
    chainId: number;
    registryAddress: string;
    issuerId: string;
    walletAddress: string;
    registerIssuerCalldata: string;
    authorizeWalletCalldata: string;
  };
}

export interface WalletRevokeResponse {
  wallet: IssuerWallet;
  onChainIntents: {
    chainId: number;
    registryAddress: string;
    issuerId: string;
    walletAddress: string;
    revokeWalletCalldata: string;
  };
}

export interface PublishIntentResponse {
  transactionId: string;
  batchId: string;
  chainId: number;
  registryAddress: string;
  issuerId: string;
  walletAddress: string;
  merkleRoot: string;
  calldata: string;
  idempotencyKey: string;
  status: string;
}

export interface RevokeIntentResponse {
  transactionId: string;
  credentialId: string;
  batchId: string;
  chainId: number;
  registryAddress: string;
  issuerId: string;
  walletAddress: string;
  leaf: string;
  proof: string[];
  calldata: string;
  idempotencyKey: string;
  status: string;
}

export interface BlockchainTransaction {
  id: string;
  operation: BlockchainOperation;
  chainId: number;
  registryAddress: string;
  organizationId: string;
  batchId: string | null;
  credentialId: string | null;
  walletAddress: string;
  txHash: string | null;
  status: BlockchainTxStatus;
  blockNumber: number | null;
  failureCode: string | null;
  failureMessage: string | null;
  confirmedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ImportRowError {
  row: number;
  subjectRef?: string;
  errors: string[];
}

export interface WalletConnectionState {
  available: boolean;
  connected: boolean;
  address: string | null;
  chainId: number | null;
  isConnecting: boolean;
  error: string | null;
}

export interface AppPaginationState {
  batches: PaginationMeta;
  credentials: PaginationMeta;
  learners: PaginationMeta;
  courses: PaginationMeta;
  events: PaginationMeta;
}

export type PublicPage = "home" | "verifier" | "directory" | "standards";
export type ConsolePage =
  | "overview"
  | "batches"
  | "credentials"
  | "catalog"
  | "admin"
  | "events"
  | "holder";
export type VerifierMode = "lookup" | "inspector";
export type IssuerSubTab = "batches" | "credentials" | "catalog";

export interface NoticeBanner {
  id: number;
  tone: "success" | "warning" | "danger";
  message: string;
}

export interface TrustedChain {
  chainId: number;
  name: string;
  registryAddress: string;
  rpcUrl: string;
  explorerLabel: string;
}

export interface SessionOrganization {
  id: string;
  code: string;
  displayName: string;
  status: OrganizationStatus;
}

export interface SessionUser {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  organizationId: string | null;
  learnerId?: string | null;
  organization: SessionOrganization | null;
}

export interface Organization {
  id: string;
  code: string;
  legalName: string;
  displayName: string;
  verificationRef: string | null;
  status: OrganizationStatus;
  createdAt: string;
  updatedAt: string;
}

export interface Course {
  id: string;
  organizationId: string;
  code: string;
  name: string;
  version: string;
  durationHours: number;
  gradingRule: string;
  description: string | null;
  status: CourseStatus;
  createdAt: string;
  updatedAt: string;
}

export interface Learner {
  id: string;
  organizationId: string;
  subjectRef: string;
  displayName: string;
  cohort: string | null;
  contactRef: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CredentialPayload {
  credentialId: string;
  issuerId: string;
  holder: string;
  courseId: string;
  courseName: string;
  result: string;
  issuedAt: string;
  expiresAt: string | null;
  nonce: string;
  pdfSha256: string | null;
}

export interface CredentialAnchor {
  chainId: number;
  registryAddress: string;
  batchId: string;
  issuerId: string;
}

export interface CredentialProof {
  leaf: string;
  path: string[];
  root: string;
}

export interface CredentialPackage {
  payload: CredentialPayload;
  anchor: CredentialAnchor;
  proof: CredentialProof;
}

export interface BatchEntry {
  id: string;
  batchId: string;
  learnerId: string;
  credentialId: string;
  subjectRef: string;
  holderName: string;
  courseName: string;
  result: string;
  issuedAt: string;
  expiresAt: string | null;
  nonce: string;
  pdfFileName: string | null;
  pdfSha256: string | null;
  validationStatus: EntryValidationStatus;
  validationErrors: string[];
  payloadDigest: string | null;
  leaf: string | null;
  proofPath: string[];
}

export interface Batch {
  id: string;
  code: string;
  organizationId: string;
  courseId: string;
  title: string;
  status: BatchStatus;
  chainId: number;
  registryAddress: string;
  merkleRoot: string | null;
  inputDigest: string | null;
  entryCount: number;
  issuanceRef: string | null;
  failureCode: string | null;
  createdById: string;
  approvedById: string | null;
  frozenAt: string | null;
  confirmedAt: string | null;
  reissueOfCredentialId: string | null;
  createdAt: string;
  updatedAt: string;
  entries: BatchEntry[];
}

export type BatchSummary = Omit<Batch, "entries"> & {
  entries?: BatchEntry[];
};

export interface Credential {
  id: string;
  code: string;
  organizationId: string;
  batchId: string;
  batchEntryId: string;
  learnerId: string;
  subjectRef: string;
  holder: string;
  courseId: string;
  courseCode: string;
  course: string;
  score: string;
  issuedAt: string;
  expiresAt: string | null;
  nonce: string;
  pdfFileName: string | null;
  pdfSha256: string | null;
  payloadDigest: string;
  leaf: string;
  proofPath: string[];
  merkleRoot: string;
  chainId: number;
  registryAddress: string;
  issuanceRef: string | null;
  status: CredentialStatus;
  revokedAt: string | null;
  revokedReason: string | null;
  reissuedFromId: string | null;
  reissuedToId: string | null;
}

export interface AuditEvent {
  id: string;
  action: string;
  actorRole: UserRole | null;
  actorName: string | null;
  organizationId: string | null;
  aggregateType: string;
  aggregateId: string;
  correlationId: string;
  detail: string;
  metadataRedacted: Record<string, unknown>;
  time: string;
}

export interface VerificationCheck {
  name?: string;
  key: string;
  label: string;
  status: CheckStatus;
  detail: string;
}

export interface PublicCredentialSummary {
  id: string;
  code: string;
  holder: string;
  courseName: string;
  courseCode: string;
  result: string;
  issuedAt: string;
  expiresAt: string | null;
  status: CredentialStatus;
  revokedAt: string | null;
  revokedReason: string | null;
  reissuedFromId: string | null;
  reissuedToCode: string | null;
  organization: {
    id: string;
    code: string;
    displayName: string;
  };
}

export interface VerificationReportResponse {
  result: VerifyResult;
  checks: VerificationCheck[];
  credentialId: string | null;
  credentialCode: string | null;
  issuerId: string | null;
  batchId: string | null;
  verifiedAt: string;
}

export interface PublicVerification {
  credential: PublicCredentialSummary;
  package: CredentialPackage;
  verification: VerificationReportResponse;
}

export interface VerificationReport {
  result: VerifyResult;
  checks: VerificationCheck[];
  verifiedAt: string;
  credential?: PublicCredentialSummary;
}

export interface AppState {
  issuanceMode: IssuanceMode;
  organizations: Organization[];
  courses: Course[];
  learners: Learner[];
  batches: BatchSummary[];
  credentials: Credential[];
  events: AuditEvent[];
  walletsByOrgId: Record<string, IssuerWallet[]>;
  pagination: AppPaginationState;
}

export type RunAction = <T>(
  action: () => Promise<T>,
  successMessage: string | ((result: T) => string),
) => Promise<T | null>;
