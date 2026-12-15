import { useState, type FormEvent } from "react";
import { BrandLogo } from "../../components/ui/BrandLogo";
import type { UserRole } from "../../domain";
import { DEMO_ACCOUNTS } from "../../services";

interface LoginPageProps {
  isSubmitting: boolean;
  authError: string | null;
  redirectPath?: string | null;
  onSubmit: (credentials: { email: string; password: string }) => void;
  onClearError: () => void;
  onBackToPublic: () => void;
}

const DEV_QUICK_FILL_ROLES: Array<{ role: UserRole; label: string }> = [
  { role: "ISSUER_APPROVER", label: "Người Duyệt" },
  { role: "ISSUER_OPERATOR", label: "Chuyên viên" },
  { role: "AUDITOR", label: "Kiểm toán" },
  { role: "SYSTEM_ADMIN", label: "Quản trị" },
  { role: "HOLDER", label: "Học viên" },
];

export function LoginPage({
  isSubmitting,
  authError,
  redirectPath,
  onSubmit,
  onClearError,
  onBackToPublic,
}: LoginPageProps) {
  const [email, setEmail] = useState<string>("");
  const [password, setPassword] = useState<string>("");
  const [showPassword, setShowPassword] = useState<boolean>(false);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (isSubmitting) return;
    onSubmit({ email: email.trim(), password });
  }

  function handleQuickFill(role: UserRole) {
    const account = DEMO_ACCOUNTS[role];
    setEmail(account.email);
    setPassword(account.password);
    onClearError();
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
              <span className="brand-subtitle">CỔNG ĐĂNG NHẬP HỆ THỐNG NỘI BỘ</span>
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
              <span className="eyebrow">XÁC THỰC TÀI KHOẢN NỘI BỘ</span>
              <h1>Đăng nhập Cổng Quản lý</h1>
              <p>
                Sử dụng tài khoản nội bộ được cấp quyền để truy cập bảng điều khiển phát hành,
                kiểm toán và quản trị đơn vị.
              </p>
            </div>
          </div>

          {redirectPath && (
            <div className="auth-redirect-note">
              <span>Đích truy cập sau khi đăng nhập:</span>
              <code>{redirectPath}</code>
            </div>
          )}

          <div className="auth-section">
            <label className="form-field">
              <span>Email tài khoản</span>
              <input
                type="email"
                autoComplete="username"
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value);
                  if (authError) onClearError();
                }}
                placeholder="name@organization.edu.vn"
                required
              />
            </label>

            <label className="form-field">
              <span>Mật khẩu</span>
              <div className="password-input-wrap">
                <input
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  minLength={6}
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    if (authError) onClearError();
                  }}
                  placeholder="Nhập mật khẩu tối thiểu 6 ký tự..."
                  required
                />
                <button
                  type="button"
                  className="password-toggle-btn"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                >
                  {showPassword ? "Ẩn" : "Hiện"}
                </button>
              </div>
            </label>

            {authError && (
              <div className="inline-error" role="alert">
                {authError}
              </div>
            )}
          </div>

          {import.meta.env.DEV && (
            <div className="dev-quickfill-box">
              <div className="dev-quickfill-head">
                <span className="eyebrow">MÔI TRƯỜNG DEV · ĐIỀN NHANH TÀI KHOẢN MẪU</span>
                <small>Chỉ điền sẵn biểu mẫu từ seed --demo, vẫn xác thực qua POST /v1/auth/login</small>
              </div>
              <div className="dev-quickfill-grid">
                {DEV_QUICK_FILL_ROLES.map((item) => (
                  <button
                    key={item.role}
                    type="button"
                    className="dev-quickfill-chip"
                    onClick={() => handleQuickFill(item.role)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="auth-gate-actions">
            <button type="button" className="btn-secondary" onClick={onBackToPublic}>
              ← Về Website Công khai
            </button>
            <button type="submit" className="btn-primary" disabled={isSubmitting}>
              {isSubmitting ? "Đang xác thực..." : "Đăng nhập →"}
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
