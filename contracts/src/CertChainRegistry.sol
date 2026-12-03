// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {ICertChainRegistry} from "./ICertChainRegistry.sol";

/**
 * @title CertChainRegistry
 * @notice Single-entrypoint EVM registry anchoring issuer authorization, immutable Merkle roots
 *         for credential batches, and monotonic per-leaf revocations.
 */
contract CertChainRegistry is Ownable2Step, ICertChainRegistry {
    mapping(bytes32 issuerKey => IssuerRecord) private _issuers;
    mapping(address wallet => bytes32 issuerKey) private _walletToIssuer;
    mapping(bytes32 batchKey => BatchRecord) private _batches;
    mapping(bytes32 batchKey => bytes32 issuerKey) private _batchIssuerKey;
    mapping(bytes32 batchKey => mapping(bytes32 leaf => uint64 revokedAt)) private _revokedAt;

    constructor(address initialOwner) Ownable(initialOwner) {}

    /// @inheritdoc ICertChainRegistry
    function registerIssuer(string calldata issuerId) external onlyOwner {
        bytes32 issuerKey = _requireIssuerKey(issuerId);
        if (_issuers[issuerKey].status != IssuerStatus.NONE) {
            revert IssuerAlreadyExists(issuerKey);
        }

        uint64 ts = uint64(block.timestamp);
        _issuers[issuerKey] = IssuerRecord({
            issuerId: issuerId,
            activeWallet: address(0),
            status: IssuerStatus.ACTIVE,
            registeredAt: ts,
            updatedAt: ts
        });

        emit IssuerRegistered(issuerKey, issuerId, msg.sender, ts);
    }

    /// @inheritdoc ICertChainRegistry
    function setIssuerStatus(string calldata issuerId, IssuerStatus newStatus) external onlyOwner {
        bytes32 issuerKey = _requireIssuerKey(issuerId);
        IssuerRecord storage issuer = _issuers[issuerKey];
        IssuerStatus previousStatus = issuer.status;

        if (previousStatus == IssuerStatus.NONE) {
            revert IssuerNotFound(issuerKey);
        }
        if (previousStatus == IssuerStatus.REVOKED) {
            revert IssuerPermanentlyRevoked(issuerKey);
        }
        if (newStatus == IssuerStatus.NONE || newStatus == previousStatus) {
            revert InvalidIssuerStatus(newStatus);
        }

        uint64 ts = uint64(block.timestamp);

        // Permanently revoking an issuer immediately strips its active wallet so no further
        // batch publications or revocations can be signed on its behalf.
        if (newStatus == IssuerStatus.REVOKED && issuer.activeWallet != address(0)) {
            address revokedWallet = issuer.activeWallet;
            delete _walletToIssuer[revokedWallet];
            issuer.activeWallet = address(0);
            emit IssuerWalletRevoked(issuerKey, issuer.issuerId, revokedWallet, ts);
        }

        issuer.status = newStatus;
        issuer.updatedAt = ts;

        emit IssuerStatusUpdated(
            issuerKey, issuer.issuerId, previousStatus, newStatus, msg.sender, ts
        );
    }

    /// @inheritdoc ICertChainRegistry
    function authorizeIssuerWallet(string calldata issuerId, address wallet) external onlyOwner {
        bytes32 issuerKey = _requireIssuerKey(issuerId);
        if (wallet == address(0)) {
            revert InvalidWalletAddress();
        }

        IssuerRecord storage issuer = _issuers[issuerKey];
        if (issuer.status == IssuerStatus.NONE) {
            revert IssuerNotFound(issuerKey);
        }
        if (issuer.status == IssuerStatus.REVOKED) {
            revert IssuerPermanentlyRevoked(issuerKey);
        }

        bytes32 assignedIssuerKey = _walletToIssuer[wallet];
        if (assignedIssuerKey != bytes32(0)) {
            revert WalletAlreadyAssigned(wallet, assignedIssuerKey);
        }

        address previousWallet = issuer.activeWallet;
        if (previousWallet != address(0)) {
            delete _walletToIssuer[previousWallet];
        }

        uint64 ts = uint64(block.timestamp);
        issuer.activeWallet = wallet;
        issuer.updatedAt = ts;
        _walletToIssuer[wallet] = issuerKey;

        emit IssuerWalletAuthorized(issuerKey, issuer.issuerId, previousWallet, wallet, ts);
    }

    /// @inheritdoc ICertChainRegistry
    function revokeIssuerWallet(string calldata issuerId) external onlyOwner {
        bytes32 issuerKey = _requireIssuerKey(issuerId);
        IssuerRecord storage issuer = _issuers[issuerKey];
        if (issuer.status == IssuerStatus.NONE) {
            revert IssuerNotFound(issuerKey);
        }

        address revokedWallet = issuer.activeWallet;
        if (revokedWallet == address(0)) {
            revert WalletNotAssigned(issuerKey);
        }

        uint64 ts = uint64(block.timestamp);
        delete _walletToIssuer[revokedWallet];
        issuer.activeWallet = address(0);
        issuer.updatedAt = ts;

        emit IssuerWalletRevoked(issuerKey, issuer.issuerId, revokedWallet, ts);
    }

    /// @inheritdoc ICertChainRegistry
    function publishBatch(string calldata issuerId, string calldata batchId, bytes32 merkleRoot)
        external
    {
        bytes32 issuerKey = _requireIssuerKey(issuerId);
        bytes32 batchKey = _requireBatchKey(batchId);
        if (merkleRoot == bytes32(0)) {
            revert InvalidMerkleRoot();
        }

        IssuerRecord storage issuer = _requireActiveAuthorizedCaller(issuerKey);

        if (_batches[batchKey].exists) {
            revert BatchAlreadyExists(batchKey);
        }

        uint64 ts = uint64(block.timestamp);
        _batches[batchKey] = BatchRecord({
            batchId: batchId,
            issuerId: issuer.issuerId,
            merkleRoot: merkleRoot,
            publishedBy: msg.sender,
            publishedAt: ts,
            exists: true
        });
        _batchIssuerKey[batchKey] = issuerKey;

        emit BatchPublished(
            batchKey, issuerKey, merkleRoot, batchId, issuer.issuerId, msg.sender, ts
        );
    }

    /// @inheritdoc ICertChainRegistry
    function revokeCredential(string calldata batchId, bytes32 leaf, bytes32[] calldata proof)
        external
    {
        bytes32 batchKey = _requireBatchKey(batchId);
        if (leaf == bytes32(0)) {
            revert InvalidLeaf();
        }

        BatchRecord storage batch = _batches[batchKey];
        if (!batch.exists) {
            revert BatchNotFound(batchKey);
        }

        bytes32 issuerKey = _batchIssuerKey[batchKey];
        IssuerRecord storage issuer = _requireActiveAuthorizedCaller(issuerKey);

        if (_revokedAt[batchKey][leaf] != 0) {
            revert CredentialAlreadyRevoked(batchKey, leaf);
        }
        if (!MerkleProof.verifyCalldata(proof, batch.merkleRoot, leaf)) {
            revert InvalidMerkleProof(batchKey, leaf);
        }

        uint64 ts = uint64(block.timestamp);
        _revokedAt[batchKey][leaf] = ts;

        emit CredentialRevoked(
            batchKey, issuerKey, leaf, batch.batchId, issuer.issuerId, msg.sender, ts
        );
    }

    /// @inheritdoc ICertChainRegistry
    function getIssuer(string calldata issuerId) external view returns (IssuerRecord memory) {
        return _issuers[keccak256(bytes(issuerId))];
    }

    /// @inheritdoc ICertChainRegistry
    function getAuthorizedWallet(string calldata issuerId) external view returns (address) {
        return _issuers[keccak256(bytes(issuerId))].activeWallet;
    }

    /// @inheritdoc ICertChainRegistry
    function getIssuerKeyByWallet(address wallet) external view returns (bytes32) {
        return _walletToIssuer[wallet];
    }

    /// @inheritdoc ICertChainRegistry
    function isAuthorizedWallet(string calldata issuerId, address wallet)
        external
        view
        returns (bool)
    {
        if (wallet == address(0) || bytes(issuerId).length == 0) {
            return false;
        }
        IssuerRecord storage issuer = _issuers[keccak256(bytes(issuerId))];
        return issuer.status == IssuerStatus.ACTIVE && issuer.activeWallet == wallet;
    }

    /// @inheritdoc ICertChainRegistry
    function getBatch(string calldata batchId) external view returns (BatchRecord memory) {
        return _batches[keccak256(bytes(batchId))];
    }

    /// @inheritdoc ICertChainRegistry
    function isRevoked(string calldata batchId, bytes32 leaf) external view returns (bool) {
        return _revokedAt[keccak256(bytes(batchId))][leaf] != 0;
    }

    /// @inheritdoc ICertChainRegistry
    function getRevokedAt(string calldata batchId, bytes32 leaf) external view returns (uint64) {
        return _revokedAt[keccak256(bytes(batchId))][leaf];
    }

    /// @inheritdoc ICertChainRegistry
    function computeLeaf(
        uint256 chainId,
        address registryAddress,
        string calldata issuerId,
        string calldata batchId,
        bytes32 payloadDigest
    ) public pure returns (bytes32) {
        // Matches OpenZeppelin StandardMerkleTree double-hashed ABI-encoded leaf tuple:
        // keccak256(bytes.concat(keccak256(abi.encode(...))))
        return keccak256(
            bytes.concat(
                keccak256(abi.encode(chainId, registryAddress, issuerId, batchId, payloadDigest))
            )
        );
    }

    /// @inheritdoc ICertChainRegistry
    function computeLocalLeaf(
        string calldata issuerId,
        string calldata batchId,
        bytes32 payloadDigest
    ) public view returns (bytes32) {
        return computeLeaf(block.chainid, address(this), issuerId, batchId, payloadDigest);
    }

    /// @inheritdoc ICertChainRegistry
    function verifyCredentialProof(string calldata batchId, bytes32 leaf, bytes32[] calldata proof)
        external
        view
        returns (bool)
    {
        BatchRecord storage batch = _batches[keccak256(bytes(batchId))];
        if (!batch.exists || leaf == bytes32(0)) {
            return false;
        }
        return MerkleProof.verifyCalldata(proof, batch.merkleRoot, leaf);
    }

    /// @inheritdoc ICertChainRegistry
    function verifyCredentialPayload(
        string calldata issuerId,
        string calldata batchId,
        bytes32 payloadDigest,
        bytes32[] calldata proof
    ) external view returns (bool valid, bool revoked, bytes32 leaf) {
        bytes32 batchKey = keccak256(bytes(batchId));
        BatchRecord storage batch = _batches[batchKey];
        if (
            !batch.exists || bytes(issuerId).length == 0
                || _batchIssuerKey[batchKey] != keccak256(bytes(issuerId))
        ) {
            return (false, false, bytes32(0));
        }

        leaf = computeLocalLeaf(issuerId, batchId, payloadDigest);
        valid = MerkleProof.verifyCalldata(proof, batch.merkleRoot, leaf);
        revoked = valid && _revokedAt[batchKey][leaf] != 0;
    }

    function _requireIssuerKey(string calldata issuerId) private pure returns (bytes32) {
        if (bytes(issuerId).length == 0) {
            revert EmptyIssuerId();
        }
        return keccak256(bytes(issuerId));
    }

    function _requireBatchKey(string calldata batchId) private pure returns (bytes32) {
        if (bytes(batchId).length == 0) {
            revert EmptyBatchId();
        }
        return keccak256(bytes(batchId));
    }

    function _requireActiveAuthorizedCaller(bytes32 issuerKey)
        private
        view
        returns (IssuerRecord storage issuer)
    {
        issuer = _issuers[issuerKey];
        if (issuer.status == IssuerStatus.NONE) {
            revert IssuerNotFound(issuerKey);
        }
        if (issuer.status != IssuerStatus.ACTIVE) {
            revert IssuerNotActive(issuerKey, issuer.status);
        }
        if (issuer.activeWallet != msg.sender) {
            revert UnauthorizedIssuerWallet(issuerKey, msg.sender);
        }
    }
}
