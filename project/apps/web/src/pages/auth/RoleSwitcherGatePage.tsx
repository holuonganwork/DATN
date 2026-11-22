import type { FormEvent } from "react";
import { BrandLogo } from "../../components/ui/BrandLogo";
import { roleDescriptions, roleLabels, type UserRole } from "../../domain";
import { DEMO_ACCOUNTS } from "../../services";

interface RoleSwitcherGateViewProps {
  selectedRole: UserRole;
  isSubmitting: boolean;
  redirectPath?: string | null;
  onSelectRole: (role: UserRole) => void;
  onContinue: (role: UserRole) => void;
  onBackToPublic: () => void;
}

export function RoleSwitcherGateView({
  selectedRole,
  isSubmitting,
  redirectPath,
  onSelectRole,
  onContinue,
  onBackToPublic,
}: RoleSwitcherGateViewProps) {
  const roles: UserRole[] = ["ISSUER_APPROVER", "ISSUER_OPERATOR", "AUDITOR", "SYSTEM_ADMIN"];
  const demoAccount = DEMO_ACCOUNTS[selectedRole];
  const scopeSummary =
    selectedRole === "SYSTEM_ADMIN"
      ? "Toàn hệ thống (quản trị danh bạ tổ chức đào tạo)"
      : "Đơn vị đào tạo mặc định gắn theo tài khoản demo";

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (isSubmitting) return;
    onContinue(selectedRole);
  }

  return (
    <div className="auth-gate-screen">
      <header className="auth-gate-topbar">
        <div className="site-container auth-gate-topbar-inner">
          <button type="button" className="brand-home-link" onClick={onBackToPublic}>
            <BrandLogo size={36} />
            <div className="brand-title-box">
              <div className="brand-title-row">
                <span className="brand-name">CertChain</span>
                <span className="brand-version-pill">ACCESS GATE</span>
              </div>
              <span className="brand-subtitle">CỔNG ĐĂNG NHẬP & CHỌN VAI TRÒ VẬN HÀNH</span>
            </div>
          </button>

          <div className="button-row">
            <button type="button" className="btn-secondary btn-sm" onClick={onBackToPublic}>
              ← Quay lại Website Công khai
            </button>
          </div>
        </div>
      </header>

      <main className="auth-gate-main">
        <form className="auth-gate-card" onSubmit={handleSubmit}>
          <div className="auth-gate-head">
            <BrandLogo size={48} />
            <div>
              <span className="eyebrow">XÁC THỰC PHIÊN LÀM VIỆC NỘI BỘ</span>
              <h1>Chọn Vai trò truy cập Bảng điều khiển</h1>
              <p>
                Hệ thống sẽ tự động đăng nhập Backend API bằng tài khoản demo tương ứng với vai trò
                được chọn và cấp JWT phiên làm việc trong bộ nhớ.
              </p>
            </div>
          </div>

          <div className="auth-section">
            <span className="auth-step-label">1. Chọn Vai trò vận hành (Role)</span>
            <div className="role-cards-grid">
              {roles.map((r) => (
                <button
                  key={r}
                  type="button"
                  className={selectedRole === r ? "role-select-card active" : "role-select-card"}
                  onClick={() => onSelectRole(r)}
                >
                  <div className="role-card-top">
                    <strong>{roleLabels[r]}</strong>
                    <span className="role-code-tag">{r}</span>
                  </div>
                  <p>{roleDescriptions[r]}</p>
                </button>
              ))}
            </div>
          </div>

          <div className="auth-section">
            <span className="auth-step-label">2. Thông tin Tài khoản Demo & Phạm vi Đơn vị</span>
            <div className="form-grid-2">
              <div className="auth-wallet-preview">
                <span>Tài khoản demo sẽ đăng nhập</span>
                <code>{demoAccount.email}</code>
                <small>Gọi POST /v1/auth/login với dữ liệu seed (--demo)</small>
              </div>

              <div className="auth-wallet-preview">
                <span>Đơn vị & Chế độ phát hành</span>
                <strong>{scopeSummary}</strong>
                <small>
                  Chế độ off-chain · Quản lý ví EVM sẽ cấu hình ở giai đoạn on-chain (T-004/T-005)
                </small>
                {redirectPath && (
                  <small>
                    Sau khi đăng nhập sẽ mở: <code>{redirectPath}</code>
                  </small>
                )}
              </div>
            </div>
          </div>

          <div className="auth-gate-actions">
            <button type="button" className="btn-secondary" onClick={onBackToPublic}>
              ← Hủy & Về Website Công khai
            </button>
            <button type="submit" className="btn-primary" disabled={isSubmitting}>
              {isSubmitting
                ? "Đang đăng nhập Backend..."
                : `Tiếp tục vào Bảng điều khiển (${roleLabels[selectedRole]}) →`}
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
