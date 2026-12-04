import type { ChangeEvent, FormEvent } from "react";
import {
  resolveVerificationVerdictMeta,
  type AppState,
  type CredentialPackage,
  type VerificationReport,
  type VerifierMode,
} from "../../domain";
import { downloadCredentialPackageJson, formatDateTime, shortHash } from "../../services";

interface PublicVerifierViewProps {
  state: AppState;
  verifierMode: VerifierMode;
  onVerifierModeChange: (mode: VerifierMode) => void;
  lookupCode: string;
  onLookupCodeChange: (code: string) => void;
  onRunCodeSearch: (code: string) => void;
  activePackage: CredentialPackage | null;
  inspectorJsonText: string;
  jsonParseError: string | null;
  inspectorDirty: boolean;
  isVerifying: boolean;
  verificationError: string | null;
  uploadedFileName: string | null;
  uploadedFileHash: string | undefined;
  verificationReport: VerificationReport | null;
  onOpenDetail: (credentialId: string) => void;
  onCopyVerifyLink: (code: string) => void;
  onInspectorTextChange: (text: string) => void;
  onJsonFileUpload: (event: ChangeEvent<HTMLInputElement>) => void;
  onAttachmentFileUpload: (event: ChangeEvent<HTMLInputElement>) => void;
  onClearAttachment: () => void;
}

