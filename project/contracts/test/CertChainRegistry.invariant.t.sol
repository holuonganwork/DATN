// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {CertChainRegistry} from "../src/CertChainRegistry.sol";
import {ICertChainRegistry} from "../src/ICertChainRegistry.sol";

contract CertChainRegistryHandler is Test {
    CertChainRegistry public registry;
    address public admin;

    string[] public issuerIds;
    address[] public wallets;
    string[] public publishedBatchIds;

    struct TrackedBatch {
        string batchId;
        string issuerId;
        bytes32 root;
        address publishedBy;
        uint64 publishedAt;
        bytes32 leaf0;
        bytes32 leaf1;
        bytes32[] proof0;
        bytes32[] proof1;
    }

    mapping(bytes32 batchKey => TrackedBatch) internal _trackedBatches;
    mapping(bytes32 batchKey => mapping(bytes32 leaf => bool)) public expectedRevoked;
    mapping(bytes32 issuerKey => bool) public expectedPermanentlyRevoked;

    uint256 internal batchCounter;
    uint256 public expectedRevertCount;

    constructor(CertChainRegistry _registry, address _admin) {
        registry = _registry;
        admin = _admin;

        issuerIds.push("org_inv_01");
        issuerIds.push("org_inv_02");
        issuerIds.push("org_inv_03");

        wallets.push(makeAddr("invWallet0"));
        wallets.push(makeAddr("invWallet1"));
        wallets.push(makeAddr("invWallet2"));
        wallets.push(makeAddr("invWallet3"));
        wallets.push(makeAddr("invWallet4"));
    }

    function _hashPair(bytes32 a, bytes32 b) internal pure returns (bytes32) {
        return a < b ? keccak256(abi.encodePacked(a, b)) : keccak256(abi.encodePacked(b, a));
    }

    function registerIssuer(uint256 issuerSeed) external {
        string memory issuerId = issuerIds[issuerSeed % issuerIds.length];
        vm.prank(admin);
        try registry.registerIssuer(issuerId) {}
        catch {
            expectedRevertCount += 1;
        }
    }

    function authorizeWallet(uint256 issuerSeed, uint256 walletSeed) external {
        string memory issuerId = issuerIds[issuerSeed % issuerIds.length];
        address wallet = wallets[walletSeed % wallets.length];
        vm.prank(admin);
        try registry.authorizeIssuerWallet(issuerId, wallet) {}
        catch {
            expectedRevertCount += 1;
        }
    }

    function revokeWallet(uint256 issuerSeed) external {
        string memory issuerId = issuerIds[issuerSeed % issuerIds.length];
        vm.prank(admin);
        try registry.revokeIssuerWallet(issuerId) {}
        catch {
            expectedRevertCount += 1;
        }
    }

    function setIssuerStatus(uint256 issuerSeed, uint8 statusSeed) external {
        string memory issuerId = issuerIds[issuerSeed % issuerIds.length];
        ICertChainRegistry.IssuerStatus target =
            ICertChainRegistry.IssuerStatus(1 + (statusSeed % 3));
        vm.prank(admin);
        try registry.setIssuerStatus(issuerId, target) {
            if (target == ICertChainRegistry.IssuerStatus.REVOKED) {
                expectedPermanentlyRevoked[keccak256(bytes(issuerId))] = true;
            }
        } catch {
            expectedRevertCount += 1;
        }
    }

    function publishBatch(uint256 issuerSeed, uint256 callerSeed, bytes32 salt) external {
        string memory issuerId = issuerIds[issuerSeed % issuerIds.length];
        address caller = wallets[callerSeed % wallets.length];
        string memory batchId = string.concat("bat_inv_", vm.toString(batchCounter));

        bytes32 digest0 = keccak256(abi.encodePacked(salt, batchCounter, uint256(0)));
        bytes32 digest1 = keccak256(abi.encodePacked(salt, batchCounter, uint256(1)));
        bytes32 leaf0 = registry.computeLocalLeaf(issuerId, batchId, digest0);
        bytes32 leaf1 = registry.computeLocalLeaf(issuerId, batchId, digest1);
        bytes32 root = _hashPair(leaf0, leaf1);

        vm.prank(caller);
        try registry.publishBatch(issuerId, batchId, root) {
            batchCounter += 1;
            bytes32 batchKey = keccak256(bytes(batchId));
            publishedBatchIds.push(batchId);

            bytes32[] memory proof0 = new bytes32[](1);
            proof0[0] = leaf1;
            bytes32[] memory proof1 = new bytes32[](1);
            proof1[0] = leaf0;

            _trackedBatches[batchKey] = TrackedBatch({
                batchId: batchId,
                issuerId: issuerId,
                root: root,
                publishedBy: caller,
                publishedAt: uint64(block.timestamp),
                leaf0: leaf0,
                leaf1: leaf1,
                proof0: proof0,
                proof1: proof1
            });
        } catch {
            expectedRevertCount += 1;
        }
    }

    function revokeCredential(uint256 batchSeed, uint256 leafChoice, uint256 callerSeed) external {
        if (publishedBatchIds.length == 0) {
            return;
        }
        string memory batchId = publishedBatchIds[batchSeed % publishedBatchIds.length];
        bytes32 batchKey = keccak256(bytes(batchId));
        TrackedBatch storage tracked = _trackedBatches[batchKey];
        address caller = wallets[callerSeed % wallets.length];

        bool useZero = leafChoice % 2 == 0;
        bytes32 leaf = useZero ? tracked.leaf0 : tracked.leaf1;
        bytes32[] memory proof = useZero ? tracked.proof0 : tracked.proof1;

        vm.prank(caller);
        try registry.revokeCredential(batchId, leaf, proof) {
            expectedRevoked[batchKey][leaf] = true;
        } catch {
            expectedRevertCount += 1;
        }
    }

    function getIssuerCount() external view returns (uint256) {
        return issuerIds.length;
    }

    function getWalletCount() external view returns (uint256) {
        return wallets.length;
    }

    function getPublishedBatchCount() external view returns (uint256) {
        return publishedBatchIds.length;
    }

    function getTrackedBatch(uint256 index) external view returns (TrackedBatch memory) {
        return _trackedBatches[keccak256(bytes(publishedBatchIds[index]))];
    }
}

