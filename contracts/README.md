# CertChain Smart Contracts

Foundry workspace chứa hợp đồng thông minh EVM cho hệ thống phát hành và xác thực chứng chỉ đào tạo CertChain (`T-004`).

## Cấu trúc thư mục

- `src/ICertChainRegistry.sol`: interface, enum trạng thái, struct, custom errors và 6 event on-chain (không chứa PII).
- `src/CertChainRegistry.sol`: hợp đồng `Ownable2Step` duy nhất quản lý issuer, ví được ủy quyền (tối đa 1 ví `AUTHORIZED` cho mỗi issuer, 1 ví chỉ thuộc 1 issuer), phát hành Merkle root theo lô (`publishBatch`) và thu hồi từng leaf (`revokeCredential`).
- `test/CertChainRegistry.t.sol`: unit test luồng chuẩn, sự kiện, `Ownable2Step`, xoay vòng ví, `SUSPENDED`/`REVOKED`, bất biến batch và lỗi proof.
- `test/MerkleParity.t.sol`: kiểm thử khớp từng byte với fixture chung [merkle-v1.json](../packages/credential-core/fixtures/merkle-v1.json) từ `@certchain/credential-core`.
- `test/CertChainRegistry.fuzz.t.sol`: fuzz test phát hành bất biến, cô lập thu hồi và xoay vòng ví.
- `test/CertChainRegistry.invariant.t.sol`: stateful invariant test với `CertChainRegistryHandler`.
- `script/DeployRegistry.s.sol` & `script/SeedAnvil.s.sol`: script triển khai và khởi tạo dữ liệu mẫu dùng biến môi trường (không nhúng private key).
- `abi/CertChainRegistry.abi.json`: ABI đã trích xuất để dùng cho Backend (`T-005`), Frontend (`T-006`), Verifier (`T-007`) và Worker (`T-008`).
- `deployments/31337.json` & `deployments/networks.json`: manifest địa chỉ contract theo từng mạng.

## Cài đặt và lệnh kiểm tra

Từ `project/contracts/`:

```powershell
npm ci
npm run fmt:check
npm run build
npm test
npm run export:abi
npm run verify:anvil
```

Các lệnh chạy kiểm tra riêng lẻ:

```powershell
npm run test:parity
npm run test:invariant
npm run check:abi
```

## Quy tắc đồng bộ Leaf với `@certchain/credential-core`

Mọi phép tính leaf phải trùng khớp với `project/packages/credential-core/src/merkle.ts`:

```solidity
bytes32 leaf = keccak256(
    bytes.concat(keccak256(abi.encode(chainId, registryAddress, issuerId, batchId, payloadDigest)))
);
```

## Triển khai mạng thực (Base Sepolia `84532`)

Không lưu RPC key hoặc private key trong repository. Truyền trực tiếp qua biến môi trường khi deploy:

```powershell
forge script script/DeployRegistry.s.sol:DeployRegistry --rpc-url $env:BASE_SEPOLIA_RPC_URL --broadcast --private-key $env:DEPLOYER_PRIVATE_KEY
```
