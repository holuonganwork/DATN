# API contract ban đầu

API dùng JSON, version trong path `/v1`, lỗi có mã ổn định và `correlationId`. Các endpoint cần quyền đều kiểm tra role và organization scope.

## Quy ước phản hồi

```json
{
  "data": {},
  "meta": { "correlationId": "..." }
}
```

```json
{
  "error": {
    "code": "BATCH_NOT_MUTABLE",
    "message": "Batch đã đóng băng",
    "details": {}
  },
  "meta": { "correlationId": "..." }
}
```

Mã lỗi tối thiểu: `UNAUTHORIZED`, `FORBIDDEN`, `VALIDATION_ERROR`, `NOT_FOUND`, `CONFLICT`, `IDEMPOTENCY_CONFLICT`, `BATCH_NOT_MUTABLE`, `WALLET_NOT_AUTHORIZED`, `CHAIN_MISMATCH`, `RECEIPT_NOT_CONFIRMED`, `VERIFICATION_INDETERMINATE`.

## Endpoint MVP

| Method | Path | Mục đích | Quyền |
| --- | --- | --- | --- |
| POST | `/v1/issuers` | Tạo tổ chức chờ xác minh | SYSTEM_ADMIN |
| POST | `/v1/issuers/{id}/wallets` | Ủy quyền ví | SYSTEM_ADMIN |
| PATCH | `/v1/issuers/{id}/status` | Kích hoạt/khóa tổ chức | SYSTEM_ADMIN |
| POST | `/v1/courses` | Tạo khóa học | ISSUER_OPERATOR |
| POST | `/v1/learners/import` | Nhập học viên | ISSUER_OPERATOR |
| POST | `/v1/batches` | Tạo batch `DRAFT` | ISSUER_OPERATOR |
| POST | `/v1/batches/{id}/entries` | Thêm/sửa dòng khi chưa freeze | ISSUER_OPERATOR |
| POST | `/v1/batches/{id}/validate` | Chuẩn hóa và kiểm tra | ISSUER_OPERATOR |
| POST | `/v1/batches/{id}/approve` | Duyệt batch | ISSUER_APPROVER |
| POST | `/v1/batches/{id}/freeze` | Đóng băng root | ISSUER_APPROVER |
| POST | `/v1/batches/{id}/publish-intent` | Tạo calldata và context tin cậy | ISSUER_OPERATOR |
| POST | `/v1/chain-submissions` | Ghi nhận tx hash đã gửi | ISSUER_OPERATOR |
| GET | `/v1/batches/{id}` | Xem trạng thái và lỗi | issuer scope |
| GET | `/v1/credentials/{code}/package` | Lấy gói đã xác nhận | holder/share policy |
| POST | `/v1/verifications` | Xác minh qua API tùy chọn | public |
| POST | `/v1/credentials/{id}/revoke-intent` | Tạo lệnh thu hồi | ISSUER_OPERATOR |
| POST | `/v1/credentials/{id}/reissue` | Tạo credential mới | ISSUER_OPERATOR |
| GET | `/v1/audit` | Tra cứu lịch sử | AUDITOR/SYSTEM_ADMIN |

## Publish intent và submission

`POST /v1/batches/{id}/publish-intent` trả `202`:

```json
{
  "data": {
    "batchId": "batch_01...",
    "chainId": 31337,
    "registryAddress": "0x...",
    "issuerId": "issuer_01...",
    "merkleRoot": "0x...",
    "calldata": "0x...",
    "idempotencyKey": "...",
    "status": "AWAITING_SIGNATURE"
  }
}
```

Frontend hiển thị context, để ví issuer ký/gửi rồi gọi `POST /v1/chain-submissions`:

```json
{
  "batchId": "batch_01...",
  "txHash": "0x...",
  "chainId": 31337,
  "registryAddress": "0x..."
}
```

Backend chỉ ghi nhận submission và chuyển sang `SUBMITTED`; worker phải kiểm tra receipt/event trước khi `CONFIRMED`.

## Verification response

```json
{
  "data": {
    "result": "VALID",
    "checks": [
      { "name": "schema", "status": "PASS" },
      { "name": "trusted_chain", "status": "PASS" },
      { "name": "payload_digest", "status": "PASS" },
      { "name": "merkle_proof", "status": "PASS" },
      { "name": "on_chain_anchor", "status": "PASS" },
      { "name": "revocation", "status": "PASS" },
      { "name": "pdf_sha256", "status": "PASS" }
    ],
    "credentialId": "cred_01...",
    "issuerId": "issuer_01...",
    "batchId": "batch_01..."
  }
}
```

Nếu RPC timeout hoặc thiếu trạng thái bắt buộc, `result` là `INDETERMINATE` và check tương ứng là `UNAVAILABLE`; API không trả `VALID`.

## Phiên bản nghiệp vụ Off-Chain đã triển khai (`T-023`)

Trong pha off-chain trước khi tích hợp smart contract (`T-005`), API tại `project/apps/api` giữ nguyên response/error envelope (`{ data, meta: { correlationId } }` và `{ error: { code, message, details }, meta }`), đồng thời:

