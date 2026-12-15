import {
  DEFAULT_PAGE_SIZE,
  createInitialState,
  emptyPagination,
  type AppState,
  type AuditEvent,
  type Batch,
  type BatchEntry,
  type BatchStatus,
  type BatchSummary,
  type BlockchainTransaction,
  type Course,
  type Credential,
  type CredentialPackage,
  type HealthStatus,
  type IssuerWallet,
  type Learner,
  type Organization,
  type OrganizationStatus,
  type PaginatedList,
  type PaginationMeta,
  type PublicVerification,
  type PublishIntentResponse,
  type RevokeIntentResponse,
  type SessionUser,
  type UserRole,
  type VerificationReportResponse,
  type WalletAuthorizeResponse,
  type WalletRevokeResponse,
} from "../domain";
import { API_BASE_URL, ApiError, apiRequest, apiRequestDetailed } from "./apiClient";

const canReadAudit = (role: UserRole): boolean =>
  role === "SYSTEM_ADMIN" || role === "AUDITOR";

function buildQuery(params: Record<string, string | number | undefined>): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    const str = String(value).trim();
    if (!str) continue;
    sp.set(key, str);
  }
  const encoded = sp.toString();
  return encoded ? `?${encoded}` : "";
}

async function fetchPaginated<T>(
  path: string,
  params: Record<string, string | number | undefined>,
  fallbackPageSize = DEFAULT_PAGE_SIZE,
): Promise<PaginatedList<T>> {
  const page = typeof params.page === "number" && params.page > 0 ? params.page : 1;
  const pageSize =
    typeof params.pageSize === "number" && params.pageSize > 0 ? params.pageSize : fallbackPageSize;
  const { data, meta } = await apiRequestDetailed<T[]>(
    `${path}${buildQuery({ ...params, page, pageSize })}`,
  );
  const items = Array.isArray(data) ? data : [];
  const pagination: PaginationMeta = {
    page: typeof meta.page === "number" ? meta.page : page,
    pageSize: typeof meta.pageSize === "number" ? meta.pageSize : pageSize,
    total: typeof meta.total === "number" ? meta.total : items.length,
  };
  return { items, pagination };
}

export const getHealth = () =>
  apiRequest<HealthStatus>("/health", {
    skipUnauthorizedHandler: true,
  });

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

export const listIssuersPage = (params: { page?: number; pageSize?: number } = {}) =>
  fetchPaginated<Organization>("/issuers", { pageSize: 50, ...params }, 50);

export const listIssuers = async () => (await listIssuersPage({ page: 1, pageSize: 100 })).items;

export const listPublicIssuersPage = (params: { page?: number; pageSize?: number } = {}) =>
  fetchPaginated<Organization>("/public/issuers", { pageSize: 50, ...params }, 50);

export const listPublicIssuers = async () =>
  (await listPublicIssuersPage({ page: 1, pageSize: 50 })).items;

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

export const listIssuerWallets = (orgId: string) =>
  apiRequest<IssuerWallet[]>(`/issuers/${orgId}/wallets`);

export const authorizeIssuerWallet = (
  orgId: string,
  payload: { address: string; chainId?: number },
) =>
  apiRequest<WalletAuthorizeResponse>(`/issuers/${orgId}/wallets`, {
    method: "POST",
    body: payload,
  });

export const revokeIssuerWallet = (orgId: string, walletId: string) =>
  apiRequest<WalletRevokeResponse>(`/issuers/${orgId}/wallets/${walletId}/revoke`, {
    method: "POST",
  });

export const listCoursesPage = (params: { page?: number; pageSize?: number } = {}) =>
  fetchPaginated<Course>("/courses", { pageSize: 50, ...params }, 50);

export const listCourses = async () => (await listCoursesPage({ page: 1, pageSize: 50 })).items;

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

export const listLearnersPage = (
  params: { page?: number; pageSize?: number; search?: string } = {},
) => fetchPaginated<Learner>("/learners", params);

export const listLearners = async () => (await listLearnersPage()).items;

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

export const importLearners = (
  input: { csv: string } | { rows: Record<string, unknown>[] },
  asRawCsv = false,
) => {
  if (asRawCsv && "csv" in input) {
    return apiRequest<{ importedCount: number; sourceFormat: string; learnerIds: string[] }>(
      "/learners/import",
      {
        method: "POST",
        contentType: "text/csv",
        body: input.csv,
      },
    );
  }
  return apiRequest<{ importedCount: number; sourceFormat: string; learnerIds: string[] }>(
    "/learners/import",
    {
      method: "POST",
      body: input,
    },
  );
};

