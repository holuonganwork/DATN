import { useState, type FormEvent } from "react";
import type {
  BatchSummary,
  BlockchainTransaction,
  Credential,
  CredentialPackage,
  IssuanceMode,
  NoticeBanner,
  RunAction,
  WalletConnectionState,
} from "../domain";
import {
  connectWallet,
  createPublishIntent,
  createRevokeIntent,
  getChainTransaction,
  isWalletUserRejectedError,
  reissueCredential,
  revokeCredential,
  sendWalletTransaction,
  submitChainTransaction,
  switchWalletChain,
} from "../services";

const CHAIN_POLL_INTERVAL_MS = 500;
const CHAIN_POLL_MAX_ATTEMPTS = 12;

interface UseChainActionsOptions {
  issuanceMode: IssuanceMode;
  wallet: WalletConnectionState;
  handleConnectWallet: () => Promise<string | null>;
  syncWalletSnapshot: () => Promise<void>;
  selectedBatchId?: string;
  activePackage: CredentialPackage | null;
  handleCodeSearch: (code: string) => Promise<void>;
  refreshWorkspace: () => Promise<void>;
  loadSelectedBatchDetails: (batchId: string) => Promise<void>;
  runAction: RunAction;
  showNotice: (tone: NoticeBanner["tone"], message: string) => void;
}