contract CertChainRegistryInvariantTest is Test {
    CertChainRegistry internal registry;
    CertChainRegistryHandler internal handler;
    address internal admin = makeAddr("invariantAdmin");

    function setUp() public {
        vm.prank(admin);
        registry = new CertChainRegistry(admin);
        handler = new CertChainRegistryHandler(registry, admin);
        targetContract(address(handler));
    }

    function invariant_BatchRootImmutable() public view {
        uint256 count = handler.getPublishedBatchCount();
        for (uint256 i = 0; i < count; i++) {
            CertChainRegistryHandler.TrackedBatch memory expected = handler.getTrackedBatch(i);
            ICertChainRegistry.BatchRecord memory actual = registry.getBatch(expected.batchId);
            assertTrue(actual.exists);
            assertEq(actual.merkleRoot, expected.root);
            assertEq(actual.issuerId, expected.issuerId);
            assertEq(actual.publishedBy, expected.publishedBy);
            assertEq(actual.publishedAt, expected.publishedAt);
        }
    }

    function invariant_RevocationMonotonic() public view {
        uint256 count = handler.getPublishedBatchCount();
        for (uint256 i = 0; i < count; i++) {
            CertChainRegistryHandler.TrackedBatch memory tracked = handler.getTrackedBatch(i);
            bytes32 batchKey = keccak256(bytes(tracked.batchId));
            if (handler.expectedRevoked(batchKey, tracked.leaf0)) {
                assertTrue(registry.isRevoked(tracked.batchId, tracked.leaf0));
            }
            if (handler.expectedRevoked(batchKey, tracked.leaf1)) {
                assertTrue(registry.isRevoked(tracked.batchId, tracked.leaf1));
            }
        }
    }

    function invariant_WalletIssuerBijection() public view {
        uint256 issuerCount = handler.getIssuerCount();
        uint256 walletCount = handler.getWalletCount();

        for (uint256 i = 0; i < issuerCount; i++) {
            string memory issuerId = handler.issuerIds(i);
            ICertChainRegistry.IssuerRecord memory issuer = registry.getIssuer(issuerId);
            if (issuer.activeWallet != address(0)) {
                assertEq(
                    registry.getIssuerKeyByWallet(issuer.activeWallet), keccak256(bytes(issuerId))
                );
                for (uint256 j = i + 1; j < issuerCount; j++) {
                    ICertChainRegistry.IssuerRecord memory other =
                        registry.getIssuer(handler.issuerIds(j));
                    assertTrue(other.activeWallet != issuer.activeWallet);
                }
            }
        }

        for (uint256 w = 0; w < walletCount; w++) {
            address wallet = handler.wallets(w);
            bytes32 mappedIssuerKey = registry.getIssuerKeyByWallet(wallet);
            if (mappedIssuerKey != bytes32(0)) {
                bool matched = false;
                for (uint256 i = 0; i < issuerCount; i++) {
                    string memory issuerId = handler.issuerIds(i);
                    if (keccak256(bytes(issuerId)) == mappedIssuerKey) {
                        assertEq(registry.getAuthorizedWallet(issuerId), wallet);
                        matched = true;
                        break;
                    }
                }
                assertTrue(matched);
            }
        }
    }

    function invariant_RevokedIssuerTerminalAndWalletless() public view {
        uint256 issuerCount = handler.getIssuerCount();
        for (uint256 i = 0; i < issuerCount; i++) {
            string memory issuerId = handler.issuerIds(i);
            bytes32 issuerKey = keccak256(bytes(issuerId));
            ICertChainRegistry.IssuerRecord memory issuer = registry.getIssuer(issuerId);
            if (
                handler.expectedPermanentlyRevoked(issuerKey)
                    || issuer.status == ICertChainRegistry.IssuerStatus.REVOKED
            ) {
                assertEq(uint8(issuer.status), uint8(ICertChainRegistry.IssuerStatus.REVOKED));
                assertEq(issuer.activeWallet, address(0));
            }
        }
    }
}