export const listBatchesPage = (
  params: { page?: number; pageSize?: number; status?: BatchStatus | ""; courseId?: string } = {},
) => fetchPaginated<BatchSummary>("/batches", params);

export const listBatches = async () => (await listBatchesPage()).items;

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

export const importBatchEntries = (
  batchId: string,
  input: { csv: string } | { rows: Record<string, unknown>[] },
  asRawCsv = false,
) => {
  if (asRawCsv && "csv" in input) {
    return apiRequest<{
      batch: BatchSummary;
      importedCount: number;
      createdLearnersCount: number;
      sourceFormat: string;
    }>(`/batches/${batchId}/entries/import`, {
      method: "POST",
      contentType: "text/csv",
      body: input.csv,
    });
  }
  return apiRequest<{
    batch: BatchSummary;
    importedCount: number;
    createdLearnersCount: number;
    sourceFormat: string;
  }>(`/batches/${batchId}/entries/import`, {
    method: "POST",
    body: input,
  });
};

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

export const createPublishIntent = (batchId: string, idempotencyKey = crypto.randomUUID()) =>
  apiRequest<PublishIntentResponse>(`/batches/${batchId}/publish-intent`, {
    method: "POST",
    idempotencyKey,
  });

export const listCredentialsPage = (
  params: {
    page?: number;
    pageSize?: number;
    status?: string;
    batchId?: string;
    learnerId?: string;
  } = {},
) => fetchPaginated<Credential>("/credentials", params);

export const listCredentials = async () => (await listCredentialsPage()).items;

export const listHolderCredentials = () =>
  apiRequest<Credential[]>("/holder/credentials");

export const getCredentialPackage = (id: string) =>
  apiRequest<CredentialPackage>(`/credentials/${id}/package`);

export const downloadCredentialPdf = async (
  idOrCode: string,
): Promise<{ blob: Blob; fileName: string; sha256: string | null }> => {
  const response = await fetch(`${API_BASE_URL}/credentials/${encodeURIComponent(idOrCode)}/pdf`, {
    method: "GET",
    credentials: "include",
  });
  if (!response.ok) {
    let message = `Không tải được tệp PDF (HTTP ${response.status}).`;
    let code = "HTTP_ERROR";
    try {
      const errBody = (await response.json()) as { error?: { code?: string; message?: string } };
      if (errBody.error?.message) message = errBody.error.message;
      if (errBody.error?.code) code = errBody.error.code;
    } catch {
      // ignore non-json error response
    }
    throw new ApiError(response.status, code, message);
  }

  const blob = await response.blob();
  const disposition = response.headers.get("content-disposition") ?? "";
  const match = disposition.match(/filename="?([^";]+)"?/i);
  const fileName = match?.[1] ?? `${idOrCode}.pdf`;
  const sha256 = response.headers.get("x-certchain-pdf-sha256");
  return { blob, fileName, sha256 };
};

export const revokeCredential = (id: string, reason: string) =>
  apiRequest<Credential>(`/credentials/${id}/revoke`, {
    method: "POST",
    body: { reason },
    idempotencyKey: crypto.randomUUID(),
  });

export const createRevokeIntent = (
  id: string,
  reason: string,
  idempotencyKey = crypto.randomUUID(),
) =>
  apiRequest<RevokeIntentResponse>(`/credentials/${id}/revoke-intent`, {
    method: "POST",
    body: { reason },
    idempotencyKey,
  });

export const submitChainTransaction = async (payload: {
  transactionId?: string;
  batchId?: string;
  credentialId?: string;
  txHash?: string;
  chainId: number;
  registryAddress: string;
  rejected?: boolean;
  failureReason?: string;
}): Promise<{ transaction: BlockchainTransaction; pending: boolean }> => {
  const { data, status } = await apiRequestDetailed<BlockchainTransaction>("/chain-submissions", {
    method: "POST",
    body: payload,
  });
  return {
    transaction: data,
    pending: status === 202 || data.status === "SUBMITTED",
  };
};

export const getChainTransaction = (transactionId: string) =>
  apiRequest<BlockchainTransaction>(`/chain-submissions/${transactionId}`);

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

export const listAuditPage = (
  params: { page?: number; pageSize?: number; aggregateType?: string; action?: string } = {},
) => fetchPaginated<AuditEvent>("/audit", params);

