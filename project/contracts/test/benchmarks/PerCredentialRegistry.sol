// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title PerCredentialRegistry (Benchmark-only Option B comparison contract)
/// @notice Stores and revokes one on-chain transaction per credential to benchmark gas/throughput
///         against CertChainRegistry's O(1)-tx batch Merkle root model (Option C).
contract PerCredentialRegistry {
    struct CredentialRecord {
        address issuer;
        bytes32 payloadHash;
        bytes32 pdfHash;
        uint64 issuedAt;
        bool revoked;
        uint64 revokedAt;
    }

    mapping(bytes32 => CredentialRecord) private _credentials;

    event CredentialIssued(
        bytes32 indexed credentialIdHash,
        address indexed issuer,
        bytes32 payloadHash,
        bytes32 pdfHash,
        uint64 issuedAt
    );

    event CredentialRevoked(bytes32 indexed credentialIdHash, address indexed issuer, uint64 revokedAt);

    error CredentialAlreadyExists(bytes32 credentialIdHash);
    error CredentialNotFound(bytes32 credentialIdHash);
    error UnauthorizedIssuer(address caller, address expectedIssuer);
    error CredentialAlreadyRevoked(bytes32 credentialIdHash);

    function issueCredential(bytes32 credentialIdHash, bytes32 payloadHash, bytes32 pdfHash)
        external
    {
        if (_credentials[credentialIdHash].issuedAt != 0) {
            revert CredentialAlreadyExists(credentialIdHash);
        }
        uint64 ts = uint64(block.timestamp);
        _credentials[credentialIdHash] = CredentialRecord({
            issuer: msg.sender,
            payloadHash: payloadHash,
            pdfHash: pdfHash,
            issuedAt: ts,
            revoked: false,
            revokedAt: 0
        });
        emit CredentialIssued(credentialIdHash, msg.sender, payloadHash, pdfHash, ts);
    }

    function revokeCredential(bytes32 credentialIdHash) external {
        CredentialRecord storage record = _credentials[credentialIdHash];
        if (record.issuedAt == 0) {
            revert CredentialNotFound(credentialIdHash);
        }
        if (record.issuer != msg.sender) {
            revert UnauthorizedIssuer(msg.sender, record.issuer);
        }
        if (record.revoked) {
            revert CredentialAlreadyRevoked(credentialIdHash);
        }
        uint64 ts = uint64(block.timestamp);
        record.revoked = true;
        record.revokedAt = ts;
        emit CredentialRevoked(credentialIdHash, msg.sender, ts);
    }

    function getCredential(bytes32 credentialIdHash)
        external
        view
        returns (
            address issuer,
            bytes32 payloadHash,
            bytes32 pdfHash,
            uint64 issuedAt,
            bool revoked,
            uint64 revokedAt
        )
    {
        CredentialRecord storage record = _credentials[credentialIdHash];
        return (
            record.issuer,
            record.payloadHash,
            record.pdfHash,
            record.issuedAt,
            record.revoked,
            record.revokedAt
        );
    }
}
