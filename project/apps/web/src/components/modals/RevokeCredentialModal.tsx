import type { FormEvent } from "react";
import {
  blockchainTxStatusLabels,
  type BlockchainTransaction,
  type Credential,
  type IssuanceMode,
} from "../../domain";
import { buildExplorerTxUrl, shortHash } from "../../services";

interface RevokeCredentialModalProps {
  target: Credential;
  issuanceMode: IssuanceMode;
  reasonText: string;
  isSubmitting: boolean;
  txState: BlockchainTransaction | null;
  errorMessage: string | null;
  onReasonChange: (value: string) => void;
  onClose: () => void;
  onSubmit: (event: FormEvent) => void;
}

export function RevokeCredentialModal({
  target,
  issuanceMode,
  reasonText,
  isSubmitting,
  txState,
  errorMessage,
  onReasonChange,
  onClose,
  onSubmit,
}: RevokeCredentialModalProps) {
  const isOnChain = issuanceMode !== "OFF_CHAIN";
  const explorerUrl = txState?.txHash ? buildExplorerTxUrl(target.chainId, txState.txHash) : null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <form className="modal-sheet" onSubmit={onSubmit}>
        <div className="modal-header">
          <div>
            <span className="eyebrow">
              {isOnChain ? "THU HỒI CHỨNG CHỈ ON-CHAIN (UC-08)" : "THU HỒI CHỨNG CHỈ OFF-CHAIN (UC-08)"}
            </span>
            <h3>Thu hồi chứng chỉ {target.code}</h3>
          </div>
          <button type="button" className="btn-ghost" onClick={onClose} disabled={isSubmitting}>
            Đóng ✕
          </button>
        </div>

        <p className="modal-lead">
          {isOnChain ? (
            <>
              Hành động thu hồi sẽ yêu cầu ví EVM ký giao dịch và ghi nhận trạng thái{" "}
              <code>REVOKED</code> lên hợp đồng thông minh cho học viên{" "}
              <strong>{target.holder}</strong>.
            </>
          ) : (
            <>
              Hành động thu hồi sẽ cập nhật trạng thái <code>REVOKED</code> trên sổ đăng ký cho học
              viên <strong>{target.holder}</strong>.
            </>
          )}
        </p>

        {txState && (
          <div className="onchain-tx-banner">
            <div className="onchain-tx-head">
              <strong>Trạng thái giao dịch thu hồi</strong>
              <span
                className={`status-pill ${
                  txState.status === "CONFIRMED"
                    ? "tone-valid"
                    : txState.status === "FAILED"
                      ? "tone-danger"
                      : "tone-warn"
                }`}
              >
                {blockchainTxStatusLabels[txState.status]}
              </span>
            </div>
            {txState.txHash && (
              <div className="tx-hash-line">
                <code>{shortHash(txState.txHash, 10, 8)}</code>
                {explorerUrl && (
                  <a href={explorerUrl} target="_blank" rel="noreferrer">
                    Explorer ↗
                  </a>
                )}
              </div>
            )}
          </div>
        )}

        {errorMessage && <div className="inline-error">{errorMessage}</div>}

        <label className="form-field">
          <span>Lý do thu hồi chính thức (bắt buộc)</span>
          <textarea
            rows={3}
            value={reasonText}
            onChange={(event) => onReasonChange(event.target.value)}
            placeholder="Nhập lý do thu hồi chứng chỉ..."
            disabled={isSubmitting}
            required
          />
        </label>

        <div className="modal-actions">
          <button type="button" className="btn-secondary" onClick={onClose} disabled={isSubmitting}>
            Giữ nguyên hiệu lực
          </button>
          <button type="submit" className="btn-danger" disabled={isSubmitting}>
            {isSubmitting
              ? "Đang ký & xử lý..."
              : isOnChain
                ? "Ký & Xác nhận Thu hồi On-chain"
                : "Xác nhận Thu hồi"}
          </button>
        </div>
      </form>
    </div>
  );
}
