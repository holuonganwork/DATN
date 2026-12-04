import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
  useMatch,
  useNavigate,
} from "react-router-dom";
import { ConsoleSidebar } from "./components/layout/ConsoleSidebar";
import { ConsoleTopbar } from "./components/layout/ConsoleTopbar";
import { PublicFooter } from "./components/layout/PublicFooter";
import { PublicHeader } from "./components/layout/PublicHeader";
import { CredentialDetailModal } from "./components/modals/CredentialDetailModal";
import { ReissueCredentialModal } from "./components/modals/ReissueCredentialModal";
import { RevokeCredentialModal } from "./components/modals/RevokeCredentialModal";
import { BrandLogo } from "./components/ui/BrandLogo";
import { ToastViewport } from "./components/ui/ToastViewport";
import {
  canAccessConsolePage,
  CONSOLE_ROUTES,
  createInitialState,
  getDefaultConsoleRoute,
  LOGIN_ROUTE,
  PUBLIC_ROUTES,
  resolveConsolePage,
  resolvePostLoginRoute,
  resolvePublicPage,
  roleLabels,
  sanitizeConsoleRedirect,
  TRUSTED_CHAINS,
  validateCredentialPackage,
  verifyCodeRoute,
  type AppState,
  type BatchEntry,
  type BatchSummary,
  type BlockchainTransaction,
  type ConsolePage,
  type Credential,
  type CredentialPackage,
  type NoticeBanner,
  type PublicPage,
  type RunAction,
  type SessionUser,
  type VerificationReport,
  type VerifierMode,
  type WalletConnectionState,
} from "./domain";
import { SystemAdminPortal } from "./features/admin/SystemAdminPortal";
import { AuditTrailPortal } from "./features/audit/AuditTrailPortal";
import { IssuerPortal } from "./features/issuer/IssuerPortal";
import { LoginPage } from "./pages/auth/LoginPage";
import { ConsoleOverviewView } from "./pages/console/ConsoleOverviewPage";
import { PublicDirectoryView } from "./pages/public/PublicDirectoryPage";
import { PublicHomeView } from "./pages/public/PublicHomePage";
import { PublicStandardsView } from "./pages/public/PublicStandardsPage";
import { PublicVerifierView } from "./pages/public/PublicVerifierPage";
import {
  ApiError,
  buildVerifyUrl,
  computeFileSha256Hex,
  connectWallet,
  copyTextToClipboard,
  createPublishIntent,
  createRevokeIntent,
  downloadCredentialPackageJson,
  getBatch,
  getChainTransaction,
  getCredentialPackage,
  getMe,
  getWalletSnapshot,
  isWalletUserRejectedError,
  loadWorkspace,
  login,
  logout,
  reissueCredential,
  revokeCredential,
  sendWalletTransaction,
  setUnauthorizedHandler,
  shortHash,
  submitChainTransaction,
  subscribeWalletEvents,
  switchWalletChain,
  verifyByCode,
  verifyPackage,
  type WorkspaceQueryParams,
} from "./services";

const CHAIN_POLL_INTERVAL_MS = 500;
const CHAIN_POLL_MAX_ATTEMPTS = 12;