export function PublicVerifierView({
  state,
  verifierMode,
  onVerifierModeChange,
  lookupCode,
  onLookupCodeChange,
  onRunCodeSearch,
  activePackage,
  inspectorJsonText,
  jsonParseError,
  inspectorDirty,
  isVerifying,
  verificationError,
  uploadedFileName,
  uploadedFileHash,
  verificationReport,
  onOpenDetail,
  onCopyVerifyLink,
  onInspectorTextChange,
  onJsonFileUpload,
  onAttachmentFileUpload,
  onClearAttachment,
}: PublicVerifierViewProps) {
  const verdict = verificationReport ? resolveVerificationVerdictMeta(verificationReport) : null;
  const matchedCred = verificationReport?.credential;
  const issuerName =
    matchedCred?.organization.displayName ??
    state.organizations.find((o) => o.id === activePackage?.payload.issuerId)?.displayName ??
    activePackage?.payload.issuerId;
  const canOpenDetail = Boolean(
    matchedCred && state.credentials.some((c) => c.id === matchedCred.id),
  );

  function handleSearchForm(event: FormEvent) {
    event.preventDefault();
    onRunCodeSearch(lookupCode);
  }

  return (
    <div className="page-stack">
      <div className="page-title-bar">
        <div>
          <span className="eyebrow">CỔNG XÁC THỰC ĐỘC LẬP (UC-07)</span>
          <h1>Kiểm định Mật mã &amp; Trạng thái Chứng chỉ qua Backend API</h1>
        </div>
        <div className="segmented-tabs">
          <button
            type="button"
            className={verifierMode === "lookup" ? "seg-btn active" : "seg-btn"}
            onClick={() => onVerifierModeChange("lookup")}
          >
            1. Tra cứu Mã / Tải File
          </button>
          <button
            type="button"
            className={verifierMode === "inspector" ? "seg-btn active" : "seg-btn"}
            onClick={() => {
              if (!inspectorJsonText && activePackage) {
                onInspectorTextChange(JSON.stringify(activePackage, null, 2));
              }
              onVerifierModeChange("inspector");
            }}
          >
            2. Payload &amp; File Inspector
          </button>
        </div>
      </div>

      <div className="verifier-layout">
        <div className="panel-card">
          {verifierMode === "lookup" ? (
            <>
              <div className="panel-head">
                <div>
                  <span className="eyebrow">PHƯƠNG THỨC 1: TRA CỨU THEO MÃ ĐỊNH DANH</span>
                  <h2>Nhập mã chứng chỉ trên phôi hoặc mã QR</h2>
                </div>
              </div>

              <form className="search-bar" onSubmit={handleSearchForm}>
                <input
                  value={lookupCode}
                  onChange={(event) => onLookupCodeChange(event.target.value)}
                  placeholder="Nhập mã định danh chứng chỉ..."
                  aria-label="Mã chứng chỉ"
                />
                <button type="submit" className="btn-primary" disabled={isVerifying}>
                  {isVerifying ? "Đang xác thực..." : "Xác thực ngay"}
                </button>
              </form>

              <div className="divider-line" />

              <div className="upload-grid-2">
                <div className="upload-box">
                  <span className="eyebrow">PHƯƠNG THỨC 2: GÓI CHỨNG CHỈ (.JSON)</span>
                  <h3>Tải file Credential Package</h3>
                  <p>
                    Gửi trực tiếp file <code>.json</code> chứa <code>payload + anchor + proof</code>{" "}
                    tới <code>POST /v1/verifications</code> để đối chiếu mật mã.
                  </p>
                  <label className="file-upload-btn">
                    <input type="file" accept=".json,application/json" onChange={onJsonFileUpload} />
                    <span>Chọn file .json từ máy tính</span>
                  </label>
                </div>

                <div className="upload-box">
                  <span className="eyebrow">PHƯƠNG THỨC 3: TÍNH BĂM FILE PDF (HIỂN THỊ)</span>
                  <h3>Tính mã băm SHA-256 của file PDF</h3>
                  <p>
                    Tính hàm băm SHA-256 trên trình duyệt để tham chiếu thủ công. Khi chưa bật kiểm
                    tra file đính kèm, bước <code>pdf_sha256</code> trả trạng thái{" "}
                    <code>SKIPPED</code>.
                  </p>
                  <div className="button-row">
                    <label className="file-upload-btn">
                      <input type="file" onChange={onAttachmentFileUpload} />
                      <span>Chọn file PDF / Bản in</span>
                    </label>
                  </div>
                  {uploadedFileName && (
                    <div className="uploaded-file-pill">
                      <div>
                        <strong>{uploadedFileName}</strong>
                        <code>SHA-256: {shortHash(uploadedFileHash ?? "", 14, 10)}</code>
                      </div>
                      <button type="button" className="btn-ghost" onClick={onClearAttachment}>
                        Gỡ
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="panel-head">
                <div>
                  <span className="eyebrow">TRÌNH KIỂM TRA CẤU TRÚC GÓI CHỨNG CHỈ</span>
                  <h2>Payload &amp; File Inspector (Backend Verification)</h2>
                </div>
                {matchedCred && (
                  <button
                    type="button"
                    className="btn-secondary btn-xs"
                    onClick={() => onRunCodeSearch(matchedCred.code)}
                  >
                    Tải lại gói gốc từ sổ
                  </button>
                )}
              </div>

              <p className="panel-desc">
                Dán nội dung tệp <code>CredentialPackage (.json)</code> vào khung bên dưới để gửi
                lên <code>POST /v1/verifications</code> kiểm tra trực tiếp <code>payload</code>,{" "}
                <code>anchor</code> và <code>proof</code> theo chuẩn RFC 8785.
              </p>

              <textarea
                className="json-editor"
                aria-label="Nội dung JSON Credential Package"
                rows={16}
                value={inspectorJsonText}
                onChange={(event) => onInspectorTextChange(event.target.value)}
                placeholder='{"payload": {...}, "anchor": {...}, "proof": {...}}'
                spellCheck={false}
              />

              {jsonParseError && <div className="inline-error">{jsonParseError}</div>}
            </>
          )}
        </div>

        <div className="panel-card">
          {isVerifying ? (
            <div className="verifier-empty-state">
              <span className="eyebrow">ĐANG XÁC THỰC</span>
              <h2>Đang đối chiếu mật mã &amp; trạng thái chứng chỉ...</h2>
              <p className="panel-desc">
                Hệ thống đang kiểm tra payload digest, nhánh Merkle và trạng thái phát hành/thu hồi.
              </p>
            </div>
          ) : verificationError ? (
            <div className="verdict-banner tone-danger">
              <div className="verdict-top">
                <span className="verdict-badge">KHÔNG THỂ KIỂM ĐỊNH (UNAVAILABLE)</span>
                {lookupCode && <span className="verdict-code">{lookupCode}</span>}
              </div>
              <h2>Không thể truy vấn kết quả xác thực từ máy chủ</h2>
              <p>{verificationError}</p>
            </div>
          ) : !verificationReport || !verdict ? (
            <div className="verifier-empty-state">
              <span className="eyebrow">
                {inspectorDirty ? "DỮ LIỆU ĐÃ THAY ĐỔI" : "TRẠNG THÁI CHỜ XÁC THỰC"}
              </span>
              <h2>
                {inspectorDirty
                  ? "Nội dung JSON vừa thay đổi — đang chờ đối chiếu lại"
                  : "Chưa có dữ liệu chứng chỉ được nạp để kiểm định"}
              </h2>
              <p className="panel-desc">
                {inspectorDirty
                  ? "Kết quả kiểm định trước đó đã được xóa để tránh hiển thị sai lệch. Chờ hệ thống đối chiếu hoặc sửa JSON cho đúng cấu trúc."
                  : "Vui lòng nhập mã định danh chứng chỉ ở khung bên trái và nhấn Xác thực ngay, hoặc tải lên tệp gói chứng chỉ .json để Backend thực hiện đối chiếu mật mã."}
              </p>
            </div>
          ) : (
            <>
              <div className={`verdict-banner tone-${verdict.tone}`}>
                <div className="verdict-top">
                  <span className="verdict-badge">{verdict.badge}</span>
                  <span className="verdict-code">
                    {matchedCred?.code ?? activePackage?.payload.credentialId ?? lookupCode}
                  </span>
                </div>
                <h2>{verdict.title}</h2>
                <p>{verdict.summary}</p>

                {matchedCred?.status === "REVOKED" && (
                  <div className="lineage-alert danger">
                    <strong>Lý do thu hồi ({formatDateTime(matchedCred.revokedAt)}):</strong>{" "}
                    {matchedCred.revokedReason ?? "Đơn vị đào tạo đã thu hồi trên sổ/hợp đồng"}
                  </div>
                )}

                {matchedCred?.status === "SUPERSEDED" && matchedCred.reissuedToCode && (
                  <div className="lineage-alert warn">
                    <span>
                      Chứng chỉ này đã được thay thế bởi bản cấp lại{" "}
                      <code>{matchedCred.reissuedToCode}</code>.
                    </span>
                    <button
                      type="button"
                      className="btn-secondary btn-xs"
                      onClick={() => onRunCodeSearch(matchedCred.reissuedToCode ?? "")}
                    >
                      Xem bản thay thế mới →
                    </button>
                  </div>
                )}

                {matchedCred?.reissuedFromId && (
                  <div className="lineage-alert info">
                    <span>
                      Đây là chứng chỉ cấp lại chính thức (kế thừa lịch sử từ bản gốc{" "}
                      <code>
                        {state.credentials.find((c) => c.id === matchedCred.reissuedFromId)?.code ??
                          matchedCred.reissuedFromId}
                      </code>
                      ).
                    </span>
                  </div>
                )}
              </div>

              {activePackage && (
                <div className="verified-summary-card">
                  <div className="summary-header">
                    <div>
                      <span className="eyebrow">THÔNG TIN CHỨNG CHỈ ĐANG KIỂM ĐỊNH</span>
                      <h3>{activePackage.payload.holder}</h3>
                    </div>
                    <div className="button-row">
                      {canOpenDetail && matchedCred && (
                        <button
                          type="button"
                          className="btn-secondary btn-xs"
                          onClick={() => onOpenDetail(matchedCred.id)}
                        >
                          Xem Phôi &amp; Mã QR
                        </button>
                      )}
                      {matchedCred && (
                        <button
                          type="button"
                          className="btn-secondary btn-xs"
                          onClick={() => onCopyVerifyLink(matchedCred.code)}
                        >
                          Sao chép link
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn-secondary btn-xs"
                        onClick={() =>
                          downloadCredentialPackageJson(
                            matchedCred?.code ?? activePackage.payload.credentialId,
                            activePackage,
                          )
                        }
                      >
                        Tải gói .json
                      </button>
                    </div>
                  </div>

                  <div className="summary-grid-3">
                    <div>
                      <span>Khóa đào tạo</span>
                      <strong>{activePackage.payload.courseName}</strong>
                    </div>
                    <div>
                      <span>Đơn vị cấp</span>
                      <strong>{issuerName}</strong>
                    </div>
                    <div>
                      <span>Kết quả &amp; Ngày cấp</span>
                      <strong>
                        {activePackage.payload.result} ·{" "}
                        {formatDateTime(activePackage.payload.issuedAt)}
                      </strong>
                    </div>
                  </div>
                </div>
              )}

              <div className="steps-section">
                <div className="steps-head">
                  <span className="eyebrow">
                    BÁO CÁO ĐỐI CHIẾU MẬT MÃ ({verificationReport.checks.length} BƯỚC)
                  </span>
                  <span>
                    Leaf: <code>{shortHash(activePackage?.proof.leaf, 10, 8)}</code>
                  </span>
                </div>

                {verificationReport.checks.length === 0 ? (
                  <p className="panel-desc">
                    Không tìm thấy gói chứng chỉ tương ứng với mã đã nhập trong sổ đăng ký hiện tại.
                  </p>
                ) : (
                  <div className="verify-step-list">
                    {verificationReport.checks.map((step, index) => {
                      const statusClass =
                        step.status === "PASS"
                          ? "pass"
                          : step.status === "SKIPPED"
                            ? "skip"
                            : "fail";
                      return (
                        <div
                          key={step.key || step.name || String(index)}
                          className={`verify-step-item ${statusClass}`}
                        >
                          <div className="step-num">{index + 1}</div>
                          <div className="step-body">
                            <div className="step-title-row">
                              <strong>{step.label}</strong>
                              <span className={`step-tag ${statusClass}`}>{step.status}</span>
                            </div>
                            <p>{step.detail}</p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
