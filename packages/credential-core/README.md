# Credential core

Package TypeScript dùng chung cho dữ liệu chứng chỉ, SHA-256 của PDF và Merkle proof. Cài workspace bằng `npm ci` từ thư mục `project/` và build bằng `npm run build --workspace @certchain/credential-core`.

## Quy tắc mã hóa

1. Chuẩn hóa giá trị văn bản bằng trim và Unicode NFC. Chuẩn hóa thời gian về UTC RFC 3339 đến giây. Trường tùy chọn `expiresAt` và `pdfSha256` dùng `null` khi vắng mặt.
2. Khi có PDF, dùng `computePdfSha256(bytes)` để tính SHA-256 trên toàn bộ byte của file. Ghi digest dạng hex chữ thường, có tiền tố `0x`, vào `payload.pdfSha256` trước khi tạo leaf. `verifyPdfSha256(bytes, expectedDigest)` đối chiếu với hash đã lưu.
3. Tính `payloadDigest = Keccak256(UTF8(JCS(payload)))` theo RFC 8785. Chỉ `payload` tham gia phép băm này.
4. Tạo leaf theo OpenZeppelin StandardMerkleTree bằng mã hóa ABI và băm Keccak-256 hai lần. Thứ tự và kiểu ABI của tuple phải giống đoạn dưới. Địa chỉ registry dùng hex chữ thường, ID issuer và batch dùng trim và NFC.

```solidity
bytes32 leaf = keccak256(bytes.concat(keccak256(abi.encode(
    chainId,         // uint256
    registryAddress, // address
    issuerId,        // string
    batchId,         // string
    payloadDigest    // bytes32
))));
```

OpenZeppelin sắp xếp leaf theo hash. Mỗi nút cha là Keccak-256 của hai hash con ghép theo thứ tự tăng dần. Proof gồm các hash anh em từ leaf lên root. Cây một leaf có path rỗng. Hàm tạo cây trả `Keccak256(UTF8("EMPTY_MERKLE_TREE"))` khi đầu vào rỗng.

## Gói và dữ liệu kiểm thử

[JSON Schema](credential-package.schema.json) mô tả `payload`, `anchor` và `proof`. Khi xác thực, yêu cầu `payload.issuerId` khớp `anchor.issuerId` và so root của proof với root tin cậy của batch.

[Fixture merkle-v1](fixtures/merkle-v1.json) chứa hai chứng chỉ mẫu cùng batch và các giá trị cố định cho digest, leaf, root, path. `equivalentPayload` lưu cùng chứng chỉ đầu ở dạng NFD cùng thứ tự thuộc tính đảo ngược. Kiểm tra proof sai bằng path của chứng chỉ thứ hai và kiểm tra khác batch bằng `otherBatchId`.

Chạy kiểm thử fixture và Merkle cho 1, 10, 100, 1.000 và 10.000 leaf từ `project/apps/api`.

```powershell
npm test -- --runTestsByPath src/modules/credential-core/credential-core.spec.ts
```
