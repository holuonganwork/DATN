export interface EthereumProvider {
  request(args: { method: string; params?: unknown[] | Record<string, unknown> }): Promise<unknown>;
  on?(event: string, listener: (...args: unknown[]) => void): void;
  removeListener?(event: string, listener: (...args: unknown[]) => void): void;
}

interface WindowWithEthereum {
  ethereum?: EthereumProvider;
}

export function getEthereumProvider(): EthereumProvider | null {
  if (typeof window === "undefined") {
    return null;
  }
  const candidate = (window as unknown as WindowWithEthereum).ethereum;
  if (!candidate || typeof candidate.request !== "function") {
    return null;
  }
  return candidate;
}

export function parseChainIdValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) {
    return value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = trimmed.startsWith("0x") ? Number.parseInt(trimmed, 16) : Number(trimmed);
    if (Number.isInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return null;
}

export async function getWalletSnapshot(): Promise<{
  available: boolean;
  address: string | null;
  chainId: number | null;
}> {
  const provider = getEthereumProvider();
  if (!provider) {
    return { available: false, address: null, chainId: null };
  }
  try {
    const [accountsRaw, chainRaw] = await Promise.all([
      provider.request({ method: "eth_accounts" }),
      provider.request({ method: "eth_chainId" }),
    ]);
    const accounts = Array.isArray(accountsRaw)
      ? accountsRaw.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      : [];
    return {
      available: true,
      address: accounts[0] ?? null,
      chainId: parseChainIdValue(chainRaw),
    };
  } catch {
    return { available: true, address: null, chainId: null };
  }
}

export async function connectWallet(): Promise<{ address: string; chainId: number | null }> {
  const provider = getEthereumProvider();
  if (!provider) {
    throw new Error("Không tìm thấy ví EIP-1193 trên trình duyệt (VD: MetaMask).");
  }
  const accountsRaw = await provider.request({ method: "eth_requestAccounts" });
  const accounts = Array.isArray(accountsRaw)
    ? accountsRaw.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : [];
  const primaryAddress = accounts[0];
  if (!primaryAddress) {
    throw new Error("Ví không trả về tài khoản nào khi yêu cầu kết nối.");
  }
  const chainRaw = await provider.request({ method: "eth_chainId" });
  return {
    address: primaryAddress,
    chainId: parseChainIdValue(chainRaw),
  };
}

export async function switchWalletChain(targetChainId: number): Promise<void> {
  const provider = getEthereumProvider();
  if (!provider) {
    throw new Error("Chưa cài đặt ví EIP-1193 trên trình duyệt.");
  }
  const hexChainId = `0x${targetChainId.toString(16)}`;
  await provider.request({
    method: "wallet_switchEthereumChain",
    params: [{ chainId: hexChainId }],
  });
}

export async function sendWalletTransaction(input: {
  from: string;
  to: string;
  data: string;
  expectedChainId: number;
  expectedFrom?: string;
}): Promise<string> {
  const provider = getEthereumProvider();
  if (!provider) {
    throw new Error("Không tìm thấy ví EIP-1193 trên trình duyệt.");
  }

  const chainRaw = await provider.request({ method: "eth_chainId" });
  const activeChainId = parseChainIdValue(chainRaw);
  if (activeChainId !== input.expectedChainId) {
    throw new Error(
      `Ví đang ở Chain ID ${activeChainId ?? "không xác định"}, cần chuyển sang mạng tin cậy (Chain ID ${input.expectedChainId}) trước khi ký.`,
    );
  }

  if (
    input.expectedFrom &&
    input.from.toLowerCase() !== input.expectedFrom.toLowerCase()
  ) {
    throw new Error(
      `Địa chỉ ví đang kết nối (${input.from}) không khớp ví được ủy quyền (${input.expectedFrom}).`,
    );
  }

  const txHash = await provider.request({
    method: "eth_sendTransaction",
    params: [
      {
        from: input.from,
        to: input.to,
        data: input.data,
      },
    ],
  });

  if (typeof txHash !== "string" || !/^0x[a-fA-F0-9]{64}$/.test(txHash)) {
    throw new Error("Ví không trả về mã giao dịch txHash hợp lệ.");
  }

  return txHash;
}

export function isWalletUserRejectedError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const candidate = error as { code?: unknown; message?: unknown };
  if (candidate.code === 4001) {
    return true;
  }
  if (typeof candidate.message === "string") {
    const lower = candidate.message.toLowerCase();
    return lower.includes("user rejected") || lower.includes("user denied");
  }
  return false;
}

export function subscribeWalletEvents(handlers: {
  onAccountsChanged: (accounts: string[]) => void;
  onChainChanged: (chainId: number | null) => void;
}): () => void {
  const provider = getEthereumProvider();
  if (!provider?.on || !provider.removeListener) {
    return () => {
      // Không có EIP-1193 event emitter khả dụng
    };
  }

  const accountsListener = (accountsRaw: unknown) => {
    const accounts = Array.isArray(accountsRaw)
      ? accountsRaw.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      : [];
    handlers.onAccountsChanged(accounts);
  };

  const chainListener = (chainRaw: unknown) => {
    handlers.onChainChanged(parseChainIdValue(chainRaw));
  };

  provider.on("accountsChanged", accountsListener);
  provider.on("chainChanged", chainListener);

  return () => {
    provider.removeListener?.("accountsChanged", accountsListener);
    provider.removeListener?.("chainChanged", chainListener);
  };
}

export function buildExplorerTxUrl(chainId: number, txHash: string): string | null {
  const customBase = import.meta.env.VITE_BLOCK_EXPLORER_URL;
  if (typeof customBase === "string" && customBase.trim().length > 0) {
    return `${customBase.replace(/\/+$/, "")}/tx/${txHash}`;
  }
  if (chainId === 11155111) {
    return `https://sepolia.etherscan.io/tx/${txHash}`;
  }
  if (chainId === 84532) {
    return `https://sepolia.basescan.org/tx/${txHash}`;
  }
  return null;
}
