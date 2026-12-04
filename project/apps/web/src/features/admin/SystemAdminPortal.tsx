import { useState, type FormEvent } from "react";
import {
  issuanceModeLabels,
  organizationStatusLabels,
  TRUSTED_CHAINS,
  type AppState,
  type IssuerWallet,
  type RunAction,
  type WalletConnectionState,
} from "../../domain";
import {
  authorizeIssuerWallet,
  buildExplorerTxUrl,
  connectWallet,
  createIssuer,
  isWalletUserRejectedError,
  revokeIssuerWallet,
  sendWalletTransaction,
  shortHash,
  switchWalletChain,
  updateIssuerStatus,
} from "../../services";

interface PendingAdminOnChainIntents {
  organizationCode: string;
  organizationId: string;
  chainId: number;
  registryAddress: string;
  walletAddress: string;
  registerIssuerCalldata?: string;
  authorizeWalletCalldata?: string;
  revokeWalletCalldata?: string;
}

interface SignedStepState {
  status: "IDLE" | "SIGNING" | "SENT" | "REJECTED" | "ERROR";
  txHash?: string;
  message?: string;
}

interface SystemAdminPortalProps {
  state: AppState;
  wallet: WalletConnectionState;
  runAction: RunAction;
  onConnectWallet: () => Promise<string | null>;
  onOrganizationCreated: (orgId: string) => void;
}

