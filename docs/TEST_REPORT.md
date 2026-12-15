# Báo cáo Kiểm thử Toàn hệ thống (Test Report)

Báo cáo này tổng hợp kết quả kiểm thử tự động trên toàn bộ các lớp của hệ thống **CertChain** (Smart Contract, Core Crypto, PDF Renderer, Independent Verifier SDK/CLI, Worker/Indexer, Backend API và Web Frontend) cùng **Ma trận Kiểm thử 17 Kịch bản Đúng/Sai** trích xuất từ [`test-matrix-results.json`](../benchmarks/results/test-matrix-results.json).

---

## 1. Tổng quan Các Tầng Kiểm thử

| Tầng / Workspace | Công cụ | Số Suite / Test | Kết quả quan sát | Phạm vi kiểm chứng chính |
|---|---|---:|---|---|
| **Smart Contract** (`project/contracts`) | Foundry (`forge test`) | `4` suites / `16` tests (`0` fail) | **PASS** (`2.33s`) | Access control `Ownable2Step`, wallet rotation bijection, `publishBatch` immutability, `MerkleParityTest` (khớp `merkle-v1.json`), fuzz `256` runs & stateful invariant `64` runs × `32` calls (`2,048` calls/invariant) |
| **Core Crypto & Canonicalization** (`packages/credential-core`) | Node Test Runner / Jest | Kiểm thử trực tiếp + API `credential-core.spec.ts` | **PASS** | Unicode NFC, JCS RFC 8785, `keccak256`, `StandardMerkleTree` (`1` → `10,000` leaves), SHA-256 PDF |
| **PDF & QR Renderer** (`packages/pdf`) | `node --test` | `1` suite / `2` tests (`0` fail) | **PASS** (`4.85s`) | Render PDF 1.4 Type0/CIDFont tiếng Việt UTF-8 tất định, QR URL không chứa PII/txHash, phát hiện sửa 1 byte, benchmark `1,000` PDF `< 5s` (`4.03s`) |
| **Independent Verifier SDK** (`packages/verifier-sdk`) | `node --test` | `14` tests (`0` fail) | **PASS** (`1.29s`) | 11 bước xác minh, chuẩn JCS+NFC, `INCOMPLETE` khi RPC lỗi/timeout, `CHAIN_MISMATCH` (`INVALID`), giới hạn `64 KB`, ISP `BlockchainStateReader` |
| **Independent Verifier CLI** (`apps/verifier-cli`) | `node --test` | `4` tests (`0` fail) | **PASS** (`1.33s`) | Exit codes `0` (`VALID`), `1` (`INVALID`/`REVOKED`/`EXPIRED`), `2` (`INCOMPLETE`), `3` (CLI/file error), flags `--rpc` & `--pdf` |
| **Chain Worker / Indexer** (`workers/chain-worker`) | `node --test` + Live E2E | `3` unit + `1` live E2E (`0` fail) | **PASS** | RPC outage giữ trạng thái retry (không đánh nhầm `CONFIRMED`), tx revert → `FAILED`, checkpoint backfill Anvil+Postgres+Redis với `5` unique events & `0` trùng |
| **Backend API Unit Tests** (`apps/api`) | Jest | `10` suites / `47` tests (`0` fail) | **PASS** (`50.31s`) | Env guard, auth cookie, RBAC, batch state policy, idempotency, tabular CSV parser, `BlockchainGateway`, `pdf_sha256` verification, `ObservabilityModule` Prometheus metrics |
| **Backend API Integration & Hardening E2E** (`apps/api`) | Jest + Supertest + PostgreSQL | `4` suites / `23` tests (`0` fail) | **PASS** (`64.45s`) | `app.e2e-spec.ts` (off-chain), `hardening.e2e-spec.ts` (`1,000`-entry batch, snapshot immutability, concurrency, RBAC), `onchain-issuance.e2e-spec.ts` (live Anvil), `pdf-holder.e2e-spec.ts` (PDF lock `409`, `HOLDER` isolation `403`, real/tampered PDF) |
| **Web Frontend E2E** (`apps/web`) | Playwright + Chromium + Live Anvil & API | `2` E2E specs (`0` fail) | **PASS** (`18.5s`) | Ủy quyền ví on-chain, CSV error table, reject/retry ký lô, Public Verifier (`#2`/`#3`/`#4`), Holder Portal `/console/my-credentials`, QR, tải PDF, phát hiện PDF sửa 1 byte, revoke & reissue |
| **Ma trận Xác thực 17 Kịch bản** (`tests/verification-matrix.mjs`) | SDK + CLI + Live Anvil (API tắt) | `17` scenarios (`0` false accept) | **PASS (`17/17`)** | Chạy trực tiếp trên `CertChainRegistry` + PDF thật khi không chạy API server |

---

## 2. Kết quả Ma trận Kiểm thử 17 Kịch bản Đúng / Sai

- **Contract kiểm thử trên Anvil (`31337`):** `0x5fbdb2315678afecb367f032d93f642f64180aa3`
- **Tổng số ca đạt:** `17 / 17` (`falseAccepts = 0`, `falsePassOnUnavailable = 0`)
- **Lệnh tái lập:** `node tests/verification-matrix.mjs`

