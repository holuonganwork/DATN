import {
  canAccessConsolePage,
  getDefaultConsolePage,
  issuanceModeLabels,
  roleLabels,
  type ConsolePage,
  type IssuanceMode,
  type Organization,
  type SessionUser,
  type TrustedChain,
  type WalletConnectionState,
} from "../../domain";
import { shortHash } from "../../services";
import { BrandLogo } from "../ui/BrandLogo";

interface ConsoleSidebarProps {
  consolePage: ConsolePage;
  session: SessionUser;
  issuanceMode: IssuanceMode;
  wallet: WalletConnectionState;
  isLoggingOut: boolean;
  organizations: Organization[];
  selectedOrg: Organization | null;
  orgBatchesCount: number;
  orgCredentialsCount: number;
  catalogCount: number;
  eventsCount: number;
  primaryChain: TrustedChain;
  onSelectConsolePage: (page: ConsolePage) => void;
  onSelectOrganization: (orgId: string) => void;
  onLogout: () => void;
  onBackToPublic: () => void;
}

export function ConsoleSidebar({
  consolePage,
  session,
  issuanceMode,
  wallet,
  isLoggingOut,
  organizations,
  selectedOrg,
  orgBatchesCount,
  orgCredentialsCount,
  catalogCount,
  eventsCount,
  primaryChain,
  onSelectConsolePage,
  onSelectOrganization,
  onLogout,
  onBackToPublic,
}: ConsoleSidebarProps) {
  const allIssuerItems: Array<{ page: ConsolePage; label: string; count?: number }> = [
    { page: "overview", label: "Tổng quan Đơn vị" },
    { page: "batches", label: "Lô phát hành (Batches)", count: orgBatchesCount },
    { page: "credentials", label: "Sổ Chứng chỉ (Credentials)", count: orgCredentialsCount },
    { page: "catalog", label: "Khóa học & Học viên", count: catalogCount },
  ];
  const issuerItems = allIssuerItems.filter((item) => canAccessConsolePage(session.role, item.page));

  const allGovernanceItems: Array<{ page: ConsolePage; label: string; count?: number }> = [
    { page: "admin", label: "Quản trị Tổ chức (Admin)", count: organizations.length },
    { page: "events", label: "Nhật ký Kiểm toán (Audit Trail)", count: eventsCount },
  ];
  const governanceItems = allGovernanceItems.filter((item) =>
    canAccessConsolePage(session.role, item.page),
  );

  const holderItems: Array<{ page: ConsolePage; label: string; count?: number }> = (
    [{ page: "holder" as ConsolePage, label: "Chứng chỉ của tôi", count: orgCredentialsCount }]
  ).filter((item) => canAccessConsolePage(session.role, item.page));

  const homeConsolePage = getDefaultConsolePage(session.role);

  return (
    <aside className="app-sidebar" aria-label="Điều hướng Bảng điều khiển Nội bộ">
      <div className="sidebar-brand">
        <button
          type="button"
          className="brand-home-link"
          onClick={() => onSelectConsolePage(homeConsolePage)}
        >
          <BrandLogo size={36} />
          <div className="brand-title-box">
            <div className="brand-title-row">
              <span className="brand-name">CertChain</span>
              <span className="brand-version-pill">CONSOLE</span>
            </div>
            <span className="brand-subtitle">CỔNG QUẢN LÝ & PHÁT HÀNH</span>
          </div>
        </button>
      </div>

      <div className="sidebar-session-card">
        <div className="session-role-row">
          <span className="eyebrow">PHIÊN ĐĂNG NHẬP</span>
          <button
            type="button"
            className="session-switch-btn"
            onClick={onLogout}
            disabled={isLoggingOut}
          >
            {isLoggingOut ? "Đang thoát..." : "Đăng xuất"}
          </button>
        </div>

        <strong className="session-role-name">{session.displayName}</strong>
        <div className="session-user-meta">
          <span>{session.email}</span>
          <code>{roleLabels[session.role]}</code>
        </div>

        <div className="sidebar-org-field">
          <span>Đơn vị Đào tạo làm việc</span>
          {organizations.length > 1 ? (
            <select
              aria-label="Đơn vị Đào tạo làm việc"
              value={selectedOrg?.id ?? ""}
              onChange={(event) => onSelectOrganization(event.target.value)}
            >
              {organizations.map((org) => (
                <option key={org.id} value={org.id}>
                  {org.code} — {org.displayName}
                </option>
              ))}
            </select>
          ) : organizations.length === 1 ? (
            <div className="session-org-static">
              {organizations[0].code} — {organizations[0].displayName}
            </div>
          ) : (
            <div className="cell-sub">Chưa có tổ chức đào tạo nào</div>
          )}
        </div>

        <div className="session-wallet-strip">
          <span>{issuanceModeLabels[issuanceMode]}</span>
          <code>
            {wallet.connected && wallet.address
              ? `${shortHash(wallet.address, 6, 4)} (Chain ${wallet.chainId ?? "?"})`
              : wallet.available
                ? "Ví: Chưa kết nối"
                : "Chưa cài ví EIP-1193"}
          </code>
        </div>
      </div>

      <nav className="sidebar-nav">
        {holderItems.length > 0 && (
          <div className="sidebar-nav-group">
            <span className="sidebar-group-label">CỔNG HỌC VIÊN</span>
            {holderItems.map((item) => (
              <button
                key={item.page}
                type="button"
                className={consolePage === item.page ? "sidebar-link active" : "sidebar-link"}
                onClick={() => onSelectConsolePage(item.page)}
              >
                <span>{item.label}</span>
                {item.count !== undefined && <span className="nav-counter">{item.count}</span>}
              </button>
            ))}
          </div>
        )}

        {issuerItems.length > 0 && (
          <div className="sidebar-nav-group">
            <span className="sidebar-group-label">VẬN HÀNH ĐƠN VỊ (ISSUER)</span>
            {issuerItems.map((item) => (
              <button
                key={item.page}
                type="button"
                className={consolePage === item.page ? "sidebar-link active" : "sidebar-link"}
                onClick={() => onSelectConsolePage(item.page)}
              >
                <span>{item.label}</span>
                {item.count !== undefined && <span className="nav-counter">{item.count}</span>}
              </button>
            ))}
          </div>
        )}

        {governanceItems.length > 0 && (
          <div className="sidebar-nav-group">
            <span className="sidebar-group-label">QUẢN TRỊ & KIỂM TOÁN</span>
            {governanceItems.map((item) => (
              <button
                key={item.page}
                type="button"
                className={consolePage === item.page ? "sidebar-link active" : "sidebar-link"}
                onClick={() => onSelectConsolePage(item.page)}
              >
                <span>{item.label}</span>
                {item.count !== undefined && <span className="nav-counter">{item.count}</span>}
              </button>
            ))}
          </div>
        )}
      </nav>

      <div className="sidebar-footer">
        <div className="sidebar-network-box">
          <span className="live-indicator">
            <span className="live-dot" />
            {issuanceModeLabels[issuanceMode]} · Chain {primaryChain.chainId}
          </span>
          <code>Anchor ref: {shortHash(primaryChain.registryAddress, 8, 6)}</code>
        </div>

        <button type="button" className="btn-secondary full-width" onClick={onBackToPublic}>
          ← Về Website Công khai
        </button>
      </div>
    </aside>
  );
}
