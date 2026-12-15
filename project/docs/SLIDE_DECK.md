# Đề cương Slide Bảo vệ Đồ án Tốt nghiệp — CertChain

> Bộ slide gồm **15 slide** cô đọng, bám sát kiến trúc mã nguồn, chứng minh mật mã và số đo thực nghiệm trong `project/docs/`.

---

## Slide 1 — Trang bìa
- **Tên đề tài:** Hệ thống Phát hành và Xác thực Chứng chỉ Đào tạo Tích hợp Blockchain (`CertChain`).
- **Mục tiêu lõi:** Chống giả mạo & sửa đổi chứng chỉ, xác thực độc lập không phụ thuộc máy chủ đơn lẻ, bảo toàn quyền riêng tư (Zero PII on-chain) và tối ưu chi phí gas.

## Slide 2 — Bài toán & Khoảng trống Giải pháp Hiện tại
- **PDF truyền thống:** Dễ chỉnh sửa nội dung, không phát hiện sửa 1 byte, kiểm tra thủ công chậm.
- **CSDL tập trung (Off-chain HMAC):** Rủi ro mất tín nhiệm / dừng máy chủ (không xác thực được khi API tắt).
- **Lưu từng bằng lên chuỗi (1 tx/chứng chỉ):** Tốn gas $O(N)$, dễ lộ PII trên blockchain công khai.
- **Câu hỏi thiết kế:** Làm sao đạt **tính bất biến + xác thực độc lập** của blockchain mà chi phí tiệm cận $O(1)$ và không lộ PII?

## Slide 3 — Mục tiêu & Giới hạn Hệ thống (MVP Boundaries)
- **Trong phạm vi MVP:** Tổ chức & ví `AUTHORIZED` (`Ownable2Step`), nhập CSV tới 2.000 dòng, sinh PDF+QR tất định, neo lô Merkle, thu hồi riêng lẻ, cấp lại, Cổng Học viên `HOLDER`, Verifier độc lập (SDK/CLI/Static Web), Worker/Indexer phục hồi checkpoint.
- **Giới hạn rõ ràng:**
  - Chứng minh **tính toàn vẹn & nguồn gốc chữ ký tổ chức**, *không* chứng minh danh tính sinh trắc học người cầm PDF hay chất lượng giảng dạy.
  - Ngoài MVP: Chia sẻ link có thời hạn (`UC-11`), multi-sig, ví di động / W3C VC đầy đủ.

## Slide 4 — Kiến trúc Tổng thể (On-chain vs Off-chain)
- **Tách ranh giới dữ liệu nghiêm ngặt:**
  - *PostgreSQL 16 + Private Object Storage:* Hồ sơ học viên, khóa học, PDF/JSON, `audit_logs`, `indexer_checkpoints`.
  - *Smart Contract `CertChainRegistry.sol` (EVM):* Ví `AUTHORIZED`, `merkleRoot` theo `batchId`, trạng thái thu hồi `revokedAt` theo `leaf`.
- **Non-custodial Signing:** Admin & Issuer tự ký bằng ví EIP-1193 (`window.ethereum`); Backend không bao giờ giữ private key.

## Slide 5 — Quy trình Mật mã & Tính toàn vẹn Dữ liệu
- **PDF SHA-256 trước khi đóng băng:** $d_{\text{pdf}} = \operatorname{SHA256}(\text{pdfBytes})$ gắn vào payload.
- **Chuẩn hóa JCS (RFC 8785) + Unicode NFC:** $d_{\text{payload}} = \operatorname{Keccak256}(\operatorname{JCS}(\operatorname{NFC}(P)))$.
- **Double-hash Leaf (TypeScript ↔ Solidity 100%):**
  $$\text{leaf} = \operatorname{Keccak256}(\operatorname{Keccak256}(\operatorname{abi.encode}(\text{chainId}, \text{registry}, \text{issuerId}, \text{batchId}, d_{\text{payload}})))$$
- **StandardMerkleTree:** Mỗi chứng chỉ giữ mảng nhánh `proof.path` kích thước $O(\log_2 N)$.

## Slide 6 — Thiết kế Smart Contract `CertChainRegistry.sol`
- `Ownable2Step`: Chuyển quyền quản trị an toàn 2 bước.
- **Bijection 1 ví / 1 tổ chức `ACTIVE`:** Không thể gán trùng một ví cho hai đơn vị; thu hồi quyền ngay khi `SUSPENDED` hoặc `REVOKED`.
- `publishBatch`: Ghi **1 lần bất biến** theo `batchKey`.
- `revokeCredential`: Yêu cầu `MerkleProof.verifyCalldata`, cập nhật `revokedAt` đơn điệu theo `(batchKey, leaf)`.

## Slide 7 — Quy trình Phát hành & Vòng đời Trạng thái
- Pipeline chặt chẽ: `DRAFT → VALIDATED → APPROVED → FROZEN → PENDING_CHAIN → CONFIRMED / FAILED`.
- Chống race condition bằng `updateMany` điều kiện + `FOR UPDATE` + `pg_advisory_xact_lock` idempotency.
- **Never trust raw `txHash`:** Chỉ chuyển `CONFIRMED` sau khi đối chiếu receipt thành công (`status=1`), đúng contract/chain và event giải mã hợp lệ.

