import { decodeFunctionData, encodeDeployData, encodeFunctionData, getAddress } from "viem";
import { CERTCHAIN_REGISTRY_ABI } from "./abi/certchain-registry.abi";

export const normalizeEvmAddress = (address: string): `0x${string}` => {
  return getAddress(address.trim()) as `0x${string}`;
};

export const normalizeHex32 = (hexValue: string): `0x${string}` => {
  const normalized = hexValue.trim().toLowerCase();
  if (!/^0x[0-9a-f]{64}$/.test(normalized)) {
    throw new Error(`Invalid bytes32 value: ${hexValue}`);
  }
  return normalized as `0x${string}`;
};

export const encodeRegisterIssuerCalldata = (issuerId: string): `0x${string}` =>
  encodeFunctionData({
    abi: CERTCHAIN_REGISTRY_ABI,
    functionName: "registerIssuer",
    args: [issuerId],
  });

export const encodeAuthorizeIssuerWalletCalldata = (
  issuerId: string,
  walletAddress: string,
): `0x${string}` =>
  encodeFunctionData({
    abi: CERTCHAIN_REGISTRY_ABI,
    functionName: "authorizeIssuerWallet",
    args: [issuerId, normalizeEvmAddress(walletAddress)],
  });

export const encodeRevokeIssuerWalletCalldata = (issuerId: string): `0x${string}` =>
  encodeFunctionData({
    abi: CERTCHAIN_REGISTRY_ABI,
    functionName: "revokeIssuerWallet",
    args: [issuerId],
  });

export const encodePublishBatchCalldata = (
  issuerId: string,
  batchId: string,
  merkleRoot: string,
): `0x${string}` =>
  encodeFunctionData({
    abi: CERTCHAIN_REGISTRY_ABI,
    functionName: "publishBatch",
    args: [issuerId, batchId, normalizeHex32(merkleRoot)],
  });

export const encodeRevokeCredentialCalldata = (
  batchId: string,
  leaf: string,
  proof: string[],
): `0x${string}` =>
  encodeFunctionData({
    abi: CERTCHAIN_REGISTRY_ABI,
    functionName: "revokeCredential",
    args: [batchId, normalizeHex32(leaf), proof.map(normalizeHex32)],
  });

export const decodeRegistryCalldata = (data: `0x${string}`) =>
  decodeFunctionData({
    abi: CERTCHAIN_REGISTRY_ABI,
    data,
  });

export const encodeDeployRegistryData = (
  bytecode: `0x${string}`,
  initialOwner: string,
): `0x${string}` =>
  encodeDeployData({
    abi: CERTCHAIN_REGISTRY_ABI,
    bytecode,
    args: [normalizeEvmAddress(initialOwner)],
  });
