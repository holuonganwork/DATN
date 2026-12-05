import { useEffect, useState } from "react";
import type { NoticeBanner, WalletConnectionState } from "../domain";
import {
  connectWallet,
  getWalletSnapshot,
  shortHash,
  subscribeWalletEvents,
  switchWalletChain,
} from "../services";

interface UseWalletConnectionOptions {
  showNotice: (tone: NoticeBanner["tone"], message: string) => void;
}

export function useWalletConnection({ showNotice }: UseWalletConnectionOptions) {
  const [wallet, setWallet] = useState<WalletConnectionState>({
    available: false,
    connected: false,
    address: null,
    chainId: null,
    isConnecting: false,
    error: null,
  });

  async function syncWalletSnapshot(): Promise<void> {
    const snapshot = await getWalletSnapshot();
    setWallet((prev) => ({
      ...prev,
      available: snapshot.available,
      connected: Boolean(snapshot.address),
      address: snapshot.address,
      chainId: snapshot.chainId,
    }));
  }

  async function handleConnectWallet(): Promise<string | null> {
    setWallet((prev) => ({ ...prev, isConnecting: true, error: null }));
    try {
      const connected = await connectWallet();
      setWallet({
        available: true,
        connected: true,
        address: connected.address,
        chainId: connected.chainId,
        isConnecting: false,
        error: null,
      });
      showNotice("success", `Đã kết nối ví ${shortHash(connected.address, 6, 4)}.`);
      return connected.address;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Không thể kết nối ví EVM.";
      setWallet((prev) => ({ ...prev, isConnecting: false, error: message }));
      showNotice("danger", message);
      return null;
    }
  }

  async function handleSwitchWalletChain(targetChainId: number): Promise<void> {
    try {
      await switchWalletChain(targetChainId);
      await syncWalletSnapshot();
      showNotice("success", `Đã chuyển ví sang Chain ID ${targetChainId}.`);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : `Không thể chuyển sang Chain ID ${targetChainId}.`;
      showNotice("danger", message);
    }
  }

  useEffect(() => {
    void syncWalletSnapshot();
    const unsubscribe = subscribeWalletEvents({
      onAccountsChanged: (accounts) => {
        setWallet((prev) => ({
          ...prev,
          available: true,
          connected: accounts.length > 0,
          address: accounts[0] ?? null,
          error: null,
        }));
      },
      onChainChanged: (chainId) => {
        setWallet((prev) => ({
          ...prev,
          available: true,
          chainId,
          error: null,
        }));
      },
    });
    return unsubscribe;
  }, []);

  return {
    wallet,
    syncWalletSnapshot,
    handleConnectWallet,
    handleSwitchWalletChain,
  };
}
