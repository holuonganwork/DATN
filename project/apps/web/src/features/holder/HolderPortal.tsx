import { useMemo, useState } from "react";
import {
  credentialStatusLabels,
  type Credential,
  type Organization,
  type SessionUser,
} from "../../domain";
import { formatDateTime, shortHash } from "../../services";

interface HolderPortalProps {
  session: SessionUser;
  credentials: Credential[];
  organizations: Organization[];
  onOpenCredentialDetail: (credentialId: string) => void;
  onSelectCredentialForVerify: (credential: Credential) => void;
  onDownloadPdf: (credential: Credential) => void;
  onDownloadPackage: (credential: Credential) => void;
  onCopyVerifyLink: (code: string) => void;
}

export function HolderPortal({
  session,
  credentials,
  organizations,
  onOpenCredentialDetail,
  onSelectCredentialForVerify,
  onDownloadPdf,
  onDownloadPackage,
  onCopyVerifyLink,
}: HolderPortalProps) {
  const [searchText, setSearchText] = useState<string>("");

  const orgNameById = useMemo(
    () => new Map(organizations.map((org) => [org.id, org.displayName])),
    [organizations],
  );

  const filtered = useMemo(() => {
    if (!searchText.trim()) return credentials;
    const q = searchText.trim().toLowerCase();
    return credentials.filter(
      (cred) =>
        cred.code.toLowerCase().includes(q) ||
        cred.course.toLowerCase().includes(q) ||
        cred.courseCode.toLowerCase().includes(q) ||
        cred.score.toLowerCase().includes(q),
    );
  }, [credentials, searchText]);

  return (
    <div className="panel-card">
      <div className="panel-head">
        <div>
          <span className="eyebrow">CỔNG HỌC VIÊN (HOLDER PORTAL)</span>
          <h2>Chứng chỉ đào tạo của {session.displayName}</h2>
          <p>
            Danh sách chứng chỉ chính thức đã được xác nhận neo trên hệ thống. Bạn có thể xem mã QR,
            tải bản in PDF và tải gói JSON để chia sẻ cho nhà tuyển dụng xác thực độc lập.
          </p>
        </div>

        <div className="toolbar-row">
          <input
            type="search"
            className="search-input"
            placeholder="Tìm theo mã chứng chỉ, khóa học..."
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="empty-state">
          <strong>Chưa có chứng chỉ nào phù hợp.</strong>
          <p>
            Khi đơn vị đào tạo phát hành và xác nhận lô chứng chỉ có mã học viên của bạn, chứng chỉ
            sẽ tự động hiển thị tại đây.
          </p>
        </div>
      ) : (
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Mã chứng chỉ</th>
                <th>Đơn vị &amp; Khóa đào tạo</th>
                <th>Kết quả &amp; Ngày cấp</th>
                <th>PDF SHA-256</th>
                <th>Trạng thái</th>
                <th className="text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((cred) => (
                <tr key={cred.id}>
                  <td>
                    <code>{cred.code}</code>
                    <div className="cell-sub">Mã HV: {cred.subjectRef}</div>
                  </td>
                  <td>
                    <strong>{cred.course}</strong>
                    <div className="cell-sub">
                      {cred.courseCode} · {orgNameById.get(cred.organizationId) ?? cred.organizationId}
                    </div>
                  </td>
                  <td>
                    <strong>{cred.score}</strong>
                    <div className="cell-sub">{formatDateTime(cred.issuedAt)}</div>
                  </td>
                  <td>
                    <code>{cred.pdfSha256 ? shortHash(cred.pdfSha256, 8, 6) : "Chưa gắn PDF"}</code>
                    <div className="cell-sub">{cred.pdfFileName ?? `${cred.code}.pdf`}</div>
                  </td>
                  <td>
                    <span
                      className={`status-pill ${
                        cred.status === "ISSUED"
                          ? "tone-valid"
                          : cred.status === "REVOKED"
                            ? "tone-danger"
                            : "tone-warn"
                      }`}
                    >
                      {credentialStatusLabels[cred.status]}
                    </span>
                  </td>
                  <td className="text-right">
                    <div className="table-actions">
                      <button
                        type="button"
                        className="btn-secondary btn-xs"
                        onClick={() => onOpenCredentialDetail(cred.id)}
                      >
                        Phôi &amp; QR
                      </button>
                      <button
                        type="button"
                        className="btn-primary btn-xs"
                        onClick={() => onDownloadPdf(cred)}
                      >
                        Tải PDF
                      </button>
                      <button
                        type="button"
                        className="btn-secondary btn-xs"
                        onClick={() => onDownloadPackage(cred)}
                      >
                        Tải .json
                      </button>
                      <button
                        type="button"
                        className="btn-secondary btn-xs"
                        onClick={() => onCopyVerifyLink(cred.code)}
                      >
                        Copy link
                      </button>
                      <button
                        type="button"
                        className="btn-secondary btn-xs"
                        onClick={() => onSelectCredentialForVerify(cred)}
                      >
                        Kiểm định
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
