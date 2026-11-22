export type OrganizationStatus = "PENDING" | "ACTIVE" | "SUSPENDED" | "REVOKED";
export type UserRole = "SYSTEM_ADMIN" | "ISSUER_OPERATOR" | "ISSUER_APPROVER" | "AUDITOR";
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

export type CheckStatus = "PASS" | "FAIL" | "UNAVAILABLE" | "SKIPPED";

export type PublicPage = "home" | "verifier" | "directory" | "standards";
export type ConsolePage = "overview" | "batches" | "credentials" | "catalog" | "admin" | "events";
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
  organizations: Organization[];
  courses: Course[];
  learners: Learner[];
  batches: Batch[];
  credentials: Credential[];
  events: AuditEvent[];
}

export type RunAction = <T>(
  action: () => Promise<T>,
  successMessage: string | ((result: T) => string),
) => Promise<T | null>;