export function useChainActions({
  issuanceMode,
  wallet,
  handleConnectWallet,
  syncWalletSnapshot,
  selectedBatchId,
  activePackage,
  handleCodeSearch,
  refreshWorkspace,
  loadSelectedBatchDetails,
  runAction,
  showNotice,
}: UseChainActionsOptions) {
  const [publishTxState, setPublishTxState] = useState<BlockchainTransaction | null>(null);
  const [publishTxError, setPublishTxError] = useState<string | null>(null);
  const [isPublishingOnChain, setIsPublishingOnChain] = useState<boolean>(false);

  const [revokeTarget, setRevokeTarget] = useState<Credential | null>(null);
  const [revokeReasonText, setRevokeReasonText] = useState<string>("");
  const [isRevoking, setIsRevoking] = useState<boolean>(false);
  const [revokeTxState, setRevokeTxState] = useState<BlockchainTransaction | null>(null);
  const [revokeTxError, setRevokeTxError] = useState<string | null>(null);

  const [reissueTarget, setReissueTarget] = useState<Credential | null>(null);
  const [reissueName, setReissueName] = useState<string>("");
  const [reissueResultText, setReissueResultText] = useState<string>("");
  const [reissueExpiresAt, setReissueExpiresAt] = useState<string>("");
  const [reissueReason, setReissueReason] = useState<string>("");

  function resetPublishTxState() {
    setPublishTxState(null);
    setPublishTxError(null);
  }

  async function executeWalletTxAndConfirm(
    intent: {
      transactionId: string;
      chainId: number;
      registryAddress: string;
      walletAddress: string;
      calldata: string;
    },
    target: { batchId?: string; credentialId?: string },
    onTxUpdate: (tx: BlockchainTransaction) => void,
  ): Promise<BlockchainTransaction> {
    let activeAddr = wallet.address;
    if (!activeAddr) {
      activeAddr = await handleConnectWallet();
    }
    if (!activeAddr) {
      const snapshot = await connectWallet();
      activeAddr = snapshot.address;
    }

    if (wallet.chainId !== intent.chainId) {
      try {
        await switchWalletChain(intent.chainId);
        await syncWalletSnapshot();
      } catch {
        // sendWalletTransaction will validate chainId strictly and report actionable error
      }
    }

    let txHash: string;
    try {
      txHash = await sendWalletTransaction({
        from: activeAddr,
        to: intent.registryAddress,
        data: intent.calldata,
        expectedChainId: intent.chainId,
        expectedFrom: intent.walletAddress,
      });
    } catch (error) {
      if (isWalletUserRejectedError(error)) {
        const rejectedRes = await submitChainTransaction({
          transactionId: intent.transactionId,
          ...target,
          chainId: intent.chainId,
          registryAddress: intent.registryAddress,
          rejected: true,
          failureReason: "Người dùng từ chối ký giao dịch trên ví EVM",
        });
        onTxUpdate(rejectedRes.transaction);
        return rejectedRes.transaction;
      }
      throw error;
    }

    const submittedRes = await submitChainTransaction({
      transactionId: intent.transactionId,
      ...target,
      txHash,
      chainId: intent.chainId,
      registryAddress: intent.registryAddress,
    });
    let currentTx = submittedRes.transaction;
    onTxUpdate(currentTx);

    if (submittedRes.pending) {
      for (let attempt = 0; attempt < CHAIN_POLL_MAX_ATTEMPTS; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, CHAIN_POLL_INTERVAL_MS));
        currentTx = await getChainTransaction(currentTx.id);
        onTxUpdate(currentTx);
        if (currentTx.status !== "SUBMITTED") {
          break;
        }
      }
    }

    return currentTx;
  }

  async function handlePublishBatchOnChain(batch: BatchSummary): Promise<void> {
    setIsPublishingOnChain(true);
    setPublishTxError(null);
    setPublishTxState(null);
    try {
      const intent = await createPublishIntent(batch.id);
      setPublishTxState({
        id: intent.transactionId,
        operation: "PUBLISH_BATCH",
        chainId: intent.chainId,
        registryAddress: intent.registryAddress,
        organizationId: intent.issuerId,
        batchId: intent.batchId,
        credentialId: null,
        walletAddress: intent.walletAddress,
        txHash: null,
        status: "AWAITING_SIGNATURE",
        blockNumber: null,
        failureCode: null,
        failureMessage: null,
        confirmedAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      const finalTx = await executeWalletTxAndConfirm(
        intent,
        { batchId: batch.id },
        (tx) => setPublishTxState(tx),
      );

      if (finalTx.status === "CONFIRMED") {
        showNotice(
          "success",
          `Lô ${batch.code} đã xác nhận phát hành on-chain (Block #${finalTx.blockNumber ?? "?"}).`,
        );
      } else if (finalTx.status === "FAILED" || finalTx.status === "UNKNOWN") {
        const msg = finalTx.failureMessage ?? "Giao dịch phát hành lô không được xác nhận.";
        setPublishTxError(msg);
        showNotice("danger", msg);
      }
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : "Không thể ký hoặc gửi giao dịch phát hành lô.";
      setPublishTxError(msg);
      showNotice("danger", msg);
    } finally {
      setIsPublishingOnChain(false);
      await refreshWorkspace();
      await loadSelectedBatchDetails(batch.id);
    }
  }

  function openRevokeModal(credential: Credential) {
    setRevokeTarget(credential);
    setRevokeReasonText("");
    setRevokeTxState(null);
    setRevokeTxError(null);
    setIsRevoking(false);
  }

  function closeRevokeModal() {
    if (!isRevoking) {
      setRevokeTarget(null);
    }
  }

  async function handleConfirmRevoke(event: FormEvent) {
    event.preventDefault();
    if (!revokeTarget || !revokeReasonText.trim() || isRevoking) return;
    const target = revokeTarget;

    if (issuanceMode === "OFF_CHAIN") {
      const updated = await runAction(
        () => revokeCredential(target.id, revokeReasonText),
        `Đã thu hồi chứng chỉ ${target.code} (chế độ off-chain).`,
      );
      if (!updated) return;
      if (
        activePackage &&
        (activePackage.payload.credentialId === target.id ||
          activePackage.payload.credentialId === target.batchEntryId)
      ) {
        await handleCodeSearch(target.code);
      }
      setRevokeTarget(null);
      setRevokeReasonText("");
      return;
    }

    setIsRevoking(true);
    setRevokeTxError(null);
    setRevokeTxState(null);
    try {
      const intent = await createRevokeIntent(target.id, revokeReasonText);
      setRevokeTxState({
        id: intent.transactionId,
        operation: "REVOKE_CREDENTIAL",
        chainId: intent.chainId,
        registryAddress: intent.registryAddress,
        organizationId: intent.issuerId,
        batchId: intent.batchId,
        credentialId: intent.credentialId,
        walletAddress: intent.walletAddress,
        txHash: null,
        status: "AWAITING_SIGNATURE",
        blockNumber: null,
        failureCode: null,
        failureMessage: null,
        confirmedAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      const finalTx = await executeWalletTxAndConfirm(
        intent,
        { credentialId: target.id, batchId: target.batchId },
        (tx) => setRevokeTxState(tx),
      );

      if (finalTx.status === "CONFIRMED") {
        showNotice("success", `Đã thu hồi chứng chỉ ${target.code} trên hợp đồng thông minh.`);
        await refreshWorkspace();
        if (selectedBatchId) {
          await loadSelectedBatchDetails(selectedBatchId);
        }
        if (
          activePackage &&
          (activePackage.payload.credentialId === target.id ||
            activePackage.payload.credentialId === target.batchEntryId)
        ) {
          await handleCodeSearch(target.code);
        }
        setRevokeTarget(null);
        setRevokeReasonText("");
      } else {
        const msg = finalTx.failureMessage ?? "Giao dịch thu hồi chưa được xác nhận trên chuỗi.";
        setRevokeTxError(msg);
        showNotice("danger", msg);
      }
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : "Không thể thực hiện thu hồi chứng chỉ on-chain.";
      setRevokeTxError(msg);
      showNotice("danger", msg);
    } finally {
      setIsRevoking(false);
    }
  }

  function openReissueModal(credential: Credential) {
    setReissueTarget(credential);
    setReissueName(credential.holder);
    setReissueResultText(credential.score);
    setReissueExpiresAt(credential.expiresAt ? credential.expiresAt.slice(0, 10) : "");
    setReissueReason("");
  }

  function closeReissueModal() {
    setReissueTarget(null);
  }

  async function handleConfirmReissue(event: FormEvent) {
    event.preventDefault();
    if (!reissueTarget) return;
    const target = reissueTarget;
    const reissued = await runAction(
      () =>
        reissueCredential(target.id, {
          holderName: reissueName,
          result: reissueResultText,
          expiresAt: reissueExpiresAt ? `${reissueExpiresAt}T00:00:00Z` : null,
          reason: reissueReason,
        }),
      (nextCred) => `Đã cấp lại chứng chỉ mới ${nextCred.code} (thay thế cho ${target.code}).`,
    );
    if (!reissued) return;
    setReissueTarget(null);
    await handleCodeSearch(reissued.code);
  }

  return {
    publishTxState,
    publishTxError,
    isPublishingOnChain,
    resetPublishTxState,
    handlePublishBatchOnChain,
    revokeTarget,
    revokeReasonText,
    setRevokeReasonText,
    isRevoking,
    revokeTxState,
    revokeTxError,
    openRevokeModal,
    closeRevokeModal,
    handleConfirmRevoke,
    reissueTarget,
    reissueName,
    setReissueName,
    reissueResultText,
    setReissueResultText,
    reissueExpiresAt,
    setReissueExpiresAt,
    reissueReason,
    setReissueReason,
    openReissueModal,
    closeReissueModal,
    handleConfirmReissue,
  };
}
