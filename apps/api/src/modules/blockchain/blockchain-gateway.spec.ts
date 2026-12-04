import {
  decodeRegistryCalldata,
  encodeAuthorizeIssuerWalletCalldata,
  encodePublishBatchCalldata,
  encodeRegisterIssuerCalldata,
  encodeRevokeCredentialCalldata,
  encodeRevokeIssuerWalletCalldata,
  MockBlockchainGateway,
} from "@certchain/blockchain";

describe("@certchain/blockchain (unit)", () => {
  const sampleRoot = `0x${"ab".repeat(32)}`;
  const sampleLeaf = `0x${"cd".repeat(32)}`;
  const sampleProof = [`0x${"ef".repeat(32)}`];
  const sampleWallet = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
  const registry = "0x5fbdb2315678afecb367f032d93f642f64180aa3";

  it("encodes calldata matching CertChainRegistry ABI for all 5 contract operations", () => {
    const reg = decodeRegistryCalldata(encodeRegisterIssuerCalldata("org_001"));
    expect(reg.functionName).toBe("registerIssuer");
    expect(reg.args).toEqual(["org_001"]);

    const auth = decodeRegistryCalldata(
      encodeAuthorizeIssuerWalletCalldata("org_001", sampleWallet),
    );
    expect(auth.functionName).toBe("authorizeIssuerWallet");
    expect(auth.args?.[0]).toBe("org_001");
    expect(String(auth.args?.[1]).toLowerCase()).toBe(sampleWallet.toLowerCase());

    const revWallet = decodeRegistryCalldata(encodeRevokeIssuerWalletCalldata("org_001"));
    expect(revWallet.functionName).toBe("revokeIssuerWallet");
    expect(revWallet.args).toEqual(["org_001"]);

    const pub = decodeRegistryCalldata(
      encodePublishBatchCalldata("org_001", "bat_001", sampleRoot),
    );
    expect(pub.functionName).toBe("publishBatch");
    expect(pub.args).toEqual(["org_001", "bat_001", sampleRoot]);

    const revCred = decodeRegistryCalldata(
      encodeRevokeCredentialCalldata("bat_001", sampleLeaf, sampleProof),
    );
    expect(revCred.functionName).toBe("revokeCredential");
    expect(revCred.args).toEqual(["bat_001", sampleLeaf, sampleProof]);
  });

  it("simulates success, revert, timeout, wrong-root, unauthorized-wallet and duplicate-event in MockBlockchainGateway", async () => {
    const gateway = new MockBlockchainGateway();
    gateway.authorizeWallet("org_1", sampleWallet);

    expect(await gateway.isAuthorizedWallet(31337, registry, "org_1", sampleWallet)).toBe(true);

    const okRes = await gateway.verifyTransactionSubmission({
      operation: "PUBLISH_BATCH",
      txHash: `0x${"11".repeat(32)}`,
      chainId: 31337,
      registryAddress: registry,
      issuerId: "org_1",
      batchId: "bat_1",
      merkleRoot: sampleRoot,
    });
    expect(okRes.status).toBe("CONFIRMED");
    expect(okRes.events).toHaveLength(1);
    expect((await gateway.getOnChainBatch(31337, registry, "bat_1")).merkleRoot).toBe(sampleRoot);

    gateway.setScenario("revert");
    const revRes = await gateway.verifyTransactionSubmission({
      operation: "PUBLISH_BATCH",
      txHash: `0x${"22".repeat(32)}`,
      chainId: 31337,
      registryAddress: registry,
      issuerId: "org_1",
      batchId: "bat_2",
      merkleRoot: sampleRoot,
    });
    expect(revRes.status).toBe("FAILED");
    expect(revRes.failureCode).toBe("TX_REVERTED");

    gateway.setScenario("wrong-root");
    const wrongRootRes = await gateway.verifyTransactionSubmission({
      operation: "PUBLISH_BATCH",
      txHash: `0x${"33".repeat(32)}`,
      chainId: 31337,
      registryAddress: registry,
      issuerId: "org_1",
      batchId: "bat_3",
      merkleRoot: sampleRoot,
    });
    expect(wrongRootRes.status).toBe("FAILED");
    expect(wrongRootRes.failureCode).toBe("MERKLE_ROOT_MISMATCH");

    gateway.setScenario("timeout");
    const timeoutRes = await gateway.verifyTransactionSubmission({
      operation: "PUBLISH_BATCH",
      txHash: `0x${"44".repeat(32)}`,
      chainId: 31337,
      registryAddress: registry,
      issuerId: "org_1",
      batchId: "bat_4",
      merkleRoot: sampleRoot,
    });
    expect(timeoutRes.status).toBe("UNAVAILABLE");

    gateway.setScenario("unauthorized-wallet");
    expect(await gateway.isAuthorizedWallet(31337, registry, "org_1", sampleWallet)).toBe(false);

    gateway.setScenario("duplicate-event");
    const dupRes = await gateway.verifyTransactionSubmission({
      operation: "REVOKE_CREDENTIAL",
      txHash: `0x${"55".repeat(32)}`,
      chainId: 31337,
      registryAddress: registry,
      issuerId: "org_1",
      batchId: "bat_1",
      leaf: sampleLeaf,
    });
    expect(dupRes.status).toBe("CONFIRMED");
    expect(dupRes.events).toHaveLength(2);
    expect((await gateway.isLeafRevoked(31337, registry, "bat_1", sampleLeaf)).revoked).toBe(true);
  });
});