## Slide 8 — Sinh PDF Tất định, Private Storage & Cổng Học viên
- `@certchain/pdf` (`fontkit` CIDFont Type0/ToUnicode + vector QR): dựng **`1,000` PDF tiếng Việt trong ~4s**, không chứa `txHash`.
- QR trỏ URL công khai `/verify/CERT-XXXX-XXXX` (Zero PII).
- `Role.HOLDER` gắn `learnerId`: tải bản PDF (`private, no-store`, `nosniff`) và JSON của riêng mình; truy cập chéo bị chặn `403 FORBIDDEN`.

## Slide 9 — Verifier Độc lập & Nguyên tắc Fail-closed (`INCOMPLETE`)
- 3 kênh không dùng Backend API: `@certchain/verifier-sdk` (11 bước), `certchain-verify` CLI (`0/1/2/3`), và `apps/verifier-web` (Static Web + Web Crypto SHA-256).
- **Fail-closed:** Mất kết nối hoặc timeout EVM RPC → CLI thoát mã **`2` (`INCOMPLETE`)**, API trả **`INDETERMINATE`** — **0%** chấp nhận nhầm (`VALID`).

## Slide 10 — Worker / Indexer Độc lập & Khả năng Phục hồi
- `@certchain/chain-worker` dùng Redis + BullMQ xử lý `certchain-publish-tx` và `certchain-revoke-tx`.
- Lỗi RPC giữ trạng thái retry có exponential backoff (không đánh dấu nhầm `CONFIRMED`).
- Bảng `indexer_checkpoints` lưu `(blockNumber, logIndex)` kết hợp `UNIQUE(chainId, contractAddress, txHash, logIndex)` đảm bảo backfill sau restart với **`0` sự kiện trùng**.

## Slide 11 — Tổng hợp Kiểm thử Tự động & Ma trận 17 Kịch bản
- **Smart Contract:** `4` suites / `16` tests (`256`-run fuzz, `2,048`-call invariant/rule, `MerkleParityTest`).
- **API, Worker, PDF, Verifier, Web E2E:** API `10` unit (`47`) + `4` E2E (`23`); SDK `14/14`; CLI `4/4`; PDF `2/2`; Worker `3/3` + live E2E; Web Playwright `2/2`.
- **Ma trận 17 ca âm/dương (`tests/verification-matrix.mjs`):** Đạt **`17/17` (`falseAccepts = 0`)** bao gồm sửa từng trường JSON, sửa 1 byte PDF, sai proof/batch/registry/chain, quá hạn, thu hồi và ngắt RPC.

## Slide 12 — Benchmark Ba Phương án (A / B / C): Chi phí Gas
- Cùng phần cứng & môi trường Anvil (`31337`, `Solc 0.8.28`), $N \in \{1, 10, 100, 1.000, 10.000\}$:
  - $N=1{,}000$: Option B = `114,392,000` gas vs Option C = **`146,285` gas** (`146.29`/cert — **giảm `781.98×`**).
  - $N=10{,}000$: Option B = `1,143,920,000` gas *(ngoại suy từ $N=1{,}000$)* vs Option C = **`146,297` gas** (**`14.63`/cert — giảm `7,819.16×`**).
  - *(Chèn biểu đồ `benchmarks/results/charts/gas-total-comparison.svg` & `gas-per-credential.svg`)*

## Slide 13 — Benchmark: Độ trễ, Kích thước Proof & Giới hạn Thử nghiệm
- Kích thước `CredentialPackage` của Option C tăng logarit: `685 B` ($N=1$) → **`1,593 B`** ($N=10{,}000$, `proof.path = 13` phần tử).
- Độ trễ xác minh SDK + RPC Anvil ổn định: **`p50 = 7.35 ms`**, **`p95 = 9.78 ms`** tại $N=10{,}000$.
- Thu hồi 1 chứng chỉ ở $N=1{,}000$: `71,750` gas (Option C) vs `31,192` gas (Option B).
- *(Chèn biểu đồ `benchmarks/results/charts/verify-latency-p95.svg` & `proof-and-package-size.svg`)*

## Slide 14 — Demo Thực tế 13 Bước Liên hoàn
- Trình diễn trực tiếp kịch bản [`scripts/run-demo-13-steps.mjs`](../scripts/run-demo-13-steps.mjs):
  1. Cấp phép đơn vị & ví → Tạo khóa → Nhập **1.000 CSV** → Validate/PDF/Freeze (`10.5s`) → Publish EVM → Xác nhận.
  2. Học viên nhận PDF/JSON → Xác minh `VALID` → Sửa tên / sửa 1 byte PDF đều bắt `INVALID`.
  3. Thu hồi on-chain (`REVOKED`, bằng anh em vẫn `VALID`) → **Tắt API, chạy CLI qua RPC** → Restart Worker backfill (`0` trùng lặp).

## Slide 15 — Đóng gói Docker Compose & Hướng phát triển
- Toàn bộ 8 thành phần (`postgres`, `redis`, `api`, `worker`, `web`, `verifier-web`, `anvil`, `contract-deployer`) sẵn sàng chạy qua `docker-compose.prod.yml` kèm `/v1/metrics` & `/metrics` cho Prometheus.
- **Hướng phát triển:** `UC-11` share link có thời hạn, Multi-sig cho `ISSUER_APPROVER`, triển khai mainnet/L2 (`Base` / `Arbitrum`), chuẩn hóa W3C Verifiable Credentials.
- **Cảm ơn Hội đồng & Phần Hỏi–Đáp (Q&A).**