export function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const verifyCodeMatch = useMatch("/verify/:code");
  const routeVerifyCode = verifyCodeMatch?.params.code
    ? decodeURIComponent(verifyCodeMatch.params.code).trim().toUpperCase()
    : null;
  const isVerifyRoute =
    location.pathname === PUBLIC_ROUTES.verifier ||
    location.pathname.startsWith(`${PUBLIC_ROUTES.verifier}/`);
  const publicPage = resolvePublicPage(location.pathname);
  const consolePage = resolveConsolePage(location.pathname);
  const redirectTarget = sanitizeConsoleRedirect(
    new URLSearchParams(location.search).get("redirect"),
  );

  const [state, setState] = useState<AppState>(() => createInitialState());
  const [session, setSession] = useState<SessionUser | null>(null);
  const [isAuthChecking, setIsAuthChecking] = useState<boolean>(true);
  const [isLoggingIn, setIsLoggingIn] = useState<boolean>(false);
  const [isLoggingOut, setIsLoggingOut] = useState<boolean>(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const [selectedOrgId, setSelectedOrgId] = useState<string>("");
  const [selectedBatchId, setSelectedBatchId] = useState<string>("");
  const [selectedBatchEntries, setSelectedBatchEntries] = useState<BatchEntry[]>([]);
  const [isLoadingBatchEntries, setIsLoadingBatchEntries] = useState<boolean>(false);

  const [batchesPage, setBatchesPage] = useState<number>(1);
  const [credentialsPage, setCredentialsPage] = useState<number>(1);
  const [credStatusFilter, setCredStatusFilter] = useState<string>("ALL");
  const [learnersPage, setLearnersPage] = useState<number>(1);
  const [learnerSearch, setLearnerSearch] = useState<string>("");
  const [auditPage, setAuditPage] = useState<number>(1);
  const [auditCategoryFilter, setAuditCategoryFilter] = useState<string>("ALL");

  const [wallet, setWallet] = useState<WalletConnectionState>({
    available: false,
    connected: false,
    address: null,
    chainId: null,
    isConnecting: false,
    error: null,
  });

  const [publishTxState, setPublishTxState] = useState<BlockchainTransaction | null>(null);
  const [publishTxError, setPublishTxError] = useState<string | null>(null);
  const [isPublishingOnChain, setIsPublishingOnChain] = useState<boolean>(false);

  const [notice, setNotice] = useState<NoticeBanner | null>(null);
  const [noticeHovered, setNoticeHovered] = useState<boolean>(false);
  const noticeTimerMetaRef = useRef<{ id: number; remainingMs: number }>({
    id: 0,
    remainingMs: 4000,
  });
  const inspectorTimerRef = useRef<number | null>(null);
  const verifySeqRef = useRef<number>(0);
  const batchDetailSeqRef = useRef<number>(0);
  const lastRouteCodeRef = useRef<string | null>(null);
  const pathnameRef = useRef<string>(location.pathname);
  pathnameRef.current = location.pathname;
  const [headerQuickCode, setHeaderQuickCode] = useState<string>("");

  const [verifierMode, setVerifierMode] = useState<VerifierMode>("lookup");
  const [lookupCode, setLookupCode] = useState<string>("");
  const [activePackage, setActivePackage] = useState<CredentialPackage | null>(null);
  const [inspectorJsonText, setInspectorJsonText] = useState<string>("");
  const [jsonParseError, setJsonParseError] = useState<string | null>(null);
  const [inspectorDirty, setInspectorDirty] = useState<boolean>(false);
  const [isVerifying, setIsVerifying] = useState<boolean>(false);
  const [verificationError, setVerificationError] = useState<string | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [uploadedFileHash, setUploadedFileHash] = useState<string | undefined>(undefined);
  const [verificationReport, setVerificationReport] = useState<VerificationReport | null>(null);

  const [detailCredentialId, setDetailCredentialId] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<Credential | null>(null);
  const [revokeReasonText, setRevokeReasonText] = useState<string>("");
  const [isRevoking, setIsRevoking] = useState<boolean>(false);
  const [revokeTxState, setRevokeTxState] = useState<BlockchainTransaction | null>(null);
  const [revokeTxError, setRevokeTxError] = useState<string | null>(null);
  const [reissueTarget, setReissueTarget] = useState<Credential | null>(null);
  const [reissueName, setReissueName] = useState<string>("");
  const [reissueResultText, setReissueResultText] = useState<string>("");
  const [reissueExpiresAt, setReissueExpiresAt] = useState<string>("");
  const [reissueReason, setReissueReason] = useState<string>("");

  function showNotice(tone: NoticeBanner["tone"], message: string) {
    setNoticeHovered(false);
    setNotice((prev) => ({
      id: Math.max(Date.now(), (prev?.id ?? 0) + 1),
      tone,
      message,
    }));
  }

  function navigatePublic(page: PublicPage) {
    navigate(PUBLIC_ROUTES[page]);
  }

  function navigateConsole(page: ConsolePage) {
    navigate(CONSOLE_ROUTES[page]);
  }

  function openAuthGate(redirectPath?: string) {
    setAuthError(null);
    navigate(
      redirectPath ? `${LOGIN_ROUTE}?redirect=${encodeURIComponent(redirectPath)}` : LOGIN_ROUTE,
    );
  }

  function openPortal() {
    if (session) {
      navigate(getDefaultConsoleRoute(session.role));
      return;
    }
    openAuthGate();
  }

  async function refreshWorkspace(
    targetUser: SessionUser | null = session,
    overrides: WorkspaceQueryParams = {},
  ): Promise<void> {
    try {
      const nextState = await loadWorkspace(targetUser, {
        selectedOrgId: overrides.selectedOrgId ?? (selectedOrgId || undefined),
        batchesPage: overrides.batchesPage ?? batchesPage,
        credentialsPage: overrides.credentialsPage ?? credentialsPage,
        credentialsStatus: overrides.credentialsStatus ?? credStatusFilter,
        learnersPage: overrides.learnersPage ?? learnersPage,
        learnersSearch: overrides.learnersSearch ?? learnerSearch,
        auditPage: overrides.auditPage ?? auditPage,
        auditAggregateType: overrides.auditAggregateType ?? auditCategoryFilter,
      });
      setState(nextState);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Không thể tải dữ liệu từ Backend API.";
      showNotice("danger", message);
    }
  }

  async function loadSelectedBatchDetails(batchId: string): Promise<void> {
    if (!batchId || !session) {
      setSelectedBatchEntries([]);
      setIsLoadingBatchEntries(false);
      return;
    }
    const seq = ++batchDetailSeqRef.current;
    setIsLoadingBatchEntries(true);
    try {
      const batchDetail = await getBatch(batchId);
      if (seq !== batchDetailSeqRef.current) return;
      setSelectedBatchEntries(Array.isArray(batchDetail.entries) ? batchDetail.entries : []);
    } catch (error) {
      if (seq !== batchDetailSeqRef.current) return;
      setSelectedBatchEntries([]);
      const message =
        error instanceof Error ? error.message : "Không thể tải chi tiết hồ sơ trong lô.";
      showNotice("danger", message);
    } finally {
      if (seq === batchDetailSeqRef.current) {
        setIsLoadingBatchEntries(false);
      }
    }
  }

  async function syncWalletSnapshot(): Promise<void> {
    const snapshot = await getWalletSnapshot();
    setWallet((prev) => ({
      ...prev,
      available: snapshot.available,
      connected: Boolean(snapshot.address),
      address: snapshot.address,
      chainId: snapshot.chainId,
    }));
  }

  async function handleConnectWallet(): Promise<string | null> {
    setWallet((prev) => ({ ...prev, isConnecting: true, error: null }));
    try {
      const connected = await connectWallet();
      setWallet({
        available: true,
        connected: true,
        address: connected.address,
        chainId: connected.chainId,
        isConnecting: false,
        error: null,
      });
      showNotice("success", `Đã kết nối ví ${shortHash(connected.address, 6, 4)}.`);
      return connected.address;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Không thể kết nối ví EVM.";
      setWallet((prev) => ({ ...prev, isConnecting: false, error: message }));
      showNotice("danger", message);
      return null;
    }
  }

  async function handleSwitchWalletChain(targetChainId: number): Promise<void> {
    try {
      await switchWalletChain(targetChainId);
      await syncWalletSnapshot();
      showNotice("success", `Đã chuyển ví sang Chain ID ${targetChainId}.`);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : `Không thể chuyển sang Chain ID ${targetChainId}.`;
      showNotice("danger", message);
    }
  }

  useEffect(() => {
    void syncWalletSnapshot();
    const unsubscribe = subscribeWalletEvents({
      onAccountsChanged: (accounts) => {
        setWallet((prev) => ({
          ...prev,
          available: true,
          connected: accounts.length > 0,
          address: accounts[0] ?? null,
          error: null,
        }));
      },
      onChainChanged: (chainId) => {
        setWallet((prev) => ({
          ...prev,
          available: true,
          chainId,
          error: null,
        }));
      },
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    let active = true;

    setUnauthorizedHandler(() => {
      if (!active) return;
      setSession(null);
      setLogoutError(null);
      setSelectedOrgId("");
      setSelectedBatchId("");
      setSelectedBatchEntries([]);
      void refreshWorkspace(null);
      showNotice("warning", "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");
      const currentPath = pathnameRef.current;
      if (currentPath.startsWith("/console")) {
        navigate(`${LOGIN_ROUTE}?redirect=${encodeURIComponent(currentPath)}`, { replace: true });
      }
    });

    async function bootstrapAuth() {
      try {
        const me = await getMe();
        if (!active) return;
        setSession(me);
        setSelectedOrgId(me.organizationId ?? "");
        await refreshWorkspace(me, { selectedOrgId: me.organizationId ?? undefined });
      } catch {
        if (!active) return;
        setSession(null);
        await refreshWorkspace(null);
      } finally {
        if (active) {
          setIsAuthChecking(false);
        }
      }
    }

    void bootstrapAuth();

    return () => {
      active = false;
      setUnauthorizedHandler(null);
      if (inspectorTimerRef.current !== null) {
        window.clearTimeout(inspectorTimerRef.current);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!isVerifyRoute) {
      lastRouteCodeRef.current = null;
      return;
    }
    if (routeVerifyCode) {
      if (lastRouteCodeRef.current !== routeVerifyCode) {
        lastRouteCodeRef.current = routeVerifyCode;
        void handleCodeSearch(routeVerifyCode);
      }
      return;
    }
    if (lastRouteCodeRef.current !== null) {
      lastRouteCodeRef.current = null;
      void handleCodeSearch("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isVerifyRoute, routeVerifyCode]);

  useEffect(() => {
    if (!notice) {
      return;
    }
    if (noticeTimerMetaRef.current.id !== notice.id) {
      noticeTimerMetaRef.current = { id: notice.id, remainingMs: 4000 };
    }
    if (noticeHovered) {
      return;
    }

    const activeId = notice.id;
    const startedAt = Date.now();
    const timer = window.setTimeout(() => {
      setNotice((current) => (current?.id === activeId ? null : current));
      setNoticeHovered(false);
    }, noticeTimerMetaRef.current.remainingMs);

    return () => {
      window.clearTimeout(timer);
      if (noticeTimerMetaRef.current.id === activeId) {
        noticeTimerMetaRef.current.remainingMs = Math.max(
          0,
          noticeTimerMetaRef.current.remainingMs - (Date.now() - startedAt),
        );
      }
    };
  }, [notice, noticeHovered]);

  const primaryChain = TRUSTED_CHAINS[0];

  const selectedOrg = useMemo(
    () =>
      state.organizations.find((item) => item.id === selectedOrgId) ??
      state.organizations[0] ??
      null,
    [state.organizations, selectedOrgId],
  );

  const authorizedWallet = useMemo(() => {
    if (!selectedOrg) return null;
    const wallets = state.walletsByOrgId[selectedOrg.id] ?? [];
    return wallets.find((w) => w.status === "AUTHORIZED") ?? null;
  }, [state.walletsByOrgId, selectedOrg]);

  const orgCourses = useMemo(
    () =>
      selectedOrg ? state.courses.filter((item) => item.organizationId === selectedOrg.id) : [],
    [state.courses, selectedOrg],
  );

  const orgLearners = useMemo(
    () =>
      selectedOrg ? state.learners.filter((item) => item.organizationId === selectedOrg.id) : [],
    [state.learners, selectedOrg],
  );

  const orgBatches = useMemo(
    () =>
      selectedOrg ? state.batches.filter((item) => item.organizationId === selectedOrg.id) : [],
    [state.batches, selectedOrg],
  );

  const selectedBatch = useMemo(
    () => orgBatches.find((item) => item.id === selectedBatchId) ?? orgBatches[0] ?? undefined,
    [orgBatches, selectedBatchId],
  );

  useEffect(() => {
    if (!session || !selectedBatch?.id) {
      setSelectedBatchEntries([]);
      return;
    }
    void loadSelectedBatchDetails(selectedBatch.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id, selectedBatch?.id]);

  const orgCredentials = useMemo(
    () =>
      selectedOrg
        ? state.credentials.filter((item) => item.organizationId === selectedOrg.id)
        : [],
    [state.credentials, selectedOrg],
  );

  const detailCredential = useMemo(
    () => state.credentials.find((item) => item.id === detailCredentialId) ?? null,
    [state.credentials, detailCredentialId],
  );

  const runAction: RunAction = async (action, successMessage) => {
    try {
      const result = await action();
      const message = typeof successMessage === "function" ? successMessage(result) : successMessage;
      showNotice("success", message);
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Thao tác API thất bại.";
      showNotice("danger", message);
      return null;
    } finally {
      await refreshWorkspace();
      if (selectedBatch?.id) {
        await loadSelectedBatchDetails(selectedBatch.id);
      }
    }
  };

  function getOrganizationName(orgId: string): string {
    return state.organizations.find((o) => o.id === orgId)?.displayName ?? orgId;
  }

  async function verifyPackageNow(pkg: CredentialPackage, expectedSeq: number): Promise<void> {
    setIsVerifying(true);
    setVerificationError(null);
    setVerificationReport(null);
    try {
      const report = await verifyPackage(pkg);
      if (expectedSeq !== verifySeqRef.current) return;
      setInspectorDirty(false);
      setVerificationReport({
        result: report.result,
        checks: report.checks,
        verifiedAt: report.verifiedAt,
      });
    } catch (error) {
      if (expectedSeq !== verifySeqRef.current) return;
      const message =
        error instanceof Error ? error.message : "Không thể xác thực gói chứng chỉ qua Backend.";
      setVerificationReport(null);
      setVerificationError(message);
      showNotice("danger", message);
    } finally {
      if (expectedSeq === verifySeqRef.current) {
        setIsVerifying(false);
      }
    }
  }

  async function handleCodeSearch(codeInput: string): Promise<void> {
    const seq = ++verifySeqRef.current;
    const normalized = codeInput.trim().toUpperCase();
    setLookupCode(normalized);
    setJsonParseError(null);
    setInspectorDirty(false);
    setVerificationError(null);
    setVerificationReport(null);
    setUploadedFileName(null);
    setUploadedFileHash(undefined);
    if (!normalized) {
      setActivePackage(null);
      setInspectorJsonText("");
      setIsVerifying(false);
      return;
    }

    setIsVerifying(true);
    try {
      const res = await verifyByCode(normalized);
      if (seq !== verifySeqRef.current) return;
      setActivePackage(res.package);
      setInspectorJsonText(JSON.stringify(res.package, null, 2));
      setVerificationReport({
        result: res.verification.result,
        checks: res.verification.checks,
        verifiedAt: res.verification.verifiedAt,
        credential: res.credential,
      });
    } catch (error) {
      if (seq !== verifySeqRef.current) return;
      if (error instanceof ApiError && error.code === "NOT_FOUND") {
        setActivePackage(null);
        setInspectorJsonText("");
        setVerificationReport({
          result: "NOT_FOUND",
          checks: [],
          verifiedAt: new Date().toISOString(),
        });
        return;
      }
      const message =
        error instanceof Error ? error.message : "Không thể tra cứu mã chứng chỉ trên Backend.";
      setActivePackage(null);
      setVerificationReport(null);
      setVerificationError(message);
      showNotice("danger", message);
    } finally {
      if (seq === verifySeqRef.current) {
        setIsVerifying(false);
      }
    }
  }

  function navigateToVerifyCode(codeInput: string) {
    const normalized = codeInput.trim().toUpperCase();
    if (!normalized) {
      if (isVerifyRoute) {
        lastRouteCodeRef.current = null;
        void handleCodeSearch("");
      } else {
        navigate(PUBLIC_ROUTES.verifier);
      }
      return;
    }
    if (isVerifyRoute && routeVerifyCode === normalized) {
      void handleCodeSearch(normalized);
      return;
    }
    navigate(verifyCodeRoute(normalized));
  }

  function selectCredentialForVerify(credential: Credential) {
    navigateToVerifyCode(credential.code);
  }

  async function handleDownloadPackage(credential: Credential): Promise<void> {
    try {
      const pkg = await getCredentialPackage(credential.id);
      downloadCredentialPackageJson(credential.code, pkg);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Không thể tải gói chứng chỉ từ Backend.";
      showNotice("danger", message);
    }
  }

  async function handleCopyVerifyLink(code: string): Promise<void> {
    const url = buildVerifyUrl(code);
    const copied = await copyTextToClipboard(url);
    if (copied) {
      showNotice("success", `Đã sao chép link xác thực: ${url}`);
    } else {
      showNotice("warning", `Không thể truy cập clipboard. Link xác thực: ${url}`);
    }
  }

  function handleHeaderQuickSubmit(event: FormEvent) {
    event.preventDefault();
    if (!headerQuickCode.trim()) return;
    navigateToVerifyCode(headerQuickCode);
    setHeaderQuickCode("");
  }

  function handleInspectorTextChange(text: string) {
    const seq = ++verifySeqRef.current;
    setInspectorJsonText(text);
    setVerificationReport(null);
    setVerificationError(null);
    setIsVerifying(false);
    if (inspectorTimerRef.current !== null) {
      window.clearTimeout(inspectorTimerRef.current);
      inspectorTimerRef.current = null;
    }
    if (!text.trim()) {
      setJsonParseError(null);
      setInspectorDirty(false);
      setActivePackage(null);
      return;
    }
    setInspectorDirty(true);
    try {
      const parsed: unknown = JSON.parse(text);
      const validated = validateCredentialPackage(parsed);
      if (!validated.ok) {
        setJsonParseError(validated.error);
        setActivePackage(null);
        return;
      }
      setJsonParseError(null);
      setActivePackage(validated.value);
      inspectorTimerRef.current = window.setTimeout(() => {
        void verifyPackageNow(validated.value, seq);
      }, 600);
    } catch {
      setJsonParseError("Cú pháp JSON không hợp lệ.");
      setActivePackage(null);
    }
  }

  async function handleJsonFileUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    const seq = ++verifySeqRef.current;
    const content = await file.text();
    setInspectorJsonText(content);
    setVerifierMode("inspector");
    setVerificationReport(null);
    setVerificationError(null);
    setInspectorDirty(true);
    try {
      const parsed: unknown = JSON.parse(content);
      const validated = validateCredentialPackage(parsed);
      if (!validated.ok) {
        setJsonParseError(validated.error);
        setActivePackage(null);
        return;
      }
      setJsonParseError(null);
      setActivePackage(validated.value);
      setLookupCode(validated.value.payload.credentialId);
      await verifyPackageNow(validated.value, seq);
      if (seq === verifySeqRef.current) {
        showNotice("success", `Đã nạp và đối chiếu gói chứng chỉ từ file "${file.name}".`);
      }
    } catch {
      setJsonParseError("Không thể phân tích cú pháp JSON từ file đã chọn.");
      setActivePackage(null);
    }
  }

  async function handleAttachmentFileUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const digest = await computeFileSha256Hex(file);
      setUploadedFileName(file.name);
      setUploadedFileHash(digest);
      showNotice(
        "success",
        `Đã tính SHA-256 cho file "${file.name}": ${shortHash(digest, 14, 10)}`,
      );
    } catch (err) {
      showNotice(
        "danger",
        err instanceof Error
          ? err.message
          : "Không thể tính SHA-256 cho tệp tin đã chọn.",
      );
    }
  }

  async function handleLoginSubmit(credentials: { email: string; password: string }): Promise<void> {
    setIsLoggingIn(true);
    setAuthError(null);
    setLogoutError(null);
    try {
      const res = await login(credentials);
      setSelectedOrgId(res.user.organizationId ?? "");
      setSelectedBatchId("");
      setSelectedBatchEntries([]);
      setBatchesPage(1);
      setCredentialsPage(1);
      setLearnersPage(1);
      setAuditPage(1);
      await refreshWorkspace(res.user, {
        selectedOrgId: res.user.organizationId ?? undefined,
        batchesPage: 1,
        credentialsPage: 1,
        learnersPage: 1,
        auditPage: 1,
      });
      setSession(res.user);
      navigate(resolvePostLoginRoute(res.user.role, redirectTarget), { replace: true });
      showNotice(
        "success",
        `Đã đăng nhập ${res.user.displayName} (${roleLabels[res.user.role]}).`,
      );
    } catch (error) {
      setSession(null);
      const message =
        error instanceof Error ? error.message : "Đăng nhập Backend API thất bại.";
      setAuthError(message);
    } finally {
      setIsLoggingIn(false);
    }
  }

  async function handleLogout(): Promise<void> {
    setIsLoggingOut(true);
    setLogoutError(null);
    try {
      await logout();
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : "Không thể kết nối máy chủ để đăng xuất.";
      const fullError = `Đăng xuất chưa hoàn tất trên máy chủ (${msg}). Phiên làm việc hiện vẫn còn hiệu lực — vui lòng kiểm tra kết nối và thử đăng xuất lại.`;
      setLogoutError(fullError);
      showNotice("danger", `Đăng xuất thất bại: ${msg}`);
      setIsLoggingOut(false);
      return;
    }

    setSession(null);
    setLogoutError(null);
    setSelectedOrgId("");
    setSelectedBatchId("");
    setSelectedBatchEntries([]);
    setAuthError(null);
    setIsLoggingOut(false);
    await refreshWorkspace(null);
    showNotice("success", "Đã đăng xuất khỏi hệ thống.");
    navigate(LOGIN_ROUTE, { replace: true });
  }

  async function executeWalletTxAndConfirm(
    intent: {
      transactionId: string;
      chainId: number;
      registryAddress: string;
      walletAddress: string;
      calldata: string;
    },
    target: { batchId?: string; credentialId?: string },
    onTxUpdate: (tx: BlockchainTransaction) => void,
  ): Promise<BlockchainTransaction> {
    let activeAddr = wallet.address;
    if (!activeAddr) {
      activeAddr = await handleConnectWallet();
    }
    if (!activeAddr) {
      const snapshot = await connectWallet();
      activeAddr = snapshot.address;
    }

    if (wallet.chainId !== intent.chainId) {
      try {
        await switchWalletChain(intent.chainId);
        await syncWalletSnapshot();
      } catch {
        // sendWalletTransaction will validate chainId strictly and report actionable error
      }
    }

    let txHash: string;
    try {
      txHash = await sendWalletTransaction({
        from: activeAddr,
        to: intent.registryAddress,
        data: intent.calldata,
        expectedChainId: intent.chainId,
        expectedFrom: intent.walletAddress,
      });
    } catch (error) {
      if (isWalletUserRejectedError(error)) {
        const rejectedRes = await submitChainTransaction({
          transactionId: intent.transactionId,
          ...target,
          chainId: intent.chainId,
          registryAddress: intent.registryAddress,
          rejected: true,
          failureReason: "Người dùng từ chối ký giao dịch trên ví EVM",
        });
        onTxUpdate(rejectedRes.transaction);
        return rejectedRes.transaction;
      }
      throw error;
    }

    const submittedRes = await submitChainTransaction({
      transactionId: intent.transactionId,
      ...target,
      txHash,
      chainId: intent.chainId,
      registryAddress: intent.registryAddress,
    });
    let currentTx = submittedRes.transaction;
    onTxUpdate(currentTx);

    if (submittedRes.pending) {
      for (let attempt = 0; attempt < CHAIN_POLL_MAX_ATTEMPTS; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, CHAIN_POLL_INTERVAL_MS));
        currentTx = await getChainTransaction(currentTx.id);
        onTxUpdate(currentTx);
        if (currentTx.status !== "SUBMITTED") {
          break;
        }
      }
    }

    return currentTx;
  }

  async function handlePublishBatchOnChain(batch: BatchSummary): Promise<void> {
    setIsPublishingOnChain(true);
    setPublishTxError(null);
    setPublishTxState(null);
    try {
      const intent = await createPublishIntent(batch.id);
      setPublishTxState({
        id: intent.transactionId,
        operation: "PUBLISH_BATCH",
        chainId: intent.chainId,
        registryAddress: intent.registryAddress,
        organizationId: intent.issuerId,
        batchId: intent.batchId,
        credentialId: null,
        walletAddress: intent.walletAddress,
        txHash: null,
        status: "AWAITING_SIGNATURE",
        blockNumber: null,
        failureCode: null,
        failureMessage: null,
        confirmedAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      const finalTx = await executeWalletTxAndConfirm(
        intent,
        { batchId: batch.id },
        (tx) => setPublishTxState(tx),
      );

      if (finalTx.status === "CONFIRMED") {
        showNotice(
          "success",
          `Lô ${batch.code} đã xác nhận phát hành on-chain (Block #${finalTx.blockNumber ?? "?"}).`,
        );
      } else if (finalTx.status === "FAILED" || finalTx.status === "UNKNOWN") {
        const msg = finalTx.failureMessage ?? "Giao dịch phát hành lô không được xác nhận.";
        setPublishTxError(msg);
        showNotice("danger", msg);
      }
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : "Không thể ký hoặc gửi giao dịch phát hành lô.";
      setPublishTxError(msg);
      showNotice("danger", msg);
    } finally {
      setIsPublishingOnChain(false);
      await refreshWorkspace();
      await loadSelectedBatchDetails(batch.id);
    }
  }

  function openRevokeModal(credential: Credential) {
    setRevokeTarget(credential);
    setRevokeReasonText("");
    setRevokeTxState(null);
    setRevokeTxError(null);
    setIsRevoking(false);
  }

  async function handleConfirmRevoke(event: FormEvent) {
    event.preventDefault();
    if (!revokeTarget || !revokeReasonText.trim() || isRevoking) return;
    const target = revokeTarget;

    if (state.issuanceMode === "OFF_CHAIN") {
      const updated = await runAction(
        () => revokeCredential(target.id, revokeReasonText),
        `Đã thu hồi chứng chỉ ${target.code} (chế độ off-chain).`,
      );
      if (!updated) return;
      if (
        activePackage &&
        (activePackage.payload.credentialId === target.id ||
          activePackage.payload.credentialId === target.batchEntryId)
      ) {
        await handleCodeSearch(target.code);
      }
      setRevokeTarget(null);
      setRevokeReasonText("");
      return;
    }

    setIsRevoking(true);
    setRevokeTxError(null);
    setRevokeTxState(null);
    try {
      const intent = await createRevokeIntent(target.id, revokeReasonText);
      setRevokeTxState({
        id: intent.transactionId,
        operation: "REVOKE_CREDENTIAL",
        chainId: intent.chainId,
        registryAddress: intent.registryAddress,
        organizationId: intent.issuerId,
        batchId: intent.batchId,
        credentialId: intent.credentialId,
        walletAddress: intent.walletAddress,
        txHash: null,
        status: "AWAITING_SIGNATURE",
        blockNumber: null,
        failureCode: null,
        failureMessage: null,
        confirmedAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      const finalTx = await executeWalletTxAndConfirm(
        intent,
        { credentialId: target.id, batchId: target.batchId },
        (tx) => setRevokeTxState(tx),
      );

      if (finalTx.status === "CONFIRMED") {
        showNotice("success", `Đã thu hồi chứng chỉ ${target.code} trên hợp đồng thông minh.`);
        await refreshWorkspace();
        if (selectedBatch?.id) {
          await loadSelectedBatchDetails(selectedBatch.id);
        }
        if (
          activePackage &&
          (activePackage.payload.credentialId === target.id ||
            activePackage.payload.credentialId === target.batchEntryId)
        ) {
          await handleCodeSearch(target.code);
        }
        setRevokeTarget(null);
        setRevokeReasonText("");
      } else {
        const msg = finalTx.failureMessage ?? "Giao dịch thu hồi chưa được xác nhận trên chuỗi.";
        setRevokeTxError(msg);
        showNotice("danger", msg);
      }
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : "Không thể thực hiện thu hồi chứng chỉ on-chain.";
      setRevokeTxError(msg);
      showNotice("danger", msg);
    } finally {
      setIsRevoking(false);
    }
  }

  function openReissueModal(credential: Credential) {
    setReissueTarget(credential);
    setReissueName(credential.holder);
    setReissueResultText(credential.score);
    setReissueExpiresAt(credential.expiresAt ? credential.expiresAt.slice(0, 10) : "");
    setReissueReason("");
  }

  async function handleConfirmReissue(event: FormEvent) {
    event.preventDefault();
    if (!reissueTarget) return;
    const target = reissueTarget;
    const reissued = await runAction(
      () =>
        reissueCredential(target.id, {
          holderName: reissueName,
          result: reissueResultText,
          expiresAt: reissueExpiresAt ? `${reissueExpiresAt}T00:00:00Z` : null,
          reason: reissueReason,
        }),
      (nextCred) => `Đã cấp lại chứng chỉ mới ${nextCred.code} (thay thế cho ${target.code}).`,
    );
    if (!reissued) return;
    setReissueTarget(null);
    await handleCodeSearch(reissued.code);
  }

  const authLoadingScreen = (
    <div className="auth-gate-screen">
      <main className="auth-gate-main">
        <div className="auth-gate-card auth-loading-card">
          <BrandLogo size={48} />
          <span className="eyebrow">KHÔI PHỤC PHIÊN LÀM VIỆC</span>
          <h2>Đang kiểm tra phiên đăng nhập...</h2>
        </div>
      </main>
    </div>
  );

  const emptyOrgCard = (
    <div className="panel-card">
      <span className="eyebrow">CHƯA CÓ ĐƠN VỊ ĐÀO TẠO TRONG HỆ THỐNG</span>
      <h2>Vui lòng đăng ký Tổ chức Đào tạo trước khi vận hành phát hành</h2>
      <p className="panel-desc">
        Hiện chưa có tổ chức nào khả dụng cho phiên này. Hãy liên hệ{" "}
        <strong>Quản trị Hệ thống (SYSTEM_ADMIN)</strong> để đăng ký và kích hoạt đơn vị đào tạo.
      </p>
      <div className="button-row">
        {session?.role === "SYSTEM_ADMIN" ? (
          <button
            type="button"
            className="btn-primary"
            onClick={() => navigateConsole("admin")}
          >
            Đi tới Quản trị Tổ chức (UC-01) →
          </button>
        ) : (
          <button
            type="button"
            className="btn-secondary"
            onClick={() => navigatePublic("home")}
          >
            ← Về Website Công khai
          </button>
        )}
      </div>
    </div>
  );

  const publicShell = (
    <>
      <PublicHeader
        publicPage={publicPage}
        session={session}
        activeOrgsCount={state.organizations.filter((o) => o.status === "ACTIVE").length}
        issuedCredsCount={
          state.pagination.credentials.total ||
          state.credentials.filter((c) => c.status === "ISSUED").length
        }
        confirmedBatchesCount={
          state.pagination.batches.total ||
          state.batches.filter((b) => b.status === "CONFIRMED").length
        }
        headerQuickCode={headerQuickCode}
        onHeaderQuickCodeChange={setHeaderQuickCode}
        onHeaderQuickSubmit={handleHeaderQuickSubmit}
        onNavigatePublic={navigatePublic}
        onOpenAuthGate={openPortal}
      />

      <main className="site-main">
        <div className="site-container">
          <Outlet />
        </div>
      </main>

      <PublicFooter
        primaryChain={primaryChain}
        onNavigatePublic={navigatePublic}
        onOpenPortal={openPortal}
      />
    </>
  );

  const consoleShell = isAuthChecking ? (
    authLoadingScreen
  ) : session ? (
    <div className="console-shell">
      <ConsoleSidebar
        consolePage={consolePage}
        session={session}
        issuanceMode={state.issuanceMode}
        wallet={wallet}
        isLoggingOut={isLoggingOut}
        organizations={state.organizations}
        selectedOrg={selectedOrg}
        orgBatchesCount={state.pagination.batches.total}
        orgCredentialsCount={state.pagination.credentials.total}
        catalogCount={state.pagination.courses.total + state.pagination.learners.total}
        eventsCount={state.pagination.events.total}
        primaryChain={primaryChain}
        onSelectConsolePage={navigateConsole}
        onSelectOrganization={(nextOrgId) => {
          setSelectedOrgId(nextOrgId);
          const firstBatch = state.batches.find((b) => b.organizationId === nextOrgId);
          setSelectedBatchId(firstBatch?.id ?? "");
          void refreshWorkspace(session, { selectedOrgId: nextOrgId });
        }}
        onLogout={() => void handleLogout()}
        onBackToPublic={() => navigatePublic("home")}
      />

      <div className="app-workspace">
        <ConsoleTopbar
          consolePage={consolePage}
          selectedOrg={selectedOrg}
          issuanceMode={state.issuanceMode}
          wallet={wallet}
          expectedChainId={selectedBatch?.chainId ?? primaryChain.chainId}
          authorizedWallet={authorizedWallet}
          headerQuickCode={headerQuickCode}
          onHeaderQuickCodeChange={setHeaderQuickCode}
          onHeaderQuickSubmit={handleHeaderQuickSubmit}
          onNavigateOverview={() => navigateConsole("overview")}
          onConnectWallet={() => void handleConnectWallet()}
          onSwitchWalletChain={(chainId) => void handleSwitchWalletChain(chainId)}
        />

        <main className="workspace-main">
          {logoutError && (
            <div className="logout-error-banner" role="alert">
              <div>
                <strong>Cảnh báo phiên đăng nhập: </strong>
                <span>{logoutError}</span>
              </div>
              <button
                type="button"
                className="btn-danger btn-xs"
                disabled={isLoggingOut}
                onClick={() => void handleLogout()}
              >
                {isLoggingOut ? "Đang thử lại..." : "Thử đăng xuất lại"}
              </button>
            </div>
          )}
          <Outlet />
        </main>
      </div>
    </div>
  ) : (
    <Navigate
      to={`${LOGIN_ROUTE}?redirect=${encodeURIComponent(location.pathname)}`}
      replace
    />
  );

  function guardConsolePage(page: ConsolePage, element: ReactNode): ReactNode {
    if (!session) {
      return null;
    }
    if (!canAccessConsolePage(session.role, page)) {
      return <Navigate to={getDefaultConsoleRoute(session.role)} replace />;
    }
    return element;
  }

  const verifierElement = (
    <PublicVerifierView
      state={state}
      verifierMode={verifierMode}
      onVerifierModeChange={setVerifierMode}
      lookupCode={lookupCode}
      onLookupCodeChange={setLookupCode}
      onRunCodeSearch={navigateToVerifyCode}
      activePackage={activePackage}
      inspectorJsonText={inspectorJsonText}
      jsonParseError={jsonParseError}
      inspectorDirty={inspectorDirty}
      isVerifying={isVerifying}
      verificationError={verificationError}
      uploadedFileName={uploadedFileName}
      uploadedFileHash={uploadedFileHash}
      verificationReport={verificationReport}
      onOpenDetail={(credId) => setDetailCredentialId(credId)}
      onCopyVerifyLink={(code) => void handleCopyVerifyLink(code)}
      onInspectorTextChange={handleInspectorTextChange}
      onJsonFileUpload={(ev) => void handleJsonFileUpload(ev)}
      onAttachmentFileUpload={(ev) => void handleAttachmentFileUpload(ev)}
      onClearAttachment={() => {
        setUploadedFileName(null);
        setUploadedFileHash(undefined);
      }}
    />
  );

  function renderIssuerPortal(subTab: "batches" | "credentials" | "catalog") {
    if (!selectedOrg || !session) {
      return emptyOrgCard;
    }
    return (
      <IssuerPortal
        state={state}
        role={session.role}
        wallet={wallet}
        subTab={subTab}
        onSubTabChange={(next) => navigateConsole(next)}
        selectedOrg={selectedOrg}
        authorizedWallet={authorizedWallet}
        orgCourses={orgCourses}
        orgLearners={orgLearners}
        orgBatches={orgBatches}
        selectedBatch={selectedBatch}
        selectedBatchEntries={selectedBatchEntries}
        isLoadingBatchEntries={isLoadingBatchEntries}
        orgCredentials={orgCredentials}
        learnerSearch={learnerSearch}
        credStatusFilter={credStatusFilter}
        publishTxState={publishTxState}
        publishTxError={publishTxError}
        isPublishingOnChain={isPublishingOnChain}
        onLearnerSearchChange={(nextSearch) => {
          setLearnerSearch(nextSearch);
          setLearnersPage(1);
          void refreshWorkspace(session, { learnersSearch: nextSearch, learnersPage: 1 });
        }}
        onLearnersPageChange={(nextPage) => {
          setLearnersPage(nextPage);
          void refreshWorkspace(session, { learnersPage: nextPage });
        }}
        onBatchesPageChange={(nextPage) => {
          setBatchesPage(nextPage);
          void refreshWorkspace(session, { batchesPage: nextPage });
        }}
        onCredStatusFilterChange={(nextStatus) => {
          setCredStatusFilter(nextStatus);
          setCredentialsPage(1);
          void refreshWorkspace(session, {
            credentialsStatus: nextStatus,
            credentialsPage: 1,
          });
        }}
        onCredentialsPageChange={(nextPage) => {
          setCredentialsPage(nextPage);
          void refreshWorkspace(session, { credentialsPage: nextPage });
        }}
        onReloadWorkspace={() => refreshWorkspace(session)}
        onReloadBatchAndWorkspace={async (batchId) => {
          await refreshWorkspace(session);
          await loadSelectedBatchDetails(batchId);
        }}
        onPublishBatchOnChain={handlePublishBatchOnChain}
        onSelectBatch={(batchId) => {
          setSelectedBatchId(batchId);
          setPublishTxState(null);
          setPublishTxError(null);
        }}
        runAction={runAction}
        onNotify={showNotice}
        onSelectCredentialForVerify={selectCredentialForVerify}
        onOpenCredentialDetail={(credId) => setDetailCredentialId(credId)}
        onOpenRevokeModal={openRevokeModal}
        onOpenReissueModal={openReissueModal}
        onDownloadPackage={(cred) => void handleDownloadPackage(cred)}
      />
    );
  }

  return (
    <div className="site-root">
      <Routes>
        <Route element={publicShell}>
          <Route
            path={PUBLIC_ROUTES.home}
            element={
              <PublicHomeView
                state={state}
                lookupCode={lookupCode}
                onLookupCodeChange={setLookupCode}
                onQuickVerify={navigateToVerifyCode}
                onSelectCredential={selectCredentialForVerify}
                onOpenDetail={(credId) => setDetailCredentialId(credId)}
                onDownloadPackage={(cred) => void handleDownloadPackage(cred)}
                onNavigatePublic={navigatePublic}
                onOpenAuthGate={openPortal}
              />
            }
          />
          <Route path={PUBLIC_ROUTES.verifier} element={verifierElement} />
          <Route path="/verify/:code" element={verifierElement} />
          <Route
            path={PUBLIC_ROUTES.directory}
            element={
              <PublicDirectoryView
                state={state}
                onSelectCredential={selectCredentialForVerify}
                onOpenAuthGateForOrg={(orgId) => {
                  setSelectedOrgId(orgId);
                  openPortal();
                }}
              />
            }
          />
          <Route path={PUBLIC_ROUTES.standards} element={<PublicStandardsView />} />
        </Route>

        <Route
          path={LOGIN_ROUTE}
          element={
            isAuthChecking ? (
              authLoadingScreen
            ) : session ? (
              <Navigate to={resolvePostLoginRoute(session.role, redirectTarget)} replace />
            ) : (
              <LoginPage
                isSubmitting={isLoggingIn}
                authError={authError}
                redirectPath={redirectTarget}
                onSubmit={(credentials) => void handleLoginSubmit(credentials)}
                onClearError={() => setAuthError(null)}
                onBackToPublic={() => navigatePublic("home")}
              />
            )
          }
        />

        <Route path="/console" element={consoleShell}>
          <Route
            index
            element={
              <Navigate
                to={session ? getDefaultConsoleRoute(session.role) : CONSOLE_ROUTES.overview}
                replace
              />
            }
          />
          <Route
            path="overview"
            element={guardConsolePage(
              "overview",
              selectedOrg && session ? (
                <ConsoleOverviewView
                  role={session.role}
                  issuanceMode={state.issuanceMode}
                  selectedOrg={selectedOrg}
                  authorizedWallet={authorizedWallet}
                  pagination={state.pagination}
                  orgCourses={orgCourses}
                  orgLearners={orgLearners}
                  orgBatches={orgBatches}
                  orgCredentials={orgCredentials}
                  onNavigateConsole={navigateConsole}
                  onSelectBatch={(batchId) => {
                    setSelectedBatchId(batchId);
                    navigateConsole("batches");
                  }}
                  onSelectCredential={selectCredentialForVerify}
                  onOpenDetail={(credId) => setDetailCredentialId(credId)}
                />
              ) : (
                emptyOrgCard
              ),
            )}
          />
          <Route path="batches" element={guardConsolePage("batches", renderIssuerPortal("batches"))} />
          <Route
            path="credentials"
            element={guardConsolePage("credentials", renderIssuerPortal("credentials"))}
          />
          <Route path="catalog" element={guardConsolePage("catalog", renderIssuerPortal("catalog"))} />
          <Route
            path="admin"
            element={guardConsolePage(
              "admin",
              <SystemAdminPortal
                state={state}
                wallet={wallet}
                runAction={runAction}
                onConnectWallet={handleConnectWallet}
                onOrganizationCreated={(createdOrgId) => {
                  if (!selectedOrgId) {
                    setSelectedOrgId(createdOrgId);
                  }
                }}
              />,
            )}
          />
          <Route
            path="audit"
            element={guardConsolePage(
              "events",
              <AuditTrailPortal
                state={state}
                categoryFilter={auditCategoryFilter}
                onCategoryFilterChange={(nextCategory) => {
                  setAuditCategoryFilter(nextCategory);
                  setAuditPage(1);
                  void refreshWorkspace(session, {
                    auditAggregateType: nextCategory,
                    auditPage: 1,
                  });
                }}
                onPageChange={(nextPage) => {
                  setAuditPage(nextPage);
                  void refreshWorkspace(session, { auditPage: nextPage });
                }}
              />,
            )}
          />
          <Route
            path="*"
            element={
              <Navigate
                to={session ? getDefaultConsoleRoute(session.role) : CONSOLE_ROUTES.overview}
                replace
              />
            }
          />
        </Route>

        <Route path="*" element={<Navigate to={PUBLIC_ROUTES.home} replace />} />
      </Routes>

      {detailCredential && (
        <CredentialDetailModal
          credential={detailCredential}
          organizationName={getOrganizationName(detailCredential.organizationId)}
          onClose={() => setDetailCredentialId(null)}
          onSendToVerify={selectCredentialForVerify}
          onDownloadPackage={(cred) => void handleDownloadPackage(cred)}
          onCopyVerifyLink={(code) => void handleCopyVerifyLink(code)}
        />
      )}

      {revokeTarget && (
        <RevokeCredentialModal
          target={revokeTarget}
          issuanceMode={state.issuanceMode}
          reasonText={revokeReasonText}
          isSubmitting={isRevoking}
          txState={revokeTxState}
          errorMessage={revokeTxError}
          onReasonChange={setRevokeReasonText}
          onClose={() => {
            if (!isRevoking) setRevokeTarget(null);
          }}
          onSubmit={(ev) => void handleConfirmRevoke(ev)}
        />
      )}

      {reissueTarget && (
        <ReissueCredentialModal
          target={reissueTarget}
          holderName={reissueName}
          resultText={reissueResultText}
          expiresAt={reissueExpiresAt}
          reason={reissueReason}
          onHolderNameChange={setReissueName}
          onResultTextChange={setReissueResultText}
          onExpiresAtChange={setReissueExpiresAt}
          onReasonChange={setReissueReason}
          onClose={() => setReissueTarget(null)}
          onSubmit={(ev) => void handleConfirmReissue(ev)}
        />
      )}

      <ToastViewport
        notice={notice}
        noticeHovered={noticeHovered}
        onHoverChange={setNoticeHovered}
        onDismiss={() => {
          setNotice(null);
          setNoticeHovered(false);
        }}
      />
    </div>
  );
}

export default App;
