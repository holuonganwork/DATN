// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {CertChainRegistry} from "../src/CertChainRegistry.sol";
import {ICertChainRegistry} from "../src/ICertChainRegistry.sol";

contract CertChainRegistryTest is Test {
    CertChainRegistry internal registry;

    address internal admin = makeAddr("admin");
    address internal nextAdmin = makeAddr("nextAdmin");
    address internal stranger = makeAddr("stranger");
    address internal walletA1 = makeAddr("walletA1");
    address internal walletA2 = makeAddr("walletA2");
    address internal walletB1 = makeAddr("walletB1");

    string internal constant ISSUER_A = "org_alpha";
    string internal constant ISSUER_B = "org_beta";
    string internal constant BATCH_1 = "bat_2026_001";
    string internal constant BATCH_2 = "bat_2026_002";

    function setUp() public {
        vm.prank(admin);
        registry = new CertChainRegistry(admin);
    }

    function _hashPair(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a < b ? keccak256(abi.encodePacked(a, b)) : keccak256(abi.encodePacked(b, a));
    }

    function _registerAndAuthorize(string memory issuerId, address wallet) internal {
        vm.startPrank(admin);
        registry.registerIssuer(issuerId);
        registry.authorizeIssuerWallet(issuerId, wallet);
        vm.stopPrank();
    }

    function _buildTwoLeafTree(string memory issuerId, string memory batchId)
        internal
        view
        returns (
            bytes32 root,
            bytes32 leaf0,
            bytes32 leaf1,
            bytes32[] memory proof0,
            bytes32[] memory proof1,
            bytes32 digest0,
            bytes32 digest1
        )
    {
        digest0 = keccak256(abi.encodePacked("payload-0-", batchId));
        digest1 = keccak256(abi.encodePacked("payload-1-", batchId));
        leaf0 = registry.computeLocalLeaf(issuerId, batchId, digest0);
        leaf1 = registry.computeLocalLeaf(issuerId, batchId, digest1);
        root = _hashPair(leaf0, leaf1);

        proof0 = new bytes32[](1);
        proof0[0] = leaf1;

        proof1 = new bytes32[](1);
        proof1[0] = leaf0;
    }

    function test_HappyPathLifecycleAndEvents() public {
        bytes32 issuerKeyA = keccak256(bytes(ISSUER_A));
        bytes32 batchKey1 = keccak256(bytes(BATCH_1));
        uint64 ts = uint64(block.timestamp);

        vm.expectEmit(true, true, false, true, address(registry));
        emit ICertChainRegistry.IssuerRegistered(issuerKeyA, ISSUER_A, admin, ts);
        vm.prank(admin);
        registry.registerIssuer(ISSUER_A);

        vm.expectEmit(true, true, true, true, address(registry));
        emit ICertChainRegistry.IssuerWalletAuthorized(
            issuerKeyA, ISSUER_A, address(0), walletA1, ts
        );
        vm.prank(admin);
        registry.authorizeIssuerWallet(ISSUER_A, walletA1);

        assertTrue(registry.isAuthorizedWallet(ISSUER_A, walletA1));
        assertEq(registry.getAuthorizedWallet(ISSUER_A), walletA1);
        assertEq(registry.getIssuerKeyByWallet(walletA1), issuerKeyA);

        (bytes32 root, bytes32 leaf0, bytes32 leaf1, bytes32[] memory proof0,, bytes32 digest0,) =
            _buildTwoLeafTree(ISSUER_A, BATCH_1);

        vm.warp(ts + 60);
        uint64 publishTs = uint64(block.timestamp);
        vm.expectEmit(true, true, true, true, address(registry));
        emit ICertChainRegistry.BatchPublished(
            batchKey1, issuerKeyA, root, BATCH_1, ISSUER_A, walletA1, publishTs
        );
        vm.prank(walletA1);
        registry.publishBatch(ISSUER_A, BATCH_1, root);

        ICertChainRegistry.BatchRecord memory batch = registry.getBatch(BATCH_1);
        assertTrue(batch.exists);
        assertEq(batch.batchId, BATCH_1);
        assertEq(batch.issuerId, ISSUER_A);
        assertEq(batch.merkleRoot, root);
        assertEq(batch.publishedBy, walletA1);
        assertEq(batch.publishedAt, publishTs);

        assertTrue(registry.verifyCredentialProof(BATCH_1, leaf0, proof0));
        (bool validBefore, bool revokedBefore, bytes32 computedLeaf) =
            registry.verifyCredentialPayload(ISSUER_A, BATCH_1, digest0, proof0);
        assertTrue(validBefore);
        assertFalse(revokedBefore);
        assertEq(computedLeaf, leaf0);

        vm.warp(publishTs + 120);
        uint64 revokeTs = uint64(block.timestamp);
        vm.expectEmit(true, true, true, true, address(registry));
        emit ICertChainRegistry.CredentialRevoked(
            batchKey1, issuerKeyA, leaf0, BATCH_1, ISSUER_A, walletA1, revokeTs
        );
        vm.prank(walletA1);
        registry.revokeCredential(BATCH_1, leaf0, proof0);

        assertTrue(registry.isRevoked(BATCH_1, leaf0));
        assertEq(registry.getRevokedAt(BATCH_1, leaf0), revokeTs);
        assertFalse(registry.isRevoked(BATCH_1, leaf1));
        assertEq(registry.getRevokedAt(BATCH_1, leaf1), 0);

        (bool validAfter, bool revokedAfter,) =
            registry.verifyCredentialPayload(ISSUER_A, BATCH_1, digest0, proof0);
        assertTrue(validAfter);
        assertTrue(revokedAfter);
    }

    function test_SingleLeafTreePublishAndRevoke() public {
        _registerAndAuthorize(ISSUER_A, walletA1);
        bytes32 digest = keccak256("single-leaf");
        bytes32 leaf = registry.computeLocalLeaf(ISSUER_A, BATCH_1, digest);
        bytes32[] memory emptyProof = new bytes32[](0);

        vm.prank(walletA1);
        registry.publishBatch(ISSUER_A, BATCH_1, leaf);

        assertTrue(registry.verifyCredentialProof(BATCH_1, leaf, emptyProof));

        vm.prank(walletA1);
        registry.revokeCredential(BATCH_1, leaf, emptyProof);
        assertTrue(registry.isRevoked(BATCH_1, leaf));
    }

    function test_AdminAccessControlAndOwnable2Step() public {
        vm.expectRevert(
            abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger)
        );
        vm.prank(stranger);
        registry.registerIssuer(ISSUER_A);

        vm.expectRevert(
            abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger)
        );
        vm.prank(stranger);
        registry.authorizeIssuerWallet(ISSUER_A, walletA1);

        vm.expectRevert(
            abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger)
        );
        vm.prank(stranger);
        registry.setIssuerStatus(ISSUER_A, ICertChainRegistry.IssuerStatus.SUSPENDED);

        vm.expectRevert(
            abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger)
        );
        vm.prank(stranger);
        registry.revokeIssuerWallet(ISSUER_A);

        vm.prank(admin);
        registry.transferOwnership(nextAdmin);
        assertEq(registry.owner(), admin);

        vm.expectRevert(
            abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger)
        );
        vm.prank(stranger);
        registry.acceptOwnership();

        vm.prank(nextAdmin);
        registry.acceptOwnership();
        assertEq(registry.owner(), nextAdmin);

        vm.prank(nextAdmin);
        registry.registerIssuer(ISSUER_A);
        assertEq(registry.getIssuer(ISSUER_A).issuerId, ISSUER_A);
    }

    function test_IssuerCrossTenantAndWalletRotation() public {
        _registerAndAuthorize(ISSUER_A, walletA1);
        _registerAndAuthorize(ISSUER_B, walletB1);

        (bytes32 root, bytes32 leaf0,, bytes32[] memory proof0,,,) =
            _buildTwoLeafTree(ISSUER_A, BATCH_1);

        // Unauthorized caller and Issuer B cannot publish under Issuer A.
        bytes32 issuerKeyA = keccak256(bytes(ISSUER_A));
        vm.expectRevert(
            abi.encodeWithSelector(
                ICertChainRegistry.UnauthorizedIssuerWallet.selector, issuerKeyA, stranger
            )
        );
        vm.prank(stranger);
        registry.publishBatch(ISSUER_A, BATCH_1, root);

        vm.expectRevert(
            abi.encodeWithSelector(
                ICertChainRegistry.UnauthorizedIssuerWallet.selector, issuerKeyA, walletB1
            )
        );
        vm.prank(walletB1);
        registry.publishBatch(ISSUER_A, BATCH_1, root);

        vm.prank(walletA1);
        registry.publishBatch(ISSUER_A, BATCH_1, root);

        // Issuer B cannot revoke Issuer A's credential.
        vm.expectRevert(
            abi.encodeWithSelector(
                ICertChainRegistry.UnauthorizedIssuerWallet.selector, issuerKeyA, walletB1
            )
        );
        vm.prank(walletB1);
        registry.revokeCredential(BATCH_1, leaf0, proof0);

        // Cannot assign walletB1 to Issuer A while it is assigned to Issuer B.
        vm.expectRevert(
            abi.encodeWithSelector(
                ICertChainRegistry.WalletAlreadyAssigned.selector,
                walletB1,
                keccak256(bytes(ISSUER_B))
            )
        );
        vm.prank(admin);
        registry.authorizeIssuerWallet(ISSUER_A, walletB1);

        // Rotate Issuer A from walletA1 to walletA2.
        vm.expectEmit(true, true, true, true, address(registry));
        emit ICertChainRegistry.IssuerWalletAuthorized(
            issuerKeyA, ISSUER_A, walletA1, walletA2, uint64(block.timestamp)
        );
        vm.prank(admin);
        registry.authorizeIssuerWallet(ISSUER_A, walletA2);

        assertFalse(registry.isAuthorizedWallet(ISSUER_A, walletA1));
        assertTrue(registry.isAuthorizedWallet(ISSUER_A, walletA2));
        assertEq(registry.getIssuerKeyByWallet(walletA1), bytes32(0));

        // Old walletA1 cannot publish or revoke anymore.
        vm.expectRevert(
            abi.encodeWithSelector(
                ICertChainRegistry.UnauthorizedIssuerWallet.selector, issuerKeyA, walletA1
            )
        );
        vm.prank(walletA1);
        registry.revokeCredential(BATCH_1, leaf0, proof0);

        // New walletA2 can revoke batches published by previous walletA1 of the same issuer.
        vm.prank(walletA2);
        registry.revokeCredential(BATCH_1, leaf0, proof0);
        assertTrue(registry.isRevoked(BATCH_1, leaf0));

        // After Issuer B's wallet is revoked, walletB1 can be reassigned to Issuer A.
        vm.prank(admin);
        registry.revokeIssuerWallet(ISSUER_B);
        assertEq(registry.getAuthorizedWallet(ISSUER_B), address(0));

        vm.prank(admin);
        registry.authorizeIssuerWallet(ISSUER_A, walletB1);
        assertEq(registry.getAuthorizedWallet(ISSUER_A), walletB1);
    }

    function test_IssuerSuspensionAndPermanentRevocation() public {
        _registerAndAuthorize(ISSUER_A, walletA1);
        (bytes32 root, bytes32 leaf0,, bytes32[] memory proof0,,,) =
            _buildTwoLeafTree(ISSUER_A, BATCH_1);
        vm.prank(walletA1);
        registry.publishBatch(ISSUER_A, BATCH_1, root);

        bytes32 issuerKeyA = keccak256(bytes(ISSUER_A));

        vm.prank(admin);
        registry.setIssuerStatus(ISSUER_A, ICertChainRegistry.IssuerStatus.SUSPENDED);
        assertFalse(registry.isAuthorizedWallet(ISSUER_A, walletA1));

        vm.expectRevert(
            abi.encodeWithSelector(
                ICertChainRegistry.IssuerNotActive.selector,
                issuerKeyA,
                ICertChainRegistry.IssuerStatus.SUSPENDED
            )
        );
        vm.prank(walletA1);
        registry.publishBatch(ISSUER_A, BATCH_2, root);

        vm.expectRevert(
            abi.encodeWithSelector(
                ICertChainRegistry.IssuerNotActive.selector,
                issuerKeyA,
                ICertChainRegistry.IssuerStatus.SUSPENDED
            )
        );
        vm.prank(walletA1);
        registry.revokeCredential(BATCH_1, leaf0, proof0);

        // Reactivate issuer and verify walletA1 regains capability.
        vm.prank(admin);
        registry.setIssuerStatus(ISSUER_A, ICertChainRegistry.IssuerStatus.ACTIVE);
        assertTrue(registry.isAuthorizedWallet(ISSUER_A, walletA1));

        // Permanently revoke issuer; wallet is cleared automatically.
        vm.expectEmit(true, true, true, true, address(registry));
        emit ICertChainRegistry.IssuerWalletRevoked(
            issuerKeyA, ISSUER_A, walletA1, uint64(block.timestamp)
        );
        vm.prank(admin);
        registry.setIssuerStatus(ISSUER_A, ICertChainRegistry.IssuerStatus.REVOKED);

        ICertChainRegistry.IssuerRecord memory issuer = registry.getIssuer(ISSUER_A);
        assertEq(uint8(issuer.status), uint8(ICertChainRegistry.IssuerStatus.REVOKED));
        assertEq(issuer.activeWallet, address(0));
        assertEq(registry.getIssuerKeyByWallet(walletA1), bytes32(0));

        vm.expectRevert(
            abi.encodeWithSelector(ICertChainRegistry.IssuerPermanentlyRevoked.selector, issuerKeyA)
        );
        vm.prank(admin);
        registry.setIssuerStatus(ISSUER_A, ICertChainRegistry.IssuerStatus.ACTIVE);

        vm.expectRevert(
            abi.encodeWithSelector(ICertChainRegistry.IssuerPermanentlyRevoked.selector, issuerKeyA)
        );
        vm.prank(admin);
        registry.authorizeIssuerWallet(ISSUER_A, walletA2);
    }

    function test_BatchImmutabilityAndProofValidationErrors() public {
        _registerAndAuthorize(ISSUER_A, walletA1);

        (
            bytes32 root1,
            bytes32 leaf0,
            bytes32 leaf1,
            bytes32[] memory proof0,
            bytes32[] memory proof1,,
        ) = _buildTwoLeafTree(ISSUER_A, BATCH_1);
        (bytes32 root2, bytes32 otherLeaf0,, bytes32[] memory otherProof0,,,) =
            _buildTwoLeafTree(ISSUER_A, BATCH_2);

        vm.prank(walletA1);
        registry.publishBatch(ISSUER_A, BATCH_1, root1);

        vm.prank(walletA1);
        registry.publishBatch(ISSUER_A, BATCH_2, root2);

        // Republishing same batchId reverts; root remains immutable.
        vm.expectRevert(
            abi.encodeWithSelector(
                ICertChainRegistry.BatchAlreadyExists.selector, keccak256(bytes(BATCH_1))
            )
        );
        vm.prank(walletA1);
        registry.publishBatch(ISSUER_A, BATCH_1, bytes32(uint256(999)));
        assertEq(registry.getBatch(BATCH_1).merkleRoot, root1);

        // Non-existent batch reverts.
        vm.expectRevert(
            abi.encodeWithSelector(
                ICertChainRegistry.BatchNotFound.selector, keccak256(bytes("bat_missing"))
            )
        );
        vm.prank(walletA1);
        registry.revokeCredential("bat_missing", leaf0, proof0);

        // Swapped proof within same batch reverts.
        vm.expectRevert(
            abi.encodeWithSelector(
                ICertChainRegistry.InvalidMerkleProof.selector, keccak256(bytes(BATCH_1)), leaf0
            )
        );
        vm.prank(walletA1);
        registry.revokeCredential(BATCH_1, leaf0, proof1);

        // Proof from another batch reverts.
        vm.expectRevert(
            abi.encodeWithSelector(
                ICertChainRegistry.InvalidMerkleProof.selector,
                keccak256(bytes(BATCH_1)),
                otherLeaf0
            )
        );
        vm.prank(walletA1);
        registry.revokeCredential(BATCH_1, otherLeaf0, otherProof0);

        // Valid revocation succeeds, second revocation reverts.
        vm.prank(walletA1);
        registry.revokeCredential(BATCH_1, leaf0, proof0);

        vm.expectRevert(
            abi.encodeWithSelector(
                ICertChainRegistry.CredentialAlreadyRevoked.selector,
                keccak256(bytes(BATCH_1)),
                leaf0
            )
        );
        vm.prank(walletA1);
        registry.revokeCredential(BATCH_1, leaf0, proof0);
        assertFalse(registry.isRevoked(BATCH_1, leaf1));
    }

    function test_InputValidationErrors() public {
        vm.prank(admin);
        vm.expectRevert(ICertChainRegistry.EmptyIssuerId.selector);
        registry.registerIssuer("");

        vm.prank(admin);
        registry.registerIssuer(ISSUER_A);

        vm.prank(admin);
        vm.expectRevert(
            abi.encodeWithSelector(
                ICertChainRegistry.IssuerAlreadyExists.selector, keccak256(bytes(ISSUER_A))
            )
        );
        registry.registerIssuer(ISSUER_A);

        vm.prank(admin);
        vm.expectRevert(ICertChainRegistry.InvalidWalletAddress.selector);
        registry.authorizeIssuerWallet(ISSUER_A, address(0));

        vm.prank(admin);
        vm.expectRevert(
            abi.encodeWithSelector(
                ICertChainRegistry.WalletNotAssigned.selector, keccak256(bytes(ISSUER_A))
            )
        );
        registry.revokeIssuerWallet(ISSUER_A);

        vm.prank(admin);
        registry.authorizeIssuerWallet(ISSUER_A, walletA1);

        vm.prank(walletA1);
        vm.expectRevert(ICertChainRegistry.EmptyBatchId.selector);
        registry.publishBatch(ISSUER_A, "", bytes32(uint256(1)));

        vm.prank(walletA1);
        vm.expectRevert(ICertChainRegistry.InvalidMerkleRoot.selector);
        registry.publishBatch(ISSUER_A, BATCH_1, bytes32(0));

        vm.prank(walletA1);
        vm.expectRevert(ICertChainRegistry.InvalidLeaf.selector);
        registry.revokeCredential(BATCH_1, bytes32(0), new bytes32[](0));
    }
}
