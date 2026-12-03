// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {stdJson} from "forge-std/StdJson.sol";
import {CertChainRegistry} from "../src/CertChainRegistry.sol";

contract MerkleParityTest is Test {
    using stdJson for string;

    string internal fixtureJson;
    uint256 internal anchorChainId;
    address internal anchorRegistryAddress;
    string internal anchorIssuerId;
    string internal anchorBatchId;
    string internal otherBatchId;
    bytes32 internal fixtureRoot;

    bytes32 internal digest0;
    bytes32 internal leaf0;
    bytes32[] internal proof0;

    bytes32 internal digest1;
    bytes32 internal leaf1;
    bytes32[] internal proof1;

    address internal admin = makeAddr("parityAdmin");
    address internal issuerWallet = makeAddr("parityIssuerWallet");

    CertChainRegistry internal registry;

    function setUp() public {
        fixtureJson = vm.readFile("../packages/credential-core/fixtures/merkle-v1.json");

        anchorChainId = fixtureJson.readUint(".anchor.chainId");
        anchorRegistryAddress = fixtureJson.readAddress(".anchor.registryAddress");
        anchorIssuerId = fixtureJson.readString(".anchor.issuerId");
        anchorBatchId = fixtureJson.readString(".anchor.batchId");
        otherBatchId = fixtureJson.readString(".otherBatchId");
        fixtureRoot = fixtureJson.readBytes32(".root");

        digest0 = fixtureJson.readBytes32(".credentials[0].payloadDigest");
        leaf0 = fixtureJson.readBytes32(".credentials[0].leaf");
        proof0 = fixtureJson.readBytes32Array(".credentials[0].path");

        digest1 = fixtureJson.readBytes32(".credentials[1].payloadDigest");
        leaf1 = fixtureJson.readBytes32(".credentials[1].leaf");
        proof1 = fixtureJson.readBytes32Array(".credentials[1].path");

        vm.chainId(anchorChainId);
        deployCodeTo(
            "CertChainRegistry.sol:CertChainRegistry", abi.encode(admin), anchorRegistryAddress
        );
        registry = CertChainRegistry(anchorRegistryAddress);

        vm.startPrank(admin);
        registry.registerIssuer(anchorIssuerId);
        registry.authorizeIssuerWallet(anchorIssuerId, issuerWallet);
        vm.stopPrank();
    }

    function test_LeafEncodingMatchesTypeScriptFixture() public view {
        bytes32 computed0 = registry.computeLeaf(
            anchorChainId, anchorRegistryAddress, anchorIssuerId, anchorBatchId, digest0
        );
        bytes32 computed1 = registry.computeLeaf(
            anchorChainId, anchorRegistryAddress, anchorIssuerId, anchorBatchId, digest1
        );

        assertEq(computed0, leaf0, "cred 0 leaf mismatch against merkle-v1.json");
        assertEq(computed1, leaf1, "cred 1 leaf mismatch against merkle-v1.json");

        assertEq(registry.computeLocalLeaf(anchorIssuerId, anchorBatchId, digest0), leaf0);
        assertEq(registry.computeLocalLeaf(anchorIssuerId, anchorBatchId, digest1), leaf1);
    }

    function test_PublishedBatchVerifiesAndRevokesFixtureVectors() public {
        vm.prank(issuerWallet);
        registry.publishBatch(anchorIssuerId, anchorBatchId, fixtureRoot);

        assertTrue(registry.verifyCredentialProof(anchorBatchId, leaf0, proof0));
        assertTrue(registry.verifyCredentialProof(anchorBatchId, leaf1, proof1));

        (bool valid0, bool revoked0, bytes32 resolvedLeaf0) =
            registry.verifyCredentialPayload(anchorIssuerId, anchorBatchId, digest0, proof0);
        assertTrue(valid0);
        assertFalse(revoked0);
        assertEq(resolvedLeaf0, leaf0);

        (bool valid1, bool revoked1, bytes32 resolvedLeaf1) =
            registry.verifyCredentialPayload(anchorIssuerId, anchorBatchId, digest1, proof1);
        assertTrue(valid1);
        assertFalse(revoked1);
        assertEq(resolvedLeaf1, leaf1);

        // Wrong proof within the same batch must fail.
        assertFalse(registry.verifyCredentialProof(anchorBatchId, leaf0, proof1));
        (bool swappedValid,,) =
            registry.verifyCredentialPayload(anchorIssuerId, anchorBatchId, digest0, proof1);
        assertFalse(swappedValid);

        // Different batchId produces a different leaf and must fail verification.
        bytes32 otherBatchLeaf = registry.computeLeaf(
            anchorChainId, anchorRegistryAddress, anchorIssuerId, otherBatchId, digest0
        );
        assertTrue(otherBatchLeaf != leaf0);
        assertFalse(registry.verifyCredentialProof(anchorBatchId, otherBatchLeaf, proof0));

        // Different chainId or registryAddress must change the leaf.
        bytes32 wrongChainLeaf = registry.computeLeaf(
            anchorChainId + 1, anchorRegistryAddress, anchorIssuerId, anchorBatchId, digest0
        );
        bytes32 wrongRegistryLeaf = registry.computeLeaf(
            anchorChainId,
            address(0x2222222222222222222222222222222222222222),
            anchorIssuerId,
            anchorBatchId,
            digest0
        );
        assertTrue(wrongChainLeaf != leaf0);
        assertTrue(wrongRegistryLeaf != leaf0);

        // Revoke credential 0 on-chain and ensure credential 1 remains unrevoked.
        vm.prank(issuerWallet);
        registry.revokeCredential(anchorBatchId, leaf0, proof0);

        (bool postValid0, bool postRevoked0,) =
            registry.verifyCredentialPayload(anchorIssuerId, anchorBatchId, digest0, proof0);
        assertTrue(postValid0);
        assertTrue(postRevoked0);

        (bool postValid1, bool postRevoked1,) =
            registry.verifyCredentialPayload(anchorIssuerId, anchorBatchId, digest1, proof1);
        assertTrue(postValid1);
        assertFalse(postRevoked1);
    }
}
