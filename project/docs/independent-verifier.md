# Independent Verifier (`T-007`): SDK, CLI & Standalone Web

## 1. Mục tiêu
Cho phép nhà tuyển dụng, kiểm toán viên hoặc bất kỳ bên thứ ba nào tự xác minh chứng chỉ số hoàn toàn **độc lập với Backend API và PostgreSQL**, chỉ sử dụng:
- Gói chứng chỉ JSON (`payload + anchor + proof`),
- File PDF chứng chỉ (tùy chọn),
- Cấu hình mạng tin cậy (`chainId`, `registryAddress`, `rpcUrl`).

Khi không đọc được trạng thái bắt buộc từ EVM RPC (timeout, mất mạng), Verifier trả **`INCOMPLETE`** và tuyệt đối không suy diễn thành `VALID`.

## 2. Thành phần đã triển khai
1. **`@certchain/verifier-sdk`** (`project/packages/verifier-sdk/`):
   - Thực thi đủ 11 bước kiểm định: `json_structure` → `schema_limits` (<= 64 KB) → `trusted_config` → `canonical_digest` (JCS RFC 8785 + NFC) → `leaf_recomputation` → `merkle_proof` → `on_chain_root` → `issuer_batch_match` → `expiry` → `revocation` → `pdf_sha256`.
   - Chuẩn hóa kết quả theo schema [`verification-result.schema.json`](../packages/verifier-sdk/verification-result.schema.json) với trạng thái `VALID | INVALID | REVOKED | EXPIRED | INCOMPLETE` và nhóm `verdictGroup` (`VALID | INVALID | INCOMPLETE`).
   - Bộ fixture chuẩn nằm tại `project/packages/verifier-sdk/fixtures/`.
2. **`@certchain/verifier-cli`** (`project/apps/verifier-cli/`):
   - Binary `certchain-verify` (`dist/cli.js`):
     ```bash
     node apps/verifier-cli/dist/cli.js \
       --package credential.json \
       --pdf certificate.pdf \
       --trust-config trust-config.json \
       --json
     ```
   - Exit codes: `0` (`VALID`), `1` (`INVALID` / `REVOKED` / `EXPIRED`), `2` (`INCOMPLETE`), `3` (lỗi tham số/đọc file).
3. **Standalone Verifier Web** (`project/apps/verifier-web/`):
   - Ứng dụng Vite + React tĩnh tách biệt hoàn toàn với `apps/web` và Backend API.
   - Đọc trực tiếp `CertChainRegistry` qua JSON-RPC và tính SHA-256 file PDF ngay trên trình duyệt bằng `@certchain/credential-core`.

## 3. Kiểm thử Live Anvil (Không chạy Backend API)
Chạy từ `project/apps/verifier-cli/`:
```bash
node scripts/verify-independent-anvil.mjs
```
Script khởi động Anvil `31337`, deploy `CertChainRegistry`, neo batch 2 chứng chỉ, thu hồi 1 chứng chỉ, rồi kiểm định cả `verifier-cli` và `verifier-web` (Playwright Chromium) trực tiếp qua RPC trong điều kiện **Backend API hoàn toàn tắt**.