| Mã ca | Mô tả kịch bản | Kỳ vọng | Thực tế | Điểm chặn / CLI Exit | Thời gian (ms) | Trạng thái |
|---|---|---|---|---|---:|---|
| `CASE-01` | Chứng chỉ hợp lệ kèm tệp PDF gốc (không API server) | `VALID` | `VALID` | `pdf_sha256: PASS` | `21.16` | PASS |
| `CASE-02` | Xác thực độc lập qua `verifier-cli --rpc` (tắt API server) | `VALID` | `VALID` | `exit=0` | `1,755.67` | PASS |
| `CASE-03` | Sửa tên `holder` trong JSON payload | `INVALID` | `INVALID` | `leaf_recomputation` | `16.34` | PASS |
| `CASE-04` | Sửa kết quả (`result`) trong JSON payload | `INVALID` | `INVALID` | `leaf_recomputation` | `12.70` | PASS |
| `CASE-05` | Sửa thời điểm `issuedAt` trong JSON payload | `INVALID` | `INVALID` | `leaf_recomputation` | `11.32` | PASS |
| `CASE-06` | Sửa trường `pdfSha256` trong JSON payload | `INVALID` | `INVALID` | `leaf_recomputation` | `9.77` | PASS |
| `CASE-07` | Sửa **1 byte** của tệp PDF gốc khi kiểm tra kèm gói JSON thật | `INVALID` | `INVALID` | `pdf_sha256` (`exit=1`) | `1,782.11` | PASS |
| `CASE-08` | Gửi tệp PDF của chứng chỉ khác | `INVALID` | `INVALID` | `pdf_sha256` | `17.54` | PASS |
| `CASE-09` | Sai `proof.leaf` hoặc `proof.path` | `INVALID` | `INVALID` | `leaf_recomputation` | `13.09` | PASS |
| `CASE-10` | Sai `anchor.batchId` không tồn tại trên Smart Contract | `INVALID` | `INVALID` | `leaf_recomputation` | `15.52` | PASS |
| `CASE-11` | Sai `anchor.registryAddress` không thuộc Trust Config | `INVALID` | `INVALID` | `trusted_config` | `2.27` | PASS |
| `CASE-12` | Sai `anchor.chainId` (`999999`) | `INVALID` | `INVALID` | `trusted_config` | `2.08` | PASS |
| `CASE-13` | Không khớp `payload.issuerId` và `anchor.issuerId` | `INVALID` | `INVALID` | `schema_limits` | `0.28` | PASS |
| `CASE-14` | Gói JSON thiếu trường bắt buộc / sai schema | `INVALID` | `INVALID` | `json_structure` | `0.17` | PASS |
| `CASE-15` | Chứng chỉ đã quá hạn hiệu lực (`expiresAt < now`) | `EXPIRED` | `EXPIRED` | `expiry` | `11.65` | PASS |
| `CASE-16` | Chứng chỉ đã thu hồi on-chain (`revokeCredential`) | `REVOKED` | `REVOKED` | `revocation` (`exit=1`) | `1,423.75` | PASS |
| `CASE-17` | RPC không khả dụng / timeout (tuyệt đối không trả `VALID`) | `INCOMPLETE` | `INCOMPLETE` | `on_chain_root` (`exit=2`) | `1,666.66` | PASS |

---

## 3. Quan sát & Khả năng Quan sát (Observability)

- **Backend API (`/v1/metrics`):** Xuất metric Prometheus `0.0.4` (`certchain_api_http_requests_total`, histogram `certchain_api_http_request_duration_ms`, `certchain_verifications_total`, `certchain_batches_published_total`, process RSS & uptime) kèm interceptor log JSON có `correlationId` (ẩn hoàn toàn dữ liệu nhạy cảm/PII).
- **Chain Worker (`/health`, `/metrics`):** Xuất trạng thái PostgreSQL/Redis, checkpoint block và đếm retry/event backfill.
- **Cấu hình Prometheus mẫu:** Lưu tại [`project/infra/prometheus.yml`](../infra/prometheus.yml).

---

## 4. Danh sách Lỗi còn tồn tại & Giới hạn MVP

1. **Ngoài phạm vi MVP theo `T-001`:** Chia sẻ link có thời hạn (`UC-11`), ví đa chữ ký (multi-sig), OCR/AI, W3C Verifiable Credentials JWT/LD-Proof đầy đủ chưa triển khai trong phạm vi đồ án.
2. **Testnet `Base Sepolia (84532)`:** Smart contract ABI và manifest đã cấu hình (`project/contracts/deployments/networks.json`), tuy nhiên chưa broadcast giao dịch trực tiếp lên mạng Base Sepolia công cộng trong môi trường tự động vì không đưa private key thật vào workspace.
3. **S3 Storage Driver:** `S3ObjectStore` hỗ trợ ký SigV4 bằng Node crypto chuẩn, trong kiểm thử tự động hiện tại sử dụng `LocalPrivateObjectStore` làm driver mặc định.
4. **Giới hạn ngữ nghĩa xác thực:** Hệ thống chứng minh toàn vẹn dữ liệu do tổ chức phát hành ký/neo, không chứng minh danh tính sinh trắc học của người cầm tệp PDF hay chất lượng giảng dạy thực tế của cơ sở đào tạo.
