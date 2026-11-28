import {
  createInitialState,
  type AppState,
  type AuditEvent,
  type Batch,
  type BatchSummary,
  type Course,
  type Credential,
  type CredentialPackage,
  type Learner,
  type Organization,
  type OrganizationStatus,
  type PublicVerification,
  type SessionUser,
  type UserRole,
  type VerificationReportResponse,
} from "../domain";
import { apiRequest } from "./apiClient";

// shortcut: 1 trang tối đa 100 bản ghi, đủ cho quy mô demo
const LIST = "page=1&pageSize=100";

const canReadAudit = (role: UserRole): boolean =>
  role === "SYSTEM_ADMIN" || role === "AUDITOR";

export const login = (payload: { email: string; password: string }) =>
  apiRequest<{ accessToken: string; user: SessionUser }>("/auth/login", {
    method: "POST",
    body: payload,
    skipUnauthorizedHandler: true,
  });

export const getMe = () =>
  apiRequest<SessionUser>("/auth/me", {
    skipUnauthorizedHandler: true,
  });

export const logout = () =>
  apiRequest<{ loggedOut: boolean }>("/auth/logout", {
    method: "POST",
    skipUnauthorizedHandler: true,
  });

export const listIssuers = () => apiRequest<Organization[]>(`/issuers?${LIST}`);

export const listPublicIssuers = () => apiRequest<Organization[]>(`/public/issuers?${LIST}`);

export const createIssuer = (dto: {
  code: string;
  legalName: string;
  displayName: string;
  verificationRef?: string;
}) => {
  const verificationRef = dto.verificationRef?.trim();
  return apiRequest<Organization>("/issuers", {
    method: "POST",
    body: {
      code: dto.code,
      legalName: dto.legalName,
      displayName: dto.displayName,
      ...(verificationRef ? { verificationRef } : {}),
    },
  });
};

export const updateIssuerStatus = (id: string, status: OrganizationStatus) =>
  apiRequest<Organization>(`/issuers/${id}/status`, {
    method: "PATCH",
    body: { status },
  });

export const listCourses = () => apiRequest<Course[]>(`/courses?${LIST}`);

export const createCourse = (dto: {
  code: string;
  name: string;
  version: string;
  durationHours: number;
  gradingRule: string;
  organizationId: string;
}) =>
  apiRequest<Course>("/courses", {
    method: "POST",
    body: dto,
  });

export const listLearners = () => apiRequest<Learner[]>(`/learners?${LIST}`);

export const createLearner = (dto: {
  subjectRef: string;
  displayName: string;
  cohort?: string;
  organizationId: string;
}) => {
  const cohort = dto.cohort?.trim();
  return apiRequest<Learner>("/learners", {
    method: "POST",
    body: {
      subjectRef: dto.subjectRef,
      displayName: dto.displayName,
      organizationId: dto.organizationId,
      ...(cohort ? { cohort } : {}),
    },
  });
};

export const listBatches = () => apiRequest<BatchSummary[]>(`/batches?${LIST}`);

export const getBatch = (id: string) => apiRequest<Batch>(`/batches/${id}`);

export const createBatch = (dto: {
  courseId: string;
  title: string;
  organizationId: string;
}) =>
  apiRequest<Batch>("/batches", {
    method: "POST",
    body: dto,
  });

export const addBatchEntry = (
  batchId: string,
  dto: {
    learnerId: string;
    result: string;
    issuedAt: string;
    expiresAt?: string | null;
  },
) =>
  apiRequest<Batch>(`/batches/${batchId}/entries`, {
    method: "POST",
    body: {
      learnerId: dto.learnerId,
      result: dto.result,
      issuedAt: dto.issuedAt,
      ...(dto.expiresAt ? { expiresAt: dto.expiresAt } : {}),
    },
  });

export const removeBatchEntry = (batchId: string, entryId: string) =>
  apiRequest<Batch>(`/batches/${batchId}/entries/${entryId}`, {
    method: "DELETE",
  });

export const validateBatch = (batchId: string) =>
  apiRequest<Batch>(`/batches/${batchId}/validate`, { method: "POST" });

export const approveBatch = (batchId: string) =>
  apiRequest<Batch>(`/batches/${batchId}/approve`, { method: "POST" });

export const freezeBatch = (batchId: string) =>
  apiRequest<Batch>(`/batches/${batchId}/freeze`, { method: "POST" });

export const publishBatch = (batchId: string) =>
  apiRequest<Batch>(`/batches/${batchId}/publish`, {
    method: "POST",
    idempotencyKey: crypto.randomUUID(),
  });

export const listCredentials = () => apiRequest<Credential[]>(`/credentials?${LIST}`);

export const getCredentialPackage = (id: string) =>
  apiRequest<CredentialPackage>(`/credentials/${id}/package`);

export const revokeCredential = (id: string, reason: string) =>
  apiRequest<Credential>(`/credentials/${id}/revoke`, {
    method: "POST",
    body: { reason },
    idempotencyKey: crypto.randomUUID(),
  });

export const reissueCredential = (
  id: string,
  dto: {
    holderName?: string;
    result: string;
    expiresAt?: string | null;
    reason: string;
  },
) => {
  const holderName = dto.holderName?.trim();
  return apiRequest<Credential>(`/credentials/${id}/reissue`, {
    method: "POST",
    body: {
      result: dto.result,
      reason: dto.reason,
      expiresAt: dto.expiresAt ?? null,
      ...(holderName ? { holderName } : {}),
    },
    idempotencyKey: crypto.randomUUID(),
  });
};

export const listAudit = () => apiRequest<AuditEvent[]>(`/audit?${LIST}`);

export const verifyByCode = (code: string) =>
  apiRequest<PublicVerification>(`/public/credentials/${encodeURIComponent(code)}`);

export const verifyPackage = (pkg: CredentialPackage | Record<string, unknown>) =>
  apiRequest<VerificationReportResponse>("/verifications", {
    method: "POST",
    body: { package: pkg },
  });

export async function loadWorkspace(user: SessionUser | null): Promise<AppState> {
  if (!user) {
    const organizations = await listPublicIssuers();
    return {
      ...createInitialState(),
      organizations,
    };
  }

  const [organizations, courses, learners, batchSummaries, credentials, events] =
    await Promise.all([
      listIssuers(),
      listCourses(),
      listLearners(),
      listBatches(),
      listCredentials(),
      canReadAudit(user.role) ? listAudit() : Promise.resolve([]),
    ]);

  // shortcut: N+1 fetch chi tiết để có mảng entries cho từng batch, phù hợp quy mô demo
  const batches = await Promise.all(batchSummaries.map((item) => getBatch(item.id)));

  return {
    organizations,
    courses,
    learners,
    batches,
    credentials,
    events,
  };
}
