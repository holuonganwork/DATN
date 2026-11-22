import { useState, type FormEvent } from "react";
import { organizationStatusLabels, type AppState, type RunAction, type UserRole } from "../../domain";
import { createIssuer, updateIssuerStatus } from "../../services";

interface SystemAdminPortalProps {
  state: AppState;
  role: UserRole;
  runAction: RunAction;
  onSwitchToAdminGate: () => void;
  onOrganizationCreated: (orgId: string) => void;
}

export function SystemAdminPortal({
  state,
  role,
  runAction,
  onSwitchToAdminGate,
  onOrganizationCreated,
}: SystemAdminPortalProps) {
  const [orgCode, setOrgCode] = useState<string>("");
  const [orgLegalName, setOrgLegalName] = useState<string>("");
  const [orgDisplayName, setOrgDisplayName] = useState<string>("");
  const [orgVerificationRef, setOrgVerificationRef] = useState<string>("");

  async function handleRegisterOrg(event: FormEvent) {
    event.preventDefault();
    const created = await runAction(
      () =>
        createIssuer({
          code: orgCode,
          legalName: orgLegalName,
          displayName: orgDisplayName,
          verificationRef: orgVerificationRef,
        }),
      (org) =>
        `Đã tiếp nhận hồ sơ tổ chức ${org.displayName} (${org.code}) ở trạng thái chờ thẩm định.`,
    );
    if (!created) return;
    onOrganizationCreated(created.id);
    setOrgCode("");
    setOrgLegalName("");
    setOrgDisplayName("");
    setOrgVerificationRef("");
  }

  return (
    <div className="page-stack">
      <div className="page-title-bar">
        <div>
          <span className="eyebrow">QUẢN TRỊ HỆ THỐNG (UC-01)</span>
          <h1>Quản lý Đơn vị Đào tạo & Trạng thái Hoạt động</h1>
        </div>
        {role !== "SYSTEM_ADMIN" && (
          <button type="button" className="btn-secondary" onClick={onSwitchToAdminGate}>
            Đăng nhập vai trò Quản trị Hệ thống
          </button>
        )}
      </div>

      <div className="admin-grid">
        <div className="panel-card">
          <div className="panel-head">
            <div>
              <span className="eyebrow">DANH BẠ TỔ CHỨC ĐÀO TẠO</span>
              <h2>Trạng thái Pháp nhân & Quyền phát hành</h2>
            </div>
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Mã</th>
                  <th>Tên tổ chức & Hồ sơ pháp lý</th>
                  <th>Ví EVM ủy quyền</th>
                  <th>Trạng thái</th>
                  <th className="text-right">Thao tác quản trị</th>
                </tr>
              </thead>
              <tbody>
                {state.organizations.length === 0 ? (
                  <tr>
                    <td colSpan={5}>
                      <div className="empty-state-cell">
                        <strong>Chưa có tổ chức đào tạo nào trong hệ thống.</strong>
                        <span>Hãy điền biểu mẫu bên phải để đăng ký tổ chức đầu tiên.</span>
                      </div>
                    </td>
                  </tr>
                ) : (
                  state.organizations.map((org) => (
                    <tr key={org.id}>
                      <td>
                        <code className="code-strong">{org.code}</code>
                      </td>
                      <td>
                        <strong>{org.displayName}</strong>
                        <div className="cell-sub">
                          {org.legalName} · Hồ sơ: {org.verificationRef ?? "Chưa cập nhật"}
                        </div>
                      </td>
                      <td>
                        <span className="cell-sub">
                          Cấu hình ở giai đoạn on-chain (T-004/T-005)
                        </span>
                      </td>
                      <td>
                        <span
                          className={`status-pill ${
                            org.status === "ACTIVE"
                              ? "tone-valid"
                              : org.status === "PENDING"
                                ? "tone-warn"
                                : "tone-danger"
                          }`}
                        >
                          {organizationStatusLabels[org.status]}
                        </span>
                      </td>
                      <td className="text-right">
                        <div className="table-actions">
                          {org.status !== "ACTIVE" && (
                            <button
                              type="button"
                              className="btn-secondary btn-xs"
                              onClick={() =>
                                void runAction(
                                  () => updateIssuerStatus(org.id, "ACTIVE"),
                                  `Đã kích hoạt tổ chức ${org.code}.`,
                                )
                              }
                            >
                              Kích hoạt (ACTIVE)
                            </button>
                          )}
                          {org.status === "ACTIVE" && (
                            <button
                              type="button"
                              className="btn-danger-outline btn-xs"
                              onClick={() =>
                                void runAction(
                                  () => updateIssuerStatus(org.id, "SUSPENDED"),
                                  `Đã tạm ngưng quyền phát hành của ${org.code}.`,
                                )
                              }
                            >
                              Tạm ngưng
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="admin-forms-col">
          <form className="panel-card" onSubmit={(event) => void handleRegisterOrg(event)}>
            <span className="eyebrow">ĐĂNG KÝ TỔ CHỨC MỚI</span>
            <h3>Tiếp nhận Đơn vị Đào tạo</h3>

            <div className="form-grid-2">
              <label className="form-field">
                <span>Mã định danh (Code)</span>
                <input
                  value={orgCode}
                  onChange={(event) => setOrgCode(event.target.value)}
                  placeholder="VD: VNU-UET..."
                  required
                />
              </label>
              <label className="form-field">
                <span>Mã hồ sơ / Quyết định</span>
                <input
                  value={orgVerificationRef}
                  onChange={(event) => setOrgVerificationRef(event.target.value)}
                  placeholder="Mã hồ sơ (tùy chọn)..."
                />
              </label>
            </div>

            <label className="form-field">
              <span>Tên hiển thị ngắn gọn</span>
              <input
                value={orgDisplayName}
                onChange={(event) => setOrgDisplayName(event.target.value)}
                placeholder="Nhập tên hiển thị..."
                required
              />
            </label>

            <label className="form-field">
              <span>Tên pháp nhân đầy đủ</span>
              <input
                value={orgLegalName}
                onChange={(event) => setOrgLegalName(event.target.value)}
                placeholder="Nhập tên pháp nhân đầy đủ..."
                required
              />
            </label>

            <button type="submit" className="btn-primary full-width">
              Đăng ký Tổ chức Đào tạo
            </button>
          </form>

          <div className="panel-card">
            <span className="eyebrow">ỦY QUYỀN ĐỊA CHỈ VÍ KÝ SỐ</span>
            <h3>Chờ tích hợp giai đoạn On-chain</h3>
            <p className="panel-desc">
              Backend hiện đang vận hành ở chế độ <code>ISSUANCE_MODE=offchain</code> (T-023). Chức
              năng cấp phép và thu hồi địa chỉ ví EVM của đơn vị đào tạo sẽ được kích hoạt ở giai
              đoạn tích hợp Smart Contract (<code>T-004</code> / <code>T-005</code>).
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
