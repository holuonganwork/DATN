# T-045 — Tự vẽ bộ Draw.io XML hệ thống CertChain từ mã nguồn thực tế

## Mục tiêu
Tự thiết kế và xuất bộ 10 sơ đồ kiến trúc, dữ liệu, nghiệp vụ, mật mã và vận hành cho hệ thống **CertChain** dưới dạng 1 tệp Draw.io XML thuần đa trang (`project/docs/diagrams/certchain-system-diagrams.drawio`) dựa trực tiếp trên mã nguồn thực tế trong `project/` (không đọc hay sao chép từ các hình vẽ/tài liệu sơ đồ có sẵn trước đó).

## Phạm vi 10 tab trong `certchain-system-diagrams.drawio`
1. `01-System-Architecture`: Kiến trúc tổng thể & ranh giới tin cậy (Client, Non-custodial Wallet, Backend Modular Monolith, PostgreSQL/Object Storage/Redis/Prometheus, Chain Worker, EVM JSON-RPC & `CertChainRegistry.sol`, luồng Zero-API).
2. `02-Monorepo-Components`: Kiến trúc Monorepo, Ports & Adapters / SOLID (`apps/`, `workers/`, `packages/`, `contracts/`, SRP Facade `BatchesService`, ISP 4 interfaces `@certchain/blockchain`).
3. `03-Database-ERD`: Mô hình cơ sở dữ liệu quan hệ 13 bảng Prisma / PostgreSQL 16 với PK/FK/UQ và quan hệ đầy đủ.
4. `04-UseCase-RBAC`: Biểu đồ Use Case 6 tác nhân (`SYSTEM_ADMIN`, `ISSUER_OPERATOR`, `ISSUER_APPROVER`, `AUDITOR`, `HOLDER`, `PUBLIC_VERIFIER`) & ma trận Console RBAC.
5. `05-Seq-Batch-Issuance`: Biểu đồ tuần tự phát hành chứng chỉ theo lô E2E (`validate` → `approve` → `freeze` → `publish-intent` → EIP-1193 sign → `chain-submissions` → `CONFIRMED` / BullMQ retry & indexer).
6. `06-Seq-Revoke-Reissue`: Biểu đồ tuần tự thu hồi 1 chiều on-chain & cấp lại chứng chỉ có truy vết (`reissuedFromId`, `SUPERSEDED`).
7. `07-Crypto-Merkle-Pipeline`: Pipeline chuẩn hóa mật mã (`@certchain/pdf` SHA-256, NFC + RFC 8785 JCS + Keccak-256 `payloadDigest`, double-hash domain-separated leaf 100% parity TS ↔ Solidity, Sorted-pair `StandardMerkleTree`).
8. `08-Verification-11-Steps`: Quy trình xác minh độc lập 11 bước & cây quyết định Fail-Closed (`INVALID`, `INCOMPLETE`, `REVOKED`, `EXPIRED`, `VALID`).
9. `09-State-Machines`: 4 máy trạng thái (`BatchStatus`, `CredentialStatus`, `OrganizationStatus`, `BlockchainTxStatus`).
10. `10-Deployment-Worker-Recovery`: Triển khai Docker Compose (`infra/docker-compose.prod.yml`), Prometheus observability & cơ chế phục hồi Worker/Indexer chống trùng lặp.

## Tiêu chí chấp nhận
- XML Draw.io thuần không nén hợp lệ, mở được trên diagrams.net và VS Code Draw.io Extension.
- Đủ 10 tab, 0 lỗi tham chiếu, 0 tràn container, 0 chồng lấn node.
- Liên kết được gắn vào `project/README.md` và ghi nhận vào `harness/context/current-state.md`.
- Vượt qua `validate-drawio.mjs`, `doctor`, `validate-secrets`, `git diff --check`, `quality_reviewed`, `validate` và `finalize --mark-done`.
- Giữ nguyên thay đổi ở local (không `git commit`, không `git push`).
