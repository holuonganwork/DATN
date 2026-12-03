// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/**
 * @title ICertChainRegistry
 * @notice Interface for the CertChain EVM anchor registry managing issuers, authorized wallets,
 *         Merkle batch roots, and per-leaf credential revocations without storing PII on-chain.
 */
interface ICertChainRegistry {
    enum IssuerStatus {
        NONE,
        ACTIVE,
        SUSPENDED,
        REVOKED
    }

    struct IssuerRecord {
        string issuerId;
        address activeWallet;
        IssuerStatus status;
        uint64 registeredAt;
        uint64 updatedAt;
    }

    struct BatchRecord {
        string batchId;
        string issuerId;
        bytes32 merkleRoot;
        address publishedBy;
        uint64 publishedAt;
        bool exists;
    }

    error EmptyIssuerId();
    error EmptyBatchId();
    error InvalidWalletAddress();
    error InvalidMerkleRoot();
    error InvalidLeaf();
    error IssuerAlreadyExists(bytes32 issuerKey);
    error IssuerNotFound(bytes32 issuerKey);
    error IssuerNotActive(bytes32 issuerKey, IssuerStatus currentStatus);
    error IssuerPermanentlyRevoked(bytes32 issuerKey);
    error InvalidIssuerStatus(IssuerStatus targetStatus);
    error WalletAlreadyAssigned(address wallet, bytes32 assignedIssuerKey);
    error WalletNotAssigned(bytes32 issuerKey);
    error UnauthorizedIssuerWallet(bytes32 issuerKey, address caller);
    error BatchAlreadyExists(bytes32 batchKey);
    error BatchNotFound(bytes32 batchKey);
    error InvalidMerkleProof(bytes32 batchKey, bytes32 leaf);
    error CredentialAlreadyRevoked(bytes32 batchKey, bytes32 leaf);

    event IssuerRegistered(
        bytes32 indexed issuerKey, string issuerId, address indexed admin, uint64 registeredAt
    );

    event IssuerStatusUpdated(
        bytes32 indexed issuerKey,
        string issuerId,
        IssuerStatus previousStatus,
        IssuerStatus newStatus,
        address indexed admin,
        uint64 updatedAt
    );

    event IssuerWalletAuthorized(
        bytes32 indexed issuerKey,
        string issuerId,
        address indexed previousWallet,
        address indexed newWallet,
        uint64 updatedAt
    );

    event IssuerWalletRevoked(
        bytes32 indexed issuerKey, string issuerId, address indexed revokedWallet, uint64 updatedAt
    );

    event BatchPublished(
        bytes32 indexed batchKey,
        bytes32 indexed issuerKey,
        bytes32 indexed merkleRoot,
        string batchId,
        string issuerId,
        address publishedBy,
        uint64 publishedAt
    );

    event CredentialRevoked(
        bytes32 indexed batchKey,
        bytes32 indexed issuerKey,
        bytes32 indexed leaf,
        string batchId,
        string issuerId,
        address revokedBy,
        uint64 revokedAt
    );

    function registerIssuer(string calldata issuerId) external;

    function setIssuerStatus(string calldata issuerId, IssuerStatus newStatus) external;

    function authorizeIssuerWallet(string calldata issuerId, address wallet) external;

    function revokeIssuerWallet(string calldata issuerId) external;

    function publishBatch(string calldata issuerId, string calldata batchId, bytes32 merkleRoot)
        external;

    function revokeCredential(string calldata batchId, bytes32 leaf, bytes32[] calldata proof)
        external;

    function getIssuer(string calldata issuerId) external view returns (IssuerRecord memory);

    function getAuthorizedWallet(string calldata issuerId) external view returns (address);

    function getIssuerKeyByWallet(address wallet) external view returns (bytes32);

    function isAuthorizedWallet(string calldata issuerId, address wallet)
        external
        view
        returns (bool);

    function getBatch(string calldata batchId) external view returns (BatchRecord memory);

    function isRevoked(string calldata batchId, bytes32 leaf) external view returns (bool);

    function getRevokedAt(string calldata batchId, bytes32 leaf) external view returns (uint64);

    function computeLeaf(
        uint256 chainId,
        address registryAddress,
        string calldata issuerId,
        string calldata batchId,
        bytes32 payloadDigest
    ) external pure returns (bytes32);

    function computeLocalLeaf(
        string calldata issuerId,
        string calldata batchId,
        bytes32 payloadDigest
    ) external view returns (bytes32);

    function verifyCredentialProof(string calldata batchId, bytes32 leaf, bytes32[] calldata proof)
        external
        view
        returns (bool);

    function verifyCredentialPayload(
        string calldata issuerId,
        string calldata batchId,
        bytes32 payloadDigest,
        bytes32[] calldata proof
    ) external view returns (bool valid, bool revoked, bytes32 leaf);
}
