import { useState, type FormEvent } from "react";
import { CsvImportBox } from "../../components/ui/CsvImportBox";
import { PaginationBar } from "../../components/ui/PaginationBar";
import {
  BATCH_PIPELINE_STEPS,
  batchStatusLabels,
  blockchainTxStatusLabels,
  issuanceModeLabels,
  type AppState,
  type BatchEntry,
  type BatchSummary,
  type BlockchainTransaction,
  type Credential,
  type IssuerSubTab,
  type IssuerWallet,
  type NoticeBanner,
  type PaginationMeta,
  type RunAction,
  type UserRole,
  type WalletConnectionState,
} from "../../domain";
import {
  addBatchEntry,
  approveBatch,
  buildExplorerTxUrl,
  createBatch,
  formatDateTime,
  freezeBatch,
  importBatchEntries,
  publishBatch,
  removeBatchEntry,
  shortHash,
  validateBatch,
} from "../../services";

interface IssuerBatchesTabProps {
  state: AppState;
  role: UserRole;
  wallet: WalletConnectionState;
  selectedOrg: AppState["organizations"][number];
  authorizedWallet: IssuerWallet | null;
  orgCourses: AppState["courses"];
  orgLearners: AppState["learners"];
  orgBatches: AppState["batches"];
  batchesPagination: PaginationMeta;
  selectedBatch: BatchSummary | undefined;
  selectedBatchEntries: BatchEntry[];
  isLoadingBatchEntries: boolean;
  publishTxState: BlockchainTransaction | null;
  publishTxError: string | null;
  isPublishingOnChain: boolean;
  onBatchesPageChange: (page: number) => void;
  onSelectBatch: (batchId: string) => void;
  onSubTabChange: (tab: IssuerSubTab) => void;
  onReloadBatchAndWorkspace: (batchId: string) => Promise<void>;
  onPublishBatchOnChain: (batch: BatchSummary) => Promise<void>;
  runAction: RunAction;
  onNotify: (tone: NoticeBanner["tone"], message: string) => void;
  onSelectCredentialForVerify: (credential: Credential) => void;
  onOpenCredentialDetail: (credentialId: string) => void;
}