- Dùng JWT Bearer auth hoặc HttpOnly cookie (`certchain_access_token`) cho `POST /v1/auth/login`, `POST /v1/auth/logout`, `GET /v1/auth/me` cùng CRUD người dùng (`/v1/users`) cho `SYSTEM_ADMIN`.
- Triển khai CRUD `/v1/issuers`, `/v1/public/issuers`, `/v1/courses`, `/v1/learners` (nhập từng bản ghi JSON, chưa gồm CSV import và upload PDF).
- Chạy đầy đủ luồng Batch `DRAFT -> VALIDATED -> APPROVED -> FROZEN -> PENDING_CHAIN -> CONFIRMED / FAILED` thông qua cổng `IssuancePort` (`OffChainIssuanceAdapter`) tại `POST /v1/batches/{id}/publish` (yêu cầu header `Idempotency-Key`), khóa chỉnh sửa sau `FROZEN` với mã lỗi `BATCH_NOT_MUTABLE`.
- Triển khai `GET /v1/credentials`, `GET /v1/credentials/{id}`, `GET /v1/credentials/{id}/package`, `POST /v1/credentials/{id}/revoke` (`Idempotency-Key`), `POST /v1/credentials/{id}/reissue` (`Idempotency-Key`), `GET /v1/public/credentials/{code}`, `POST /v1/verifications` và `GET /v1/audit`.
- Ở `POST /v1/verifications` và `GET /v1/public/credentials/{code}`, hai check chưa kích hoạt ở chế độ off-chain (`on_chain_anchor` và `pdf_sha256`) trả về `status: "SKIPPED"` thay vì `PASS`/`FAIL`; các bước `schema`, `trusted_anchor`, `payload_digest`, `merkle_proof`, `issuer_record`, `revocation`, `expiry` được kiểm tra đầy đủ.

## Phiên bản On-Chain & Nhập hàng loạt (`T-005`)

- Bổ sung workspace `@certchain/blockchain` (`MockBlockchainGateway` và `EvmBlockchainGateway` dùng `viem`) gắn với `ISSUANCE_MODE=offchain | mock | evm`.
- Triển khai quản lý ví `GET /v1/issuers/{id}/wallets`, `POST /v1/issuers/{id}/wallets`, `POST /v1/issuers/{id}/wallets/{walletId}/revoke` (kèm `onChainIntents` calldata), tạo giao dịch chờ ký `POST /v1/batches/{id}/publish-intent` (`202`) và `POST /v1/credentials/{id}/revoke-intent` (`202`), ghi nhận & xác minh receipt/event tại `POST /v1/chain-submissions` và `GET /v1/chain-submissions/{id}`.
- Triển khai nhập hàng loạt CSV/JSON (tối đa 5 MB / 2.000 dòng, trả lỗi theo từng dòng) tại `POST /v1/learners/import` và `POST /v1/batches/{id}/entries/import`.
- `VerificationService` đọc trạng thái batch và thu hồi trực tiếp qua EVM RPC khi `ISSUANCE_MODE=mock|evm`, trả `INDETERMINATE` (`on_chain_anchor: UNAVAILABLE`) nếu RPC lỗi hoặc timeout.

## Phiên bản Hoàn thiện (`T-008` – `T-010`)

- **Worker/Indexer & Queue (`T-008`):** `POST /v1/chain-submissions` đẩy job `tx_<id>` sang hàng đợi BullMQ/Redis (`certchain-publish-tx`, `certchain-revoke-tx`) khi RPC chậm/chờ xác nhận (`HTTP 202`). Worker độc lập (`workers/chain-worker`) cung cấp `GET /health` và `GET /metrics` (`:3001`).
- **PDF, Storage, Holder Portal & Xác thực PDF (`T-009`):**
  - `POST /v1/batches/{id}/entries/{entryId}/pdf`: Tải lên bản PDF tùy chỉnh trước khi đóng băng (tối đa `5 MB`, kiểm tra header `%PDF-`; sau `FROZEN` trả `409 BATCH_NOT_MUTABLE`). Mặc định `POST /v1/batches/{id}/validate` tự sinh PDF tiếng Việt A4 gắn QR công khai (`/verify/{code}`) qua `@certchain/pdf`, lưu tại Private Object Storage và nhúng `pdfSha256` vào `payload` trước khi tính Merkle root.
  - `GET /v1/holder/credentials` (`Role.HOLDER`): Chỉ trả các chứng chỉ đã `CONFIRMED` của `learnerId` gắn với tài khoản đăng nhập.
  - `GET /v1/credentials/{id}/pdf` (`SYSTEM_ADMIN | ISSUER_* | AUDITOR | HOLDER` — holder chỉ tải bản của chính mình, khác learner trả `403 FORBIDDEN`): Trả tệp `application/pdf` kèm header `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff` và `X-CertChain-Pdf-Sha256`.
  - `POST /v1/verifications`: Hỗ trợ tham số tùy chọn `pdfSha256` (`^0x[a-fA-F0-9]{64}$`); khi truyền, bước `pdf_sha256` đối chiếu thực tế (`PASS` hoặc `FAIL` → `INVALID`); khi không truyền giữ nguyên `SKIPPED`.
- **Observability (`T-010`):** `GET /v1/metrics` (`@Public()`) xuất metric Prometheus `0.0.4` (`certchain_api_http_requests_total`, `certchain_api_http_request_duration_ms`, `certchain_verifications_total`, `certchain_batches_published_total`).

## API không được làm

- Không nhận hoặc lưu private key issuer.
- Không nhận PDF/PII trong calldata publish/revoke.
- Không chuyển `SUBMITTED` thành `CONFIRMED` dựa trên txHash.
- Không cho sửa batch sau `FROZEN`.
- Không cho verifier public đọc learner record ngoài payload đã phát hành.
