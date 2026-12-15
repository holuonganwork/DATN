import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
  sanitizeConsoleRedirect,
  TRUSTED_CHAINS,
  type AppState,
  type BatchEntry,
  type ConsolePage,
  type PublicPage,
  type RunAction,
  type SessionUser,
} from "./domain";
import { SystemAdminPortal } from "./features/admin/SystemAdminPortal";
import { AuditTrailPortal } from "./features/audit/AuditTrailPortal";
import { HolderPortal } from "./features/holder/HolderPortal";
import { IssuerPortal } from "./features/issuer/IssuerPortal";
import {
  useAuthSession,
  useChainActions,
  usePublicVerifier,
  useToastNotice,
  useWalletConnection,
} from "./hooks";
import { LoginPage } from "./pages/auth/LoginPage";
import { ConsoleOverviewView } from "./pages/console/ConsoleOverviewPage";
import { PublicDirectoryView } from "./pages/public/PublicDirectoryPage";
import { PublicHomeView } from "./pages/public/PublicHomePage";
import { PublicStandardsView } from "./pages/public/PublicStandardsPage";
import { PublicVerifierView } from "./pages/public/PublicVerifierPage";
import { getBatch, loadWorkspace, type WorkspaceQueryParams } from "./services";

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
  const [detailCredentialId, setDetailCredentialId] = useState<string | null>(null);

  const batchDetailSeqRef = useRef<number>(0);
  const sessionRef = useRef<SessionUser | null>(null);

  const { notice, noticeHovered, setNoticeHovered, showNotice, dismissNotice } = useToastNotice();
  const { wallet, syncWalletSnapshot, handleConnectWallet, handleSwitchWalletChain } =
    useWalletConnection({ showNotice });

  async function refreshWorkspace(
    targetUser: SessionUser | null = sessionRef.current,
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
    if (!batchId || !sessionRef.current) {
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

  const {
    session,
    isAuthChecking,
    isLoggingIn,
    isLoggingOut,
    logoutError,
    authError,
    setAuthError,
    openPortal,
    handleLoginSubmit,
    handleLogout,
  } = useAuthSession({
    pathname: location.pathname,
    redirectTarget,
    navigate,
    showNotice,
    refreshWorkspace,
    onResetSelection: (nextOrgId) => {
      setSelectedOrgId(nextOrgId);
      setSelectedBatchId("");
      setSelectedBatchEntries([]);
    },
    onResetPagination: () => {
      setBatchesPage(1);
      setCredentialsPage(1);
      setLearnersPage(1);
      setAuditPage(1);
    },
  });
  sessionRef.current = session;

  const verifier = usePublicVerifier({
    isVerifyRoute,
    routeVerifyCode,
    navigate,
    showNotice,
  });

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

  const chainActions = useChainActions({
    issuanceMode: state.issuanceMode,
    wallet,
    handleConnectWallet,
    syncWalletSnapshot,
    selectedBatchId: selectedBatch?.id,
    activePackage: verifier.activePackage,
    handleCodeSearch: verifier.handleCodeSearch,
    refreshWorkspace: () => refreshWorkspace(),
    loadSelectedBatchDetails,
    runAction,
    showNotice,
  });

  function navigatePublic(page: PublicPage) {
    navigate(PUBLIC_ROUTES[page]);
  }

  function navigateConsole(page: ConsolePage) {
    navigate(CONSOLE_ROUTES[page]);
  }

  function getOrganizationName(orgId: string): string {
    return state.organizations.find((o) => o.id === orgId)?.displayName ?? orgId;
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
        headerQuickCode={verifier.headerQuickCode}
        onHeaderQuickCodeChange={verifier.setHeaderQuickCode}
        onHeaderQuickSubmit={verifier.handleHeaderQuickSubmit}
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
          headerQuickCode={verifier.headerQuickCode}
          onHeaderQuickCodeChange={verifier.setHeaderQuickCode}
          onHeaderQuickSubmit={verifier.handleHeaderQuickSubmit}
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
      verifierMode={verifier.verifierMode}
      onVerifierModeChange={verifier.setVerifierMode}
      lookupCode={verifier.lookupCode}
      onLookupCodeChange={verifier.setLookupCode}
      onRunCodeSearch={verifier.navigateToVerifyCode}
      activePackage={verifier.activePackage}
      inspectorJsonText={verifier.inspectorJsonText}
      jsonParseError={verifier.jsonParseError}
      inspectorDirty={verifier.inspectorDirty}
      isVerifying={verifier.isVerifying}
      verificationError={verifier.verificationError}
      uploadedFileName={verifier.uploadedFileName}
      uploadedFileHash={verifier.uploadedFileHash}
      verificationReport={verifier.verificationReport}
      onOpenDetail={(credId) => setDetailCredentialId(credId)}
      onCopyVerifyLink={(code) => void verifier.handleCopyVerifyLink(code)}
      onInspectorTextChange={verifier.handleInspectorTextChange}
      onJsonFileUpload={(ev) => void verifier.handleJsonFileUpload(ev)}
      onAttachmentFileUpload={(ev) => void verifier.handleAttachmentFileUpload(ev)}
      onClearAttachment={verifier.clearAttachment}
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
        publishTxState={chainActions.publishTxState}
        publishTxError={chainActions.publishTxError}
        isPublishingOnChain={chainActions.isPublishingOnChain}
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
        onPublishBatchOnChain={chainActions.handlePublishBatchOnChain}
        onSelectBatch={(batchId) => {
          setSelectedBatchId(batchId);
          chainActions.resetPublishTxState();
        }}
        runAction={runAction}
        onNotify={showNotice}
        onSelectCredentialForVerify={verifier.selectCredentialForVerify}
        onOpenCredentialDetail={(credId) => setDetailCredentialId(credId)}
        onOpenRevokeModal={chainActions.openRevokeModal}
        onOpenReissueModal={chainActions.openReissueModal}
        onDownloadPackage={(cred) => void verifier.handleDownloadPackage(cred)}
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
                lookupCode={verifier.lookupCode}
                onLookupCodeChange={verifier.setLookupCode}
                onQuickVerify={verifier.navigateToVerifyCode}
                onSelectCredential={verifier.selectCredentialForVerify}
                onOpenDetail={(credId) => setDetailCredentialId(credId)}
                onDownloadPackage={(cred) => void verifier.handleDownloadPackage(cred)}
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
                onSelectCredential={verifier.selectCredentialForVerify}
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
                  onSelectCredential={verifier.selectCredentialForVerify}
                  onOpenDetail={(credId) => setDetailCredentialId(credId)}
                />
              ) : (
                emptyOrgCard
              ),
            )}
          />
          <Route
            path="my-credentials"
            element={guardConsolePage(
              "holder",
              session ? (
                <HolderPortal
                  session={session}
                  credentials={state.credentials}
                  organizations={state.organizations}
                  onOpenCredentialDetail={(credId) => setDetailCredentialId(credId)}
                  onSelectCredentialForVerify={verifier.selectCredentialForVerify}
                  onDownloadPdf={(cred) => void verifier.handleDownloadPdf(cred)}
                  onDownloadPackage={(cred) => void verifier.handleDownloadPackage(cred)}
                  onCopyVerifyLink={(code) => void verifier.handleCopyVerifyLink(code)}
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
          onSendToVerify={verifier.selectCredentialForVerify}
          onDownloadPdf={(cred) => void verifier.handleDownloadPdf(cred)}
          onDownloadPackage={(cred) => void verifier.handleDownloadPackage(cred)}
          onCopyVerifyLink={(code) => void verifier.handleCopyVerifyLink(code)}
        />
      )}

      {chainActions.revokeTarget && (
        <RevokeCredentialModal
          target={chainActions.revokeTarget}
          issuanceMode={state.issuanceMode}
          reasonText={chainActions.revokeReasonText}
          isSubmitting={chainActions.isRevoking}
          txState={chainActions.revokeTxState}
          errorMessage={chainActions.revokeTxError}
          onReasonChange={chainActions.setRevokeReasonText}
          onClose={chainActions.closeRevokeModal}
          onSubmit={(ev) => void chainActions.handleConfirmRevoke(ev)}
        />
      )}

      {chainActions.reissueTarget && (
        <ReissueCredentialModal
          target={chainActions.reissueTarget}
          holderName={chainActions.reissueName}
          resultText={chainActions.reissueResultText}
          expiresAt={chainActions.reissueExpiresAt}
          reason={chainActions.reissueReason}
          onHolderNameChange={chainActions.setReissueName}
          onResultTextChange={chainActions.setReissueResultText}
          onExpiresAtChange={chainActions.setReissueExpiresAt}
          onReasonChange={chainActions.setReissueReason}
          onClose={chainActions.closeReissueModal}
          onSubmit={(ev) => void chainActions.handleConfirmReissue(ev)}
        />
      )}

      <ToastViewport
        notice={notice}
        noticeHovered={noticeHovered}
        onHoverChange={setNoticeHovered}
        onDismiss={dismissNotice}
      />
    </div>
  );
}

export default App;