export function IssuerBatchesTab({
  state,
  role,
  wallet,
  selectedOrg,
  authorizedWallet,
  orgCourses,
  orgLearners,
  orgBatches,
  batchesPagination,
  selectedBatch,
  selectedBatchEntries,
  isLoadingBatchEntries,
  publishTxState,
  publishTxError,
  isPublishingOnChain,
  onBatchesPageChange,
  onSelectBatch,
  onSubTabChange,
  onReloadBatchAndWorkspace,
  onPublishBatchOnChain,
  runAction,
  onNotify,
  onSelectCredentialForVerify,
  onOpenCredentialDetail,
}: IssuerBatchesTabProps) {
  const [newBatchTitle, setNewBatchTitle] = useState<string>("");
  const [newBatchCourseId, setNewBatchCourseId] = useState<string>("");

  const [entryLearnerId, setEntryLearnerId] = useState<string>("");
  const [entryResult, setEntryResult] = useState<string>("");
  const [entryIssuedDate, setEntryIssuedDate] = useState<string>("");
  const [entryExpiresDate, setEntryExpiresDate] = useState<string>("");

  const isOnChainMode = state.issuanceMode !== "OFF_CHAIN";

  async function handleCreateBatch(event: FormEvent) {
    event.preventDefault();
    const courseId = newBatchCourseId || orgCourses[0]?.id || "";
    if (!courseId) return;
    const created = await runAction(
      () =>
        createBatch({
          organizationId: selectedOrg.id,
          courseId,
          title: newBatchTitle,
        }),
      (batch) => `Đã khởi tạo lô nháp ${batch.code}.`,
    );
    if (!created) return;
    onSelectBatch(created.id);
    setNewBatchTitle("");
  }

  async function handleAddEntry(event: FormEvent) {
    event.preventDefault();
    if (!selectedBatch) return;
    const learnerId = entryLearnerId || orgLearners[0]?.id || "";
    if (!learnerId) return;
    const updated = await runAction(
      () =>
        addBatchEntry(selectedBatch.id, {
          learnerId,
          result: entryResult,
          issuedAt: entryIssuedDate ? `${entryIssuedDate}T00:00:00Z` : "",
          expiresAt: entryExpiresDate ? `${entryExpiresDate}T00:00:00Z` : null,
        }),
      "Đã thêm hồ sơ học viên vào lô nháp.",
    );
    if (!updated) return;
    setEntryResult("");
    setEntryIssuedDate("");
    setEntryExpiresDate("");
  }

  async function handleImportEntriesCsv(csvText: string): Promise<string> {
    if (!selectedBatch) {
      throw new Error("Vui lòng chọn lô phát hành trước khi nhập CSV.");
    }
    const res = await importBatchEntries(selectedBatch.id, { csv: csvText });
    await onReloadBatchAndWorkspace(selectedBatch.id);
    return `Đã nhập ${res.importedCount} hồ sơ vào lô ${selectedBatch.code} (tạo mới ${res.createdLearnersCount} học viên).`;
  }

  const canPublishOnChain =
    selectedBatch &&
    (selectedBatch.status === "FROZEN" ||
      selectedBatch.status === "FAILED" ||
      selectedBatch.status === "PENDING_CHAIN");

  const activeExplorerUrl =
    publishTxState?.txHash && selectedBatch
      ? buildExplorerTxUrl(selectedBatch.chainId, publishTxState.txHash)
      : null;

  return (
    <div className="issuer-batch-layout">
      <aside className="panel-card batch-sidebar">
        <div className="panel-head">
          <div>
            <span className="eyebrow">DANH SÁCH LÔ CHỨNG CHỈ</span>
            <h2>
              Lô của {selectedOrg.code} ({batchesPagination.total})
            </h2>
          </div>
        </div>

        <div className="batch-list">
          {orgBatches.length === 0 ? (
            <div className="cell-sub">Chưa có lô phát hành nào.</div>
          ) : (
            orgBatches.map((batch) => (
              <button
                key={batch.id}
                type="button"
                className={selectedBatch?.id === batch.id ? "batch-item active" : "batch-item"}
                onClick={() => onSelectBatch(batch.id)}
              >
                <div className="batch-item-top">
                  <code>{batch.code}</code>
                  <span
                    className={`status-pill ${
                      batch.status === "CONFIRMED"
                        ? "tone-valid"
                        : batch.status === "DRAFT"
                          ? "tone-info"
                          : batch.status === "FAILED"
                            ? "tone-danger"
                            : "tone-warn"
                    }`}
                  >
                    {batchStatusLabels[batch.status]}
                  </span>
                </div>
                <strong>{batch.title}</strong>
                <small>{batch.entryCount} hồ sơ trong lô</small>
              </button>
            ))
          )}
        </div>

        <PaginationBar
          pagination={batchesPagination}
          itemLabel="lô"
          onPageChange={onBatchesPageChange}
        />

        <form className="compact-form" onSubmit={(event) => void handleCreateBatch(event)}>
          <span className="eyebrow">KHỞI TẠO LÔ MỚI (UC-03)</span>
          <label className="form-field">
            <span>Chương trình đào tạo</span>
            <select
              value={newBatchCourseId || orgCourses[0]?.id || ""}
              onChange={(event) => setNewBatchCourseId(event.target.value)}
              disabled={orgCourses.length === 0}
            >
              {orgCourses.length === 0 ? (
                <option value="">Chưa có khóa học (Hãy tạo ở mục Khóa học)</option>
              ) : (
                orgCourses.map((course) => (
                  <option key={course.id} value={course.id}>
                    {course.code} — {course.name}
                  </option>
                ))
              )}
            </select>
          </label>
          <label className="form-field">
            <span>Tên đợt phát hành</span>
            <input
              value={newBatchTitle}
              onChange={(event) => setNewBatchTitle(event.target.value)}
              placeholder="Nhập tên đợt phát hành..."
              required
            />
          </label>
          <button
            type="submit"
            className="btn-secondary full-width"
            disabled={orgCourses.length === 0}
          >
            + Tạo Lô Nháp (DRAFT)
          </button>
        </form>
      </aside>

      <div className="panel-card batch-workspace">
        {selectedBatch ? (
          <>
            <div className="batch-workspace-head">
              <div>
                <div className="batch-code-row">
                  <code>{selectedBatch.code}</code>
                  <span
                    className={`status-pill ${
                      selectedBatch.status === "CONFIRMED"
                        ? "tone-valid"
                        : selectedBatch.status === "DRAFT"
                          ? "tone-info"
                          : selectedBatch.status === "FAILED"
                            ? "tone-danger"
                            : "tone-warn"
                    }`}
                  >
                    {batchStatusLabels[selectedBatch.status]}
                  </span>
                  <span className="status-pill tone-info">
                    {issuanceModeLabels[state.issuanceMode]}
                  </span>
                </div>
                <h2>{selectedBatch.title}</h2>
              </div>

              <div className="pipeline-action-bar">
                {selectedBatch.status === "DRAFT" && (
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() =>
                      void runAction(
                        () => validateBatch(selectedBatch.id),
                        (batch) => `Lô ${batch.code} đã vượt qua kiểm tra hợp lệ (VALIDATED).`,
                      )
                    }
                  >
                    Bước 2: Kiểm tra tính hợp lệ (Validate) →
                  </button>
                )}

                {selectedBatch.status === "VALIDATED" && (
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => {
                      if (role !== "ISSUER_APPROVER") {
                        onNotify(
                          "warning",
                          "Vui lòng chuyển sang vai trò 'Người Duyệt & Ký số' (ISSUER_APPROVER) để phê duyệt lô.",
                        );
                        return;
                      }
                      void runAction(
                        () => approveBatch(selectedBatch.id),
                        (batch) => `Đã phê duyệt lô ${batch.code} (APPROVED).`,
                      );
                    }}
                  >
                    Bước 3: Phê duyệt Lô (Approve) →
                  </button>
                )}

                {selectedBatch.status === "APPROVED" && (
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => {
                      if (role !== "ISSUER_APPROVER") {
                        onNotify(
                          "warning",
                          "Vui lòng chuyển sang vai trò 'Người Duyệt & Ký số' (ISSUER_APPROVER) để đóng băng lô.",
                        );
                        return;
                      }
                      void runAction(
                        () => freezeBatch(selectedBatch.id),
                        "Đã chuẩn hóa JCS, tạo lá và đóng băng Merkle Root thành công (FROZEN).",
                      );
                    }}
                  >
                    Bước 4: Đóng băng &amp; Dựng Merkle Root →
                  </button>
                )}

                {!isOnChainMode && selectedBatch.status === "FROZEN" && (
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() =>
                      void runAction(
                        () => publishBatch(selectedBatch.id),
                        "Đã phát hành lô chứng chỉ thành công (chế độ off-chain).",
                      )
                    }
                  >
                    Bước 5: Phát hành lô (Off-chain) →
                  </button>
                )}

                {isOnChainMode && canPublishOnChain && (
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={isPublishingOnChain}
                    onClick={() => void onPublishBatchOnChain(selectedBatch)}
                  >
                    {isPublishingOnChain
                      ? "Đang ký & xác nhận chuỗi..."
                      : selectedBatch.status === "FAILED"
                        ? "Thử ký & Phát hành Lô lại →"
                        : "Bước 5: Ký & Phát hành Lô On-chain →"}
                  </button>
                )}

                {!isOnChainMode && selectedBatch.status === "PENDING_CHAIN" && (
                  <span className="status-pill tone-warn">Đang chờ xác nhận</span>
                )}
              </div>
            </div>

            {isOnChainMode && (canPublishOnChain || publishTxState || publishTxError) && (
              <div className="onchain-tx-banner">
                <div className="onchain-tx-head">
                  <div>
                    <span className="eyebrow">TRẠNG THÁI GIAO DỊCH ON-CHAIN (PUBLISH BATCH)</span>
                    <strong>
                      Ví ủy quyền đơn vị:{" "}
                      <code>
                        {authorizedWallet
                          ? `${shortHash(authorizedWallet.address, 8, 6)} (Chain ${authorizedWallet.chainId})`
                          : "Chưa gán ví EVM"}
                      </code>{" "}
                      · Ví đang kết nối:{" "}
                      <code>
                        {wallet.connected && wallet.address
                          ? `${shortHash(wallet.address, 8, 6)} (Chain ${wallet.chainId ?? "?"})`
                          : "Chưa kết nối"}
                      </code>
                    </strong>
                  </div>
                  {publishTxState && (
                    <span
                      className={`status-pill ${
                        publishTxState.status === "CONFIRMED"
                          ? "tone-valid"
                          : publishTxState.status === "FAILED"
                            ? "tone-danger"
                            : "tone-warn"
                      }`}
                    >
                      {blockchainTxStatusLabels[publishTxState.status]}
                    </span>
                  )}
                </div>

                {publishTxState?.txHash && (
                  <div className="tx-hash-line">
                    <span>Tx Hash: </span>
                    <code>{publishTxState.txHash}</code>
                    {publishTxState.blockNumber !== null && (
                      <span> · Block #{publishTxState.blockNumber}</span>
                    )}
                    {activeExplorerUrl && (
                      <a href={activeExplorerUrl} target="_blank" rel="noreferrer">
                        Mở Block Explorer ↗
                      </a>
                    )}
                  </div>
                )}

                {(publishTxError || publishTxState?.failureMessage) && (
                  <div className="inline-error">
                    {publishTxError ?? publishTxState?.failureMessage}
                  </div>
                )}
              </div>
            )}

            <div className="pipeline-stepper">
              {BATCH_PIPELINE_STEPS.map((stepStatus, index) => {
                const currentIdx = BATCH_PIPELINE_STEPS.indexOf(selectedBatch.status);
                const stateClass =
                  selectedBatch.status === "FAILED" && stepStatus === "PENDING_CHAIN"
                    ? "current"
                    : index < currentIdx
                      ? "done"
                      : index === currentIdx
                        ? "current"
                        : "upcoming";
                return (
                  <div key={stepStatus} className={`pipeline-step ${stateClass}`}>
                    <span className="step-index">{index + 1}</span>
                    <div>
                      <strong>{batchStatusLabels[stepStatus]}</strong>
                      <small>{stepStatus}</small>
                    </div>
                  </div>
                );
              })}
            </div>

            {selectedBatch.merkleRoot && (
              <div className="merkle-anchor-banner">
                <div>
                  <span>MERKLE ROOT (KECCAK-256)</span>
                  <code>{selectedBatch.merkleRoot}</code>
                </div>
                {selectedBatch.issuanceRef && (
                  <div>
                    <span>MÃ THAM CHIẾU PHÁT HÀNH / TX</span>
                    <code>{shortHash(selectedBatch.issuanceRef, 14, 10)}</code>
                  </div>
                )}
              </div>
            )}

            {(selectedBatch.status === "DRAFT" || selectedBatch.status === "VALIDATED") && (
              <>
                <form className="add-entry-bar" onSubmit={(event) => void handleAddEntry(event)}>
                  <label className="form-field">
                    <span>Học viên</span>
                    <select
                      value={entryLearnerId || orgLearners[0]?.id || ""}
                      onChange={(event) => setEntryLearnerId(event.target.value)}
                      disabled={orgLearners.length === 0}
                    >
                      {orgLearners.length === 0 ? (
                        <option value="">Chưa có học viên</option>
                      ) : (
                        orgLearners.map((learner) => (
                          <option key={learner.id} value={learner.id}>
                            {learner.subjectRef} — {learner.displayName}
                          </option>
                        ))
                      )}
                    </select>
                  </label>
                  <label className="form-field">
                    <span>Kết quả / Điểm &amp; Xếp loại</span>
                    <input
                      value={entryResult}
                      onChange={(event) => setEntryResult(event.target.value)}
                      placeholder="Nhập điểm hoặc xếp loại..."
                      required
                    />
                  </label>
                  <label className="form-field">
                    <span>Ngày cấp</span>
                    <input
                      type="date"
                      value={entryIssuedDate}
                      onChange={(event) => setEntryIssuedDate(event.target.value)}
                      required
                    />
                  </label>
                  <label className="form-field">
                    <span>Hết hạn (tùy chọn)</span>
                    <input
                      type="date"
                      value={entryExpiresDate}
                      onChange={(event) => setEntryExpiresDate(event.target.value)}
                    />
                  </label>
                  <button
                    type="submit"
                    className="btn-secondary"
                    disabled={orgLearners.length === 0}
                  >
                    + Thêm vào Lô
                  </button>
                </form>

                <CsvImportBox
                  eyebrow="NHẬP HÀNG LOẠT HỒ SƠ VÀO LÔ (CSV)"
                  title={`Import hồ sơ cho lô ${selectedBatch.code}`}
                  hint="Cột chuẩn: subjectRef,displayName,result,issuedAt,expiresAt (ISO UTC hoặc YYYY-MM-DD)."
                  placeholder={
                    "subjectRef,displayName,result,issuedAt,expiresAt\nHV-2026-001,Tran Van B,Xuất sắc,2026-12-01T00:00:00Z,"
                  }
                  submitLabel="Nhập hồ sơ CSV vào Lô"
                  onImportCsv={handleImportEntriesCsv}
                />
              </>
            )}

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>STT</th>
                    <th>Mã mục / Học viên</th>
                    <th>Kết quả đạt được</th>
                    <th>File PDF đính kèm</th>
                    <th>Payload Digest / Leaf Hash</th>
                    <th className="text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {isLoadingBatchEntries ? (
                    <tr>
                      <td colSpan={6}>
                        <div className="empty-state-cell">
                          <strong>Đang tải danh sách hồ sơ trong lô...</strong>
                        </div>
                      </td>
                    </tr>
                  ) : selectedBatchEntries.length === 0 ? (
                    <tr>
                      <td colSpan={6}>
                        <div className="empty-state-cell">
                          <strong>Lô này chưa có hồ sơ học viên nào.</strong>
                          <span>Hãy thêm học viên hoặc import CSV ở biểu mẫu phía trên.</span>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    selectedBatchEntries.map((entry, idx) => {
                      const issuedCred = state.credentials.find(
                        (c) => c.batchEntryId === entry.id,
                      );
                      return (
                        <tr key={entry.id}>
                          <td>
                            <code>#{idx + 1}</code>
                          </td>
                          <td>
                            <strong>{entry.holderName}</strong>
                            <div className="cell-sub">{entry.subjectRef}</div>
                            {entry.validationErrors.length > 0 && (
                              <div className="inline-error">
                                {entry.validationErrors.join("; ")}
                              </div>
                            )}
                          </td>
                          <td>
                            <strong>{entry.result}</strong>
                            <div className="cell-sub">
                              Ngày cấp: {formatDateTime(entry.issuedAt)}
                            </div>
                          </td>
                          <td>
                            <code>{entry.pdfFileName ?? "Chưa đính kèm"}</code>
                            <div className="cell-sub">
                              SHA-256: {entry.pdfSha256 ? shortHash(entry.pdfSha256, 8, 6) : "—"}
                            </div>
                          </td>
                          <td>
                            <code>Leaf: {shortHash(entry.leaf, 10, 8)}</code>
                            <div className="cell-sub">
                              Digest: {shortHash(entry.payloadDigest, 10, 8)}
                            </div>
                          </td>
                          <td className="text-right">
                            {(selectedBatch.status === "DRAFT" ||
                              selectedBatch.status === "VALIDATED") && (
                              <button
                                type="button"
                                className="btn-ghost"
                                onClick={() =>
                                  void runAction(
                                    () => removeBatchEntry(selectedBatch.id, entry.id),
                                    "Đã xóa hồ sơ khỏi lô nháp.",
                                  )
                                }
                              >
                                Xóa
                              </button>
                            )}
                            {issuedCred && (
                              <div className="table-actions">
                                <button
                                  type="button"
                                  className="btn-secondary btn-xs"
                                  onClick={() => onOpenCredentialDetail(issuedCred.id)}
                                >
                                  Xem Phôi &amp; QR
                                </button>
                                <button
                                  type="button"
                                  className="btn-secondary btn-xs"
                                  onClick={() => onSelectCredentialForVerify(issuedCred)}
                                >
                                  Kiểm định
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <div className="verifier-empty-state">
            <span className="eyebrow">CHƯA CÓ LÔ PHÁT HÀNH</span>
            <h2>Đơn vị {selectedOrg.displayName} chưa khởi tạo lô chứng chỉ nào</h2>
            <p className="panel-desc">
              Trước tiên hãy tạo Chương trình đào tạo và Hồ sơ học viên ở tab{" "}
              <strong>Khóa học &amp; Học viên</strong>, sau đó khởi tạo lô nháp ở cột bên trái.
            </p>
            <div className="button-row">
              <button
                type="button"
                className="btn-primary"
                onClick={() => onSubTabChange("catalog")}
              >
                Đi tới Khóa học &amp; Học viên (UC-02) →
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