export const listAudit = async () => (await listAuditPage()).items;

export const verifyByCode = (code: string) =>
  apiRequest<PublicVerification>(`/public/credentials/${encodeURIComponent(code)}`);

export const verifyPackage = (
  pkg: CredentialPackage | Record<string, unknown>,
  pdfSha256?: string,
) =>
  apiRequest<VerificationReportResponse>("/verifications", {
    method: "POST",
    body: {
      package: pkg,
      ...(pdfSha256 ? { pdfSha256 } : {}),
    },
  });

export interface WorkspaceQueryParams {
  selectedOrgId?: string;
  batchesPage?: number;
  credentialsPage?: number;
  credentialsStatus?: string;
  learnersPage?: number;
  learnersSearch?: string;
  coursesPage?: number;
  auditPage?: number;
  auditAggregateType?: string;
}

export async function loadWorkspace(
  user: SessionUser | null,
  params: WorkspaceQueryParams = {},
): Promise<AppState> {
  const healthPromise = getHealth().catch(() => ({
    status: "ok",
    database: "up",
    mode: "OFF_CHAIN" as const,
  }));

  if (!user) {
    const [health, organizations] = await Promise.all([healthPromise, listPublicIssuers()]);
    return {
      ...createInitialState(),
      issuanceMode: health.mode,
      organizations,
    };
  }

  if (user.role === "HOLDER") {
    const [health, organizations, holderCredentials] = await Promise.all([
      healthPromise,
      listPublicIssuers(),
      listHolderCredentials(),
    ]);
    const baseState = createInitialState();
    return {
      ...baseState,
      issuanceMode: health.mode,
      organizations,
      credentials: holderCredentials,
      pagination: {
        ...baseState.pagination,
        credentials: {
          page: 1,
          pageSize: Math.max(holderCredentials.length, DEFAULT_PAGE_SIZE),
          total: holderCredentials.length,
        },
      },
    };
  }

  const [health, orgsRes, coursesRes, learnersRes, batchesRes, credentialsRes, auditRes] =
    await Promise.all([
      healthPromise,
      listIssuersPage({ page: 1, pageSize: 100 }),
      listCoursesPage({ page: params.coursesPage ?? 1, pageSize: 50 }),
      listLearnersPage({
        page: params.learnersPage ?? 1,
        pageSize: DEFAULT_PAGE_SIZE,
        search: params.learnersSearch,
      }),
      listBatchesPage({
        page: params.batchesPage ?? 1,
        pageSize: DEFAULT_PAGE_SIZE,
      }),
      listCredentialsPage({
        page: params.credentialsPage ?? 1,
        pageSize: DEFAULT_PAGE_SIZE,
        status:
          params.credentialsStatus && params.credentialsStatus !== "ALL"
            ? params.credentialsStatus
            : undefined,
      }),
      canReadAudit(user.role)
        ? listAuditPage({
            page: params.auditPage ?? 1,
            pageSize: DEFAULT_PAGE_SIZE,
            aggregateType:
              params.auditAggregateType && params.auditAggregateType !== "ALL"
                ? params.auditAggregateType
                : undefined,
          })
        : Promise.resolve({ items: [] as AuditEvent[], pagination: emptyPagination() }),
    ]);

  const organizations = orgsRes.items;
  const walletTargetOrgIds =
    user.role === "SYSTEM_ADMIN"
      ? organizations.map((org) => org.id)
      : [params.selectedOrgId || user.organizationId || organizations[0]?.id].filter(
          (id): id is string => Boolean(id),
        );

  const walletEntries = await Promise.all(
    walletTargetOrgIds.map(async (orgId) => {
      try {
        const wallets = await listIssuerWallets(orgId);
        return [orgId, wallets] as const;
      } catch {
        return [orgId, [] as IssuerWallet[]] as const;
      }
    }),
  );

  return {
    issuanceMode: health.mode,
    organizations,
    courses: coursesRes.items,
    learners: learnersRes.items,
    batches: batchesRes.items,
    credentials: credentialsRes.items,
    events: auditRes.items,
    walletsByOrgId: Object.fromEntries(walletEntries),
    pagination: {
      batches: batchesRes.pagination,
      credentials: credentialsRes.pagination,
      learners: learnersRes.pagination,
      courses: coursesRes.pagination,
      events: auditRes.pagination,
    },
  };
}
