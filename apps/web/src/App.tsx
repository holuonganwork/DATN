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
  verifyCodeRoute,
  type AppState,
  type ConsolePage,
  type Credential,
  type CredentialPackage,
  type NoticeBanner,
  type PublicPage,
  type RunAction,
  type SessionUser,
  type VerificationReport,
  type VerifierMode,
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
  copyTextToClipboard,
  downloadCredentialPackageJson,
  getCredentialPackage,
  getMe,
  loadWorkspace,
  login,
  logout,
  reissueCredential,
  revokeCredential,
  setUnauthorizedHandler,
  shortHash,
  verifyByCode,
  verifyPackage,
} from "./services";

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
  const [authError, setAuthError] = useState<string | null>(null);

  const [selectedOrgId, setSelectedOrgId] = useState<string>("");
  const [selectedBatchId, setSelectedBatchId] = useState<string>("");
  const [notice, setNotice] = useState<NoticeBanner | null>(null);
  const [noticeHovered, setNoticeHovered] = useState<boolean>(false);
  const noticeTimerMetaRef = useRef<{ id: number; remainingMs: number }>({
    id: 0,
    remainingMs: 4000,
  });
  const inspectorTimerRef = useRef<number | null>(null);
  const lastRouteCodeRef = useRef<string | null>(null);
  const pathnameRef = useRef<string>(location.pathname);
  pathnameRef.current = location.pathname;
  const [headerQuickCode, setHeaderQuickCode] = useState<string>("");

  const [verifierMode, setVerifierMode] = useState<VerifierMode>("lookup");
  const [lookupCode, setLookupCode] = useState<string>("");
  const [activePackage, setActivePackage] = useState<CredentialPackage | null>(null);
  const [inspectorJsonText, setInspectorJsonText] = useState<string>("");
  const [jsonParseError, setJsonParseError] = useState<string | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [uploadedFileHash, setUploadedFileHash] = useState<string | undefined>(undefined);
  const [verificationReport, setVerificationReport] = useState<VerificationReport | null>(null);

  const [detailCredentialId, setDetailCredentialId] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<Credential | null>(null);
  const [revokeReasonText, setRevokeReasonText] = useState<string>("");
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

  async function refreshWorkspace(targetUser: SessionUser | null = session): Promise<void> {
    try {
      const nextState = await loadWorkspace(targetUser);
      setState(nextState);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Không thể tải dữ liệu từ Backend API.";
      showNotice("danger", message);
    }
  }

  useEffect(() => {
    let active = true;

    setUnauthorizedHandler(() => {
      if (!active) return;
      setSession(null);
      setSelectedOrgId("");
      setSelectedBatchId("");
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
        await refreshWorkspace(me);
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
    }
  };

  const primaryChain = TRUSTED_CHAINS[0];

  const selectedOrg = useMemo(
    () =>
      state.organizations.find((item) => item.id === selectedOrgId) ??
      state.organizations[0] ??
      null,
    [state.organizations, selectedOrgId],
  );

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

  const selectedBatchEntries = useMemo(
    () => selectedBatch?.entries ?? [],
    [selectedBatch],
  );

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

  function getOrganizationName(orgId: string): string {
    return state.organizations.find((o) => o.id === orgId)?.displayName ?? orgId;
  }

  async function verifyPackageNow(pkg: CredentialPackage): Promise<void> {
    try {
      const report = await verifyPackage(pkg);
      setVerificationReport({
        result: report.result,
        checks: report.checks,
        verifiedAt: report.verifiedAt,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Không thể xác thực gói chứng chỉ qua Backend.";
      showNotice("danger", message);
    }
  }

  async function handleCodeSearch(codeInput: string): Promise<void> {
    const normalized = codeInput.trim().toUpperCase();
    setLookupCode(normalized);
    setJsonParseError(null);
    setUploadedFileName(null);
    setUploadedFileHash(undefined);
    if (!normalized) {
      setActivePackage(null);
      setInspectorJsonText("");
      setVerificationReport(null);
      return;
    }

    try {
      const res = await verifyByCode(normalized);
      setActivePackage(res.package);
      setInspectorJsonText(JSON.stringify(res.package, null, 2));
      setVerificationReport({
        result: res.verification.result,
        checks: res.verification.checks,
        verifiedAt: res.verification.verifiedAt,
        credential: res.credential,
      });
    } catch (error) {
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
      showNotice("danger", message);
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
    setInspectorJsonText(text);
    if (inspectorTimerRef.current !== null) {
      window.clearTimeout(inspectorTimerRef.current);
      inspectorTimerRef.current = null;
    }
    if (!text.trim()) {
      setJsonParseError(null);
      setActivePackage(null);
      setVerificationReport(null);
      return;
    }
    try {
      const parsed = JSON.parse(text) as CredentialPackage;
      if (!parsed || typeof parsed !== "object" || !parsed.payload || !parsed.anchor || !parsed.proof) {
        setJsonParseError("Cấu trúc JSON thiếu trường bắt buộc (payload, anchor, proof).");
        return;
      }
      setJsonParseError(null);
      setActivePackage(parsed);
      inspectorTimerRef.current = window.setTimeout(() => {
        void verifyPackageNow(parsed);
      }, 600);
    } catch {
      setJsonParseError("Cú pháp JSON không hợp lệ.");
    }
  }

  async function handleJsonFileUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    const content = await file.text();
    setInspectorJsonText(content);
    setVerifierMode("inspector");
    try {
      const parsed = JSON.parse(content) as CredentialPackage;
      if (!parsed.payload || !parsed.anchor || !parsed.proof) {
        setJsonParseError("File JSON không đúng định dạng gói chứng chỉ (payload, anchor, proof).");
        return;
      }
      setJsonParseError(null);
      setActivePackage(parsed);
      setLookupCode(parsed.payload.credentialId);
      await verifyPackageNow(parsed);
      showNotice("success", `Đã nạp và đối chiếu gói chứng chỉ từ file "${file.name}".`);
    } catch {
      setJsonParseError("Không thể phân tích cú pháp JSON từ file đã chọn.");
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
    try {
      const res = await login(credentials);
      setSession(res.user);
      setSelectedOrgId(res.user.organizationId ?? "");
      setSelectedBatchId("");
      await refreshWorkspace(res.user);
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
    try {
      await logout();
    } catch {
      // Vẫn xóa trạng thái phiên phía client nếu mạng gián đoạn để tránh kẹt giao diện
    } finally {
      setSession(null);
      setSelectedOrgId("");
      setSelectedBatchId("");
      setAuthError(null);
      setIsLoggingOut(false);
      await refreshWorkspace(null);
      showNotice("success", "Đã đăng xuất khỏi hệ thống.");
      navigate(LOGIN_ROUTE, { replace: true });
    }
  }

  function openRevokeModal(credential: Credential) {
    setRevokeTarget(credential);
    setRevokeReasonText("");
  }

  async function handleConfirmRevoke(event: FormEvent) {
    event.preventDefault();
    if (!revokeTarget || !revokeReasonText.trim()) return;
    const target = revokeTarget;
    const updated = await runAction(
      () => revokeCredential(target.id, revokeReasonText),
      `Đã thu hồi chứng chỉ ${target.code} (chế độ off-chain).`,
    );
    if (!updated) return;
    if (activePackage?.payload.credentialId === target.batchEntryId) {
      await handleCodeSearch(target.code);
    }
    setRevokeTarget(null);
    setRevokeReasonText("");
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
        issuedCredsCount={state.credentials.filter((c) => c.status === "ISSUED").length}
        confirmedBatchesCount={state.batches.filter((b) => b.status === "CONFIRMED").length}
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
        isLoggingOut={isLoggingOut}
        organizations={state.organizations}
        selectedOrg={selectedOrg}
        orgBatchesCount={orgBatches.length}
        orgCredentialsCount={orgCredentials.length}
        catalogCount={orgCourses.length + orgLearners.length}
        eventsCount={state.events.length}
        primaryChain={primaryChain}
        onSelectConsolePage={navigateConsole}
        onSelectOrganization={(nextOrgId) => {
          setSelectedOrgId(nextOrgId);
          const firstBatch = state.batches.find((b) => b.organizationId === nextOrgId);
          setSelectedBatchId(firstBatch?.id ?? "");
        }}
        onLogout={() => void handleLogout()}
        onBackToPublic={() => navigatePublic("home")}
      />

      <div className="app-workspace">
        <ConsoleTopbar
          consolePage={consolePage}
          selectedOrg={selectedOrg}
          headerQuickCode={headerQuickCode}
          onHeaderQuickCodeChange={setHeaderQuickCode}
          onHeaderQuickSubmit={handleHeaderQuickSubmit}
          onNavigateOverview={() => navigateConsole("overview")}
        />

        <main className="workspace-main">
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
                  selectedOrg={selectedOrg}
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
          <Route
            path="batches"
            element={guardConsolePage(
              "batches",
              selectedOrg && session ? (
                <IssuerPortal
                  state={state}
                  role={session.role}
                  subTab="batches"
                  onSubTabChange={(next) => navigateConsole(next)}
                  selectedOrg={selectedOrg}
                  orgCourses={orgCourses}
                  orgLearners={orgLearners}
                  orgBatches={orgBatches}
                  selectedBatch={selectedBatch}
                  selectedBatchEntries={selectedBatchEntries}
                  orgCredentials={orgCredentials}
                  onSelectBatch={setSelectedBatchId}
                  runAction={runAction}
                  onNotify={showNotice}
                  onSelectCredentialForVerify={selectCredentialForVerify}
                  onOpenCredentialDetail={(credId) => setDetailCredentialId(credId)}
                  onOpenRevokeModal={openRevokeModal}
                  onOpenReissueModal={openReissueModal}
                  onDownloadPackage={(cred) => void handleDownloadPackage(cred)}
                />
              ) : (
                emptyOrgCard
              ),
            )}
          />
          <Route
            path="credentials"
            element={guardConsolePage(
              "credentials",
              selectedOrg && session ? (
                <IssuerPortal
                  state={state}
                  role={session.role}
                  subTab="credentials"
                  onSubTabChange={(next) => navigateConsole(next)}
                  selectedOrg={selectedOrg}
                  orgCourses={orgCourses}
                  orgLearners={orgLearners}
                  orgBatches={orgBatches}
                  selectedBatch={selectedBatch}
                  selectedBatchEntries={selectedBatchEntries}
                  orgCredentials={orgCredentials}
                  onSelectBatch={setSelectedBatchId}
                  runAction={runAction}
                  onNotify={showNotice}
                  onSelectCredentialForVerify={selectCredentialForVerify}
                  onOpenCredentialDetail={(credId) => setDetailCredentialId(credId)}
                  onOpenRevokeModal={openRevokeModal}
                  onOpenReissueModal={openReissueModal}
                  onDownloadPackage={(cred) => void handleDownloadPackage(cred)}
                />
              ) : (
                emptyOrgCard
              ),
            )}
          />
          <Route
            path="catalog"
            element={guardConsolePage(
              "catalog",
              selectedOrg && session ? (
                <IssuerPortal
                  state={state}
                  role={session.role}
                  subTab="catalog"
                  onSubTabChange={(next) => navigateConsole(next)}
                  selectedOrg={selectedOrg}
                  orgCourses={orgCourses}
                  orgLearners={orgLearners}
                  orgBatches={orgBatches}
                  selectedBatch={selectedBatch}
                  selectedBatchEntries={selectedBatchEntries}
                  orgCredentials={orgCredentials}
                  onSelectBatch={setSelectedBatchId}
                  runAction={runAction}
                  onNotify={showNotice}
                  onSelectCredentialForVerify={selectCredentialForVerify}
                  onOpenCredentialDetail={(credId) => setDetailCredentialId(credId)}
                  onOpenRevokeModal={openRevokeModal}
                  onOpenReissueModal={openReissueModal}
                  onDownloadPackage={(cred) => void handleDownloadPackage(cred)}
                />
              ) : (
                emptyOrgCard
              ),
            )}
          />
          <Route
            path="admin"
            element={guardConsolePage(
              "admin",
              <SystemAdminPortal
                state={state}
                runAction={runAction}
                onOrganizationCreated={(createdOrgId) => {
                  if (!selectedOrgId) {
                    setSelectedOrgId(createdOrgId);
                  }
                }}
              />,
            )}
          />
          <Route path="audit" element={guardConsolePage("events", <AuditTrailPortal state={state} />)} />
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
          reasonText={revokeReasonText}
          onReasonChange={setRevokeReasonText}
          onClose={() => setRevokeTarget(null)}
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
