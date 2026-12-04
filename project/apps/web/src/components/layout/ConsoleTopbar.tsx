import type { FormEvent } from "react";
import {
  consolePageLabels,
  issuanceModeLabels,
  organizationStatusLabels,
  type ConsolePage,
  type IssuanceMode,
  type IssuerWallet,
  type Organization,
  type WalletConnectionState,
} from "../../domain";
import { shortHash } from "../../services";

interface ConsoleTopbarProps {
  consolePage: ConsolePage;
  selectedOrg: Organization | null;
  issuanceMode: IssuanceMode;
  wallet: WalletConnectionState;
  expectedChainId: number;
  authorizedWallet: IssuerWallet | null;
  headerQuickCode: string;
  onHeaderQuickCodeChange: (value: string) => void;
  onHeaderQuickSubmit: (event: FormEvent) => void;
  onNavigateOverview: () => void;
  onConnectWallet: () => void;
  onSwitchWalletChain: (chainId: number) => void;
}

export function ConsoleTopbar({
  consolePage,
  selectedOrg,
  issuanceMode,
  wallet,
  expectedChainId,
  authorizedWallet,
  headerQuickCode,
  onHeaderQuickCodeChange,
  onHeaderQuickSubmit,
  onNavigateOverview,
  onConnectWallet,
  onSwitchWalletChain,
}: ConsoleTopbarProps) {
  const wrongChain = wallet.connected && wallet.chainId !== expectedChainId;
  const walletMismatch =
    wallet.connected &&
    wallet.address &&
    authorizedWallet &&
    wallet.address.toLowerCase() !== authorizedWallet.address.toLowerCase();

  return (
    <header className="workspace-topbar">
      <div className="workspace-topbar-left">
        <div className="breadcrumb-trail">
          <button type="button" className="breadcrumb-link" onClick={onNavigateOverview}>
            Cổng Quản lý
          </button>
          <span className="breadcrumb-sep">/</span>
          <span className="breadcrumb-current">{consolePageLabels[consolePage]}</span>
        </div>
        {selectedOrg && (
          <>
            <span className="status-pill tone-info">{selectedOrg.code}</span>
            <span
              className={`status-pill ${
                selectedOrg.status === "ACTIVE" ? "tone-valid" : "tone-warn"
              }`}
            >
              {organizationStatusLabels[selectedOrg.status]}
            </span>
          </>
        )}
        <span className="status-pill tone-info">{issuanceModeLabels[issuanceMode]}</span>
      </div>

      <div className="workspace-topbar-right">
        <div className="wallet-topbar-cluster">
          {!wallet.available ? (
            <span className="status-pill tone-warn">Chưa có ví trình duyệt</span>
          ) : !wallet.connected ? (
            <button
              type="button"
              className="btn-secondary btn-xs"
              disabled={wallet.isConnecting}
              onClick={onConnectWallet}
            >
              {wallet.isConnecting ? "Đang kết nối ví..." : "Kết nối ví EVM"}
            </button>
          ) : (
            <>
              <span
                className={`status-pill ${wrongChain || walletMismatch ? "tone-warn" : "tone-valid"}`}
                title={wallet.address ?? undefined}
              >
                Ví: {shortHash(wallet.address, 6, 4)} · Chain {wallet.chainId ?? "?"}
              </span>
              {wrongChain && (
                <button
                  type="button"
                  className="btn-secondary btn-xs"
                  onClick={() => onSwitchWalletChain(expectedChainId)}
                >
                  Chuyển Chain {expectedChainId}
                </button>
              )}
              {walletMismatch && (
                <span
                  className="status-pill tone-warn"
                  title={`Ví được ủy quyền: ${authorizedWallet.address}`}
                >
                  Khác ví đơn vị ({shortHash(authorizedWallet.address, 6, 4)})
                </span>
              )}
            </>
          )}
        </div>

        <form className="header-search-form" onSubmit={onHeaderQuickSubmit}>
          <input
            type="text"
            className="header-search-input"
            value={headerQuickCode}
            onChange={(event) => onHeaderQuickCodeChange(event.target.value)}
            placeholder="Kiểm tra nhanh mã chứng chỉ..."
          />
          <button type="submit" className="header-search-btn">
            Xác thực ↗
          </button>
        </form>
      </div>
    </header>
  );
}