export function SystemAdminPortal({
  state,
  wallet,
  runAction,
  onConnectWallet,
  onOrganizationCreated,
}: SystemAdminPortalProps) {
  const [orgCode, setOrgCode] = useState<string>("");
  const [orgLegalName, setOrgLegalName] = useState<string>("");
  const [orgDisplayName, setOrgDisplayName] = useState<string>("");
  const [orgVerificationRef, setOrgVerificationRef] = useState<string>("");

  const [walletOrgId, setWalletOrgId] = useState<string>("");
  const [walletAddressInput, setWalletAddressInput] = useState<string>("");
  const [walletChainIdInput, setWalletChainIdInput] = useState<string>(
    String(TRUSTED_CHAINS[0].chainId),
  );
  const [pendingIntents, setPendingIntents] = useState<PendingAdminOnChainIntents | null>(null);
  const [registerStepState, setRegisterStepState] = useState<SignedStepState>({ status: "IDLE" });
  const [authorizeStepState, setAuthorizeStepState] = useState<SignedStepState>({ status: "IDLE" });
  const [revokeStepState, setRevokeStepState] = useState<SignedStepState>({ status: "IDLE" });

  const effectiveWalletOrgId = walletOrgId || state.organizations[0]?.id || "";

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
    setWalletOrgId(created.id);
    setOrgCode("");
    setOrgLegalName("");
    setOrgDisplayName("");
    setOrgVerificationRef("");
  }

  async function handleAuthorizeWallet(event: FormEvent) {
    event.preventDefault();
    if (!effectiveWalletOrgId || !walletAddressInput.trim()) return;
    const targetOrg = state.organizations.find((o) => o.id === effectiveWalletOrgId);
    const parsedChainId = Number(walletChainIdInput);
    const res = await runAction(
      () =>
        authorizeIssuerWallet(effectiveWalletOrgId, {
          address: walletAddressInput.trim(),
          ...(Number.isInteger(parsedChainId) && parsedChainId > 0
            ? { chainId: parsedChainId }
            : {}),
        }),
      (result) =>
        `Đã ủy quyền ví ${shortHash(result.wallet.address, 8, 6)} cho ${targetOrg?.code ?? effectiveWalletOrgId}.`,
    );
    if (!res) return;
    setWalletAddressInput("");
    setRegisterStepState({ status: "IDLE" });
    setAuthorizeStepState({ status: "IDLE" });
    setRevokeStepState({ status: "IDLE" });
    setPendingIntents({
      organizationCode: targetOrg?.code ?? effectiveWalletOrgId,
      organizationId: res.onChainIntents.issuerId,
      chainId: res.onChainIntents.chainId,
      registryAddress: res.onChainIntents.registryAddress,
      walletAddress: res.onChainIntents.walletAddress,
      registerIssuerCalldata: res.onChainIntents.registerIssuerCalldata,
      authorizeWalletCalldata: res.onChainIntents.authorizeWalletCalldata,
    });
  }

  async function handleRevokeWallet(orgId: string, targetWallet: IssuerWallet) {
    const targetOrg = state.organizations.find((o) => o.id === orgId);
    const res = await runAction(
      () => revokeIssuerWallet(orgId, targetWallet.id),
      (result) =>
        `Đã thu hồi ủy quyền ví ${shortHash(result.wallet.address, 8, 6)} của ${targetOrg?.code ?? orgId}.`,
    );
    if (!res) return;
    setRegisterStepState({ status: "IDLE" });
    setAuthorizeStepState({ status: "IDLE" });
    setRevokeStepState({ status: "IDLE" });
    setPendingIntents({
      organizationCode: targetOrg?.code ?? orgId,
      organizationId: res.onChainIntents.issuerId,
      chainId: res.onChainIntents.chainId,
      registryAddress: res.onChainIntents.registryAddress,
      walletAddress: res.onChainIntents.walletAddress,
      revokeWalletCalldata: res.onChainIntents.revokeWalletCalldata,
    });
  }

  async function executeAdminOnChainCall(
    calldata: string,
    stepLabel: string,
    setStep: (next: SignedStepState) => void,
  ) {
    setStep({ status: "SIGNING", message: `Đang mở ví ký ${stepLabel}...` });
    try {
      let activeAddr = wallet.address;
      if (!activeAddr) {
        activeAddr = await onConnectWallet();
      }
      if (!activeAddr) {
        const snapshot = await connectWallet();
        activeAddr = snapshot.address;
      }
      if (!pendingIntents) return;
      if (wallet.chainId !== pendingIntents.chainId) {
        try {
          await switchWalletChain(pendingIntents.chainId);
        } catch {
          // Send function will validate chainId explicitly and report clearly
        }
      }
      const txHash = await sendWalletTransaction({
        from: activeAddr,
        to: pendingIntents.registryAddress,
        data: calldata,
        expectedChainId: pendingIntents.chainId,
      });
      setStep({
        status: "SENT",
        txHash,
        message: `Đã gửi giao dịch ${stepLabel} (${shortHash(txHash, 10, 8)}).`,
      });
    } catch (error) {
      if (isWalletUserRejectedError(error)) {
        setStep({
          status: "REJECTED",
          message: `Bạn đã từ chối ký ${stepLabel} trên ví.`,
        });
        return;
      }
      setStep({
        status: "ERROR",
        message: error instanceof Error ? error.message : `Lỗi khi ký ${stepLabel}.`,
      });
    }
  }

  function renderSignedStepFeedback(step: SignedStepState, chainId: number) {
    if (step.status === "IDLE") return null;
    const explorerUrl = step.txHash ? buildExplorerTxUrl(chainId, step.txHash) : null;
    return (
      <div
        className={`wallet-step-status ${
          step.status === "SENT"
            ? "inline-success"
            : step.status === "SIGNING"
              ? "inline-info"
              : "inline-error"
        }`}
      >
        <span>{step.message}</span>
        {step.txHash && (
          <div className="tx-hash-line">
            <code>{step.txHash}</code>
            {explorerUrl && (
              <a href={explorerUrl} target="_blank" rel="noreferrer">
                Xem Explorer ↗
              </a>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="page-stack">
      <div className="page-title-bar">
        <div>
          <span className="eyebrow">QUẢN TRỊ HỆ THỐNG (UC-01)</span>
          <h1>Quản lý Đơn vị Đào tạo &amp; Ủy quyền Ví EVM</h1>
        </div>
        <span className="status-pill tone-info">{issuanceModeLabels[state.issuanceMode]}</span>
      </div>

      <div className="admin-grid">
        <div className="panel-card">
          <div className="panel-head">
            <div>
              <span className="eyebrow">DANH BẠ TỔ CHỨC ĐÀO TẠO</span>
              <h2>Trạng thái Pháp nhân &amp; Ví EVM ủy quyền</h2>
            </div>
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Mã</th>
                  <th>Tên tổ chức &amp; Hồ sơ pháp lý</th>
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
                  state.organizations.map((org) => {
                    const orgWallets = state.walletsByOrgId[org.id] ?? [];
                    const activeWallet = orgWallets.find((w) => w.status === "AUTHORIZED");
                    return (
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
                          {activeWallet ? (
                            <div className="wallet-cell-info">
                              <code title={activeWallet.address}>
                                {shortHash(activeWallet.address, 8, 6)}
                              </code>
                              <div className="cell-sub">
                                Chain {activeWallet.chainId} · AUTHORIZED
                              </div>
                              <button
                                type="button"
                                className="btn-danger-outline btn-xs"
                                onClick={() => void handleRevokeWallet(org.id, activeWallet)}
                              >
                                Thu hồi ví
                              </button>
                            </div>
                          ) : (
                            <div className="wallet-cell-info">
                              <span className="cell-sub">Chưa gán ví EVM</span>
                              <button
                                type="button"
                                className="btn-secondary btn-xs"
                                onClick={() => setWalletOrgId(org.id)}
                              >
                                Chọn gán ví →
                              </button>
                            </div>
                          )}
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
                    );
                  })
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

          <form className="panel-card" onSubmit={(event) => void handleAuthorizeWallet(event)}>
            <span className="eyebrow">ỦY QUYỀN ĐỊA CHỈ VÍ KÝ SỐ (UC-01)</span>
            <h3>Gán / Thay thế Ví EVM cho Đơn vị</h3>
            <p className="panel-desc">
              Ghi nhận địa chỉ ví được phép ký phát hành và thu hồi chứng chỉ trên Smart Contract.
            </p>

            <label className="form-field">
              <span>Đơn vị đào tạo</span>
              <select
                value={effectiveWalletOrgId}
                onChange={(event) => setWalletOrgId(event.target.value)}
                disabled={state.organizations.length === 0}
              >
                {state.organizations.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.code} — {org.displayName}
                  </option>
                ))}
              </select>
            </label>

            <div className="form-grid-2">
              <label className="form-field">
                <span>Địa chỉ ví EVM (0x...)</span>
                <input
                  value={walletAddressInput}
                  onChange={(event) => setWalletAddressInput(event.target.value)}
                  placeholder="0x70997970..."
                  required
                />
              </label>
              <label className="form-field">
                <span>Chain ID</span>
                <input
                  type="number"
                  min={1}
                  value={walletChainIdInput}
                  onChange={(event) => setWalletChainIdInput(event.target.value)}
                  required
                />
              </label>
            </div>

            <button
              type="submit"
              className="btn-primary full-width"
              disabled={state.organizations.length === 0}
            >
              Ủy quyền Ví cho Đơn vị
            </button>

            {pendingIntents && (
              <div className="onchain-intent-box">
                <span className="eyebrow">ĐỒNG BỘ LÊN SMART CONTRACT (ADMIN WALLET)</span>
                <p className="cell-sub">
                  Tổ chức: <strong>{pendingIntents.organizationCode}</strong> · Ví:{" "}
                  <code>{shortHash(pendingIntents.walletAddress, 8, 6)}</code> · Chain{" "}
                  <code>{pendingIntents.chainId}</code>
                </p>

                <div className="onchain-intent-buttons">
                  {pendingIntents.registerIssuerCalldata && (
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      disabled={registerStepState.status === "SIGNING"}
                      onClick={() =>
                        void executeAdminOnChainCall(
                          pendingIntents.registerIssuerCalldata ?? "",
                          "registerIssuer",
                          setRegisterStepState,
                        )
                      }
                    >
                      1. Ký registerIssuer on-chain
                    </button>
                  )}

                  {pendingIntents.authorizeWalletCalldata && (
                    <button
                      type="button"
                      className="btn-primary btn-sm"
                      disabled={authorizeStepState.status === "SIGNING"}
                      onClick={() =>
                        void executeAdminOnChainCall(
                          pendingIntents.authorizeWalletCalldata ?? "",
                          "authorizeIssuerWallet",
                          setAuthorizeStepState,
                        )
                      }
                    >
                      2. Ký authorizeIssuerWallet on-chain
                    </button>
                  )}

                  {pendingIntents.revokeWalletCalldata && (
                    <button
                      type="button"
                      className="btn-danger btn-sm"
                      disabled={revokeStepState.status === "SIGNING"}
                      onClick={() =>
                        void executeAdminOnChainCall(
                          pendingIntents.revokeWalletCalldata ?? "",
                          "revokeIssuerWallet",
                          setRevokeStepState,
                        )
                      }
                    >
                      Ký revokeIssuerWallet on-chain
                    </button>
                  )}
                </div>

                {renderSignedStepFeedback(registerStepState, pendingIntents.chainId)}
                {renderSignedStepFeedback(authorizeStepState, pendingIntents.chainId)}
                {renderSignedStepFeedback(revokeStepState, pendingIntents.chainId)}
              </div>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
