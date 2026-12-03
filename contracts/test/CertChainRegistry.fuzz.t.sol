// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {CertChainRegistry} from "../src/CertChainRegistry.sol";
import {ICertChainRegistry} from "../src/ICertChainRegistry.sol";

contract CertChainRegistryFuzzTest is Test {
    CertChainRegistry internal registry;
    address internal admin = makeAddr("fuzzAdmin");

    function setUp() public {
        vm.prank(admin);
        registry = new CertChainRegistry(admin);
    }

    function _hashPair(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a < b ? keccak256(abi.encodePacked(a, b)) : keccak256(abi.encodePacked(b, a));
    }

    function testFuzz_PublishBatchImmutableAndRejectsUnauthorized(
        string calldata issuerId,
        string calldata batchId,
        bytes32 merkleRoot,
        address authorizedWallet,
        address otherCaller
    ) public {
        vm.assume(bytes(issuerId).length > 0 && bytes(issuerId).length <= 64);
        vm.assume(bytes(batchId).length > 0 && bytes(batchId).length <= 64);
        vm.assume(merkleRoot != bytes32(0));
        vm.assume(authorizedWallet != address(0));
        vm.assume(otherCaller != authorizedWallet);

        vm.startPrank(admin);
        registry.registerIssuer(issuerId);
        registry.authorizeIssuerWallet(issuerId, authorizedWallet);
        vm.stopPrank();

        bytes32 issuerKey = keccak256(bytes(issuerId));
        vm.expectRevert(
            abi.encodeWithSelector(
                ICertChainRegistry.UnauthorizedIssuerWallet.selector, issuerKey, otherCaller
            )
        );
        vm.prank(otherCaller);
        registry.publishBatch(issuerId, batchId, merkleRoot);

        vm.prank(authorizedWallet);
        registry.publishBatch(issuerId, batchId, merkleRoot);

        vm.expectRevert(
            abi.encodeWithSelector(
                ICertChainRegistry.BatchAlreadyExists.selector, keccak256(bytes(batchId))
            )
        );
        vm.prank(authorizedWallet);
        registry.publishBatch(issuerId, batchId, keccak256(abi.encodePacked(merkleRoot)));

        assertEq(registry.getBatch(batchId).merkleRoot, merkleRoot);
    }

    function testFuzz_TwoLeafTreeRevocationIsolationAndTamperRejection(
        bytes32 digestA,
        bytes32 digestB,
        bytes32 tamperMask
    ) public {
        vm.assume(digestA != digestB);
        vm.assume(tamperMask != bytes32(0));

        address wallet = makeAddr("fuzzWallet");
        string memory issuerId = "org_fuzz";
        string memory batchId = "bat_fuzz";

        vm.startPrank(admin);
        registry.registerIssuer(issuerId);
        registry.authorizeIssuerWallet(issuerId, wallet);
        vm.stopPrank();

        bytes32 leafA = registry.computeLocalLeaf(issuerId, batchId, digestA);
        bytes32 leafB = registry.computeLocalLeaf(issuerId, batchId, digestB);
        bytes32 root = _hashPair(leafA, leafB);

        bytes32[] memory proofA = new bytes32[](1);
        proofA[0] = leafB;

        bytes32[] memory proofB = new bytes32[](1);
        proofB[0] = leafA;

        vm.prank(wallet);
        registry.publishBatch(issuerId, batchId, root);

        assertTrue(registry.verifyCredentialProof(batchId, leafA, proofA));
        assertTrue(registry.verifyCredentialProof(batchId, leafB, proofB));

        bytes32 tamperedLeaf = leafA ^ tamperMask;
        if (tamperedLeaf != leafA && tamperedLeaf != leafB) {
            assertFalse(registry.verifyCredentialProof(batchId, tamperedLeaf, proofA));
        }

        bytes32[] memory tamperedProof = new bytes32[](1);
        tamperedProof[0] = proofA[0] ^ tamperMask;
        assertFalse(registry.verifyCredentialProof(batchId, leafA, tamperedProof));

        vm.prank(wallet);
        registry.revokeCredential(batchId, leafA, proofA);
        assertTrue(registry.isRevoked(batchId, leafA));
        assertFalse(registry.isRevoked(batchId, leafB));
    }

    function testFuzz_WalletRotationMaintainsExclusiveOwnership(address wallet1, address wallet2)
        public
    {
        vm.assume(wallet1 != address(0) && wallet2 != address(0) && wallet1 != wallet2);

        vm.startPrank(admin);
        registry.registerIssuer("org_one");
        registry.registerIssuer("org_two");
        registry.authorizeIssuerWallet("org_one", wallet1);
        registry.authorizeIssuerWallet("org_one", wallet2);
        vm.stopPrank();

        assertEq(registry.getIssuerKeyByWallet(wallet1), bytes32(0));
        assertEq(registry.getIssuerKeyByWallet(wallet2), keccak256(bytes("org_one")));

        // wallet1 is now free to be assigned to org_two.
        vm.prank(admin);
        registry.authorizeIssuerWallet("org_two", wallet1);
        assertEq(registry.getIssuerKeyByWallet(wallet1), keccak256(bytes("org_two")));
    }
}
