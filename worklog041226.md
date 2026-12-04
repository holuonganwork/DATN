# Nhật ký công việc — 04/12/2026 (`T-040` & `T-005`)

- **Ngày thực hiện:** 2026-12-04
- **Mục tiêu phiên `/goal`:** Hoàn thành lần lượt `T-040` (vá 5 lỗi Backend từ audit `T-038`) và `T-005` (hoàn thiện Backend on-chain EVM, quản lý ví issuer, `publish-intent` / `chain-submissions` / `revoke-intent`, nhập hàng loạt CSV/JSON, và xác thực qua EVM RPC) theo đúng quy trình `GRILL → PLAN → GOAL → EXECUTE → VALIDATE → FINALIZE`.
- **Nguyên tắc:** Giữ phạm vi đúng theo từng task, không tự ý commit/push Git, không lưu dữ liệu nhạy cảm hay secret thật trong mã nguồn và log.

---

## Phần 1 — Task `T-040`: Vá 5 lỗi Backend từ báo cáo audit `T-038`

### 1.1 Pha GRILL & PLAN (`T-040`)

Các câu hỏi tự đặt và quyết định đã chốt trong [T-040-backend-audit-fixes.md](harness/tasks/inbox/T-040-backend-audit-fixes.md):

1. **G1 — Lỗi #1 (Race condition hồi sinh tổ chức đã `REVOKED`):**
   - *Quyết định:* Đưa toàn bộ bước đọc, kiểm tra trạng thái hợp lệ và cập nhật vào chung `this.prisma.$transaction(...)` với khóa dòng `SELECT 1 FROM "organizations" WHERE "id" = $id FOR UPDATE`, sau đó thực hiện `updateMany` có điều kiện `status` và `updatedAt`, trả `409 INVALID_STATE_TRANSITION` nếu dòng đã bị giao dịch khác thay đổi.
2. **G2 — Lỗi #8 (Ngày lịch vô lý như `2026-02-31T00:00:00Z` tự cuộn thành `2026-03-03`):**
   - *Quyết định:* Tạo validator `@IsStrictIsoDateString()` + `parseStrictIsoDate()` tại `project/apps/api/src/common/validators/strict-iso-date.validator.ts` kiểm tra định dạng ISO-8601 có múi giờ và xác minh lịch UTC không cuộn ngày trước khi tạo `Date`; áp dụng cho `UpsertBatchEntryDto`, `UpdateBatchEntryDto`, `ReissueCredentialDto`.
3. **G3 — Lỗi #9 (Hai request đồng thời cùng `Idempotency-Key` trả `200` và `409` trái ngược):**
   - *Quyết định:* Tại `IdempotencyService.executeInTransaction`, lấy PostgreSQL transaction-scoped advisory lock `SELECT pg_advisory_xact_lock($lockKey)` (64-bit signed BigInt băm SHA-256 từ `${scopedScope}:${key}`) ngay đầu `$transaction` trước khi đọc `idempotencyRecord`, vẫn giữ fallback bắt lỗi `P2002`.
4. **G4 — Lỗi #10 (Truyền `null` vào field `@IsOptional()` không-nullable gây lỗi HTTP `500`):**
   - *Quyết định:* Tạo `@IsOptionalNonNull()` (`ValidateIf((_obj, value) => value !== undefined)`) tại `project/apps/api/src/common/validators/optional-non-null.validator.ts` và áp dụng cho mọi field tùy chọn không cho phép `null` trong `Update*Dto`, `Create*Dto` và `ReissueCredentialDto`, giữ `@IsOptional()` cho các field cho phép xóa về `null` (`description`, `cohort`, `contactRef`, `expiresAt`, `verificationRef`, `UpdateUserDto.organizationId`).
5. **G5 — Lỗi #11 (`JWT_EXPIRES_IN` dạng số thuần bị lệch giây/mili-giây giữa cookie và JWT):**
   - *Quyết định:* Bắt buộc `JWT_EXPIRES_IN` có đơn vị `[smhd]` tường minh (`/^[1-9]\d*[smhd]$/i`) trong `env.schema.ts` và `parseExpiresInMs()` (`auth-cookie.ts`), bổ sung unit test kiểm tra khớp thực tế với `JwtService.signAsync()`.

*Trạng thái:* Đang khởi tạo harness run `T-040` và triển khai mã nguồn.

### 1.2 Kết quả triển khai & kiểm tra (`T-040`)

- **Run ID:** `20261204135841-e3e7e143`
- **Các thay đổi chính:**
  - [organizations.service.ts](project/apps/api/src/modules/organizations/organizations.service.ts): khóa dòng `FOR UPDATE` + `updateMany` có điều kiện `status`/`updatedAt` trong `$transaction`.
  - [strict-iso-date.validator.ts](project/apps/api/src/common/validators/strict-iso-date.validator.ts): kiểm tra định dạng ISO-8601 và lịch UTC không cuộn ngày; áp dụng cho `UpsertBatchEntryDto`, `UpdateBatchEntryDto`, `ReissueCredentialDto`, `BatchesService`, `CredentialsService`.
  - [idempotency.service.ts](project/apps/api/src/common/idempotency/idempotency.service.ts): tuần tự hóa request đồng thời bằng `pg_advisory_xact_lock` trong `$transaction`.
  - [optional-non-null.validator.ts](project/apps/api/src/common/validators/optional-non-null.validator.ts): chặn `null` trên các field tùy chọn không-nullable của các DTO cập nhật/tạo/cấp lại.
  - [env.schema.ts](project/apps/api/src/config/env.schema.ts) & [auth-cookie.ts](project/apps/api/src/modules/auth/auth-cookie.ts): bắt buộc đơn vị `[smhd]` cho `JWT_EXPIRES_IN`.
  - Bổ sung unit tests (`validators.spec.ts`, `idempotency.service.spec.ts`, `auth-cookie.spec.ts`, `env.schema.spec.ts`) và E2E tests trong [hardening.e2e-spec.ts](project/apps/api/test/hardening.e2e-spec.ts).
- **Cổng chất lượng `execute`:** `format:check`, `lint`, `typecheck`, `npm.cmd test` (7 suites, 38 tests), `npm.cmd run build` đều PASS. Đang chạy `validate` (bao gồm `test:e2e`) và `finalize --mark-done`.
- **Cổng `validate` & `finalize` (`T-040`):**
  - `npm.cmd test` (`project/apps/api`): PASS (7 suites, 38 tests).
  - `npm.cmd run test:e2e` (`certchain_test`): PASS (2 suites, 17 tests, gồm 4 regression tests T-040 mới).
  - `git diff --check`: PASS.
  - Harness `task_schema`, `scope`, `secrets`, `quality`, `commands`, `event_log`: tất cả PASS (`ok: true`).
  - Đã `finalize --mark-done` chuyển `T-040` sang [T-040-backend-audit-fixes.json](harness/tasks/done/T-040-backend-audit-fixes.json).

---

## Phần 2 — Task `T-005`: Backend và quy trình phát hành (EVM BlockchainGateway, Wallets, Intents/Submissions, CSV/JSON Import, RPC Verification)

### 2.1 Pha GRILL & PLAN (`T-005`)

Các quyết định đã chốt (kết hợp Q2–Q4 từ [Phase2.md](project/docs/Phase2.md) và các quyết định thiết kế cho `T-005`):

1. **Q2 (`ISSUANCE_MODE=offchain | mock | evm` & receipt verification):** Hỗ trợ đồng thời 3 chế độ qua `@certchain/blockchain` (`BlockchainGateway`); `offchain` giữ nguyên hành vi cũ để tương thích Web trước `T-006`; `mock` dùng `MockBlockchainGateway` kiểm thử kịch bản `success | revert | timeout | wrong-root | duplicate-event | unauthorized-wallet | rpc-unavailable`; `evm` dùng `EvmBlockchainGateway` (`viem`) kiểm tra đủ `chainId`, `registryAddress`, `receipt.status`, event `BatchPublished`/`CredentialRevoked`, `issuerId`, `batchId`, `merkleRoot`/`leaf`.
2. **Q3 (Đồng bộ ví Issuer — Phương án A):** `POST /v1/issuers/:id/wallets` lưu ví vào `issuer_wallets` (1 ví `AUTHORIZED` mỗi `(organization_id, chain_id)`, unique `(chain_id, address)` toàn hệ thống) và trả kèm `onChainIntents` (`registerIssuerCalldata`, `authorizeWalletCalldata`) để Admin ký ở `T-006`; `publish-intent` / `revoke-intent` kiểm tra chéo `isAuthorizedWallet` trên contract trong chế độ `mock`/`evm`.
3. **Q4 (Nhập hàng loạt CSV/JSON):** Hỗ trợ cả `POST /v1/learners/import` và `POST /v1/batches/:id/entries/import` với JSON và `text/csv`, giới hạn 5 MB / 2.000 dòng, trả lỗi chi tiết theo từng dòng và chặn trùng lặp.
4. **G5.1–G5.4 (Chi tiết kỹ thuật `T-005`):**
   - `project/packages/blockchain` biên dịch CommonJS (`Node16`) để NestJS & Jest `ts-jest` nạp trực tiếp không lỗi ESM.
   - `POST /v1/chain-submissions` luôn lưu `SUBMITTED` trước khi đối chiếu receipt; nếu `CONFIRMED` mới upsert `ChainEvent` và chuyển Batch `CONFIRMED` + Credential `ISSUED` (hoặc `REVOKED`); nếu revert/mismatch thì lưu `FAILED` (không phát hành chứng chỉ) rồi trả `409 RECEIPT_NOT_CONFIRMED`; nếu `rejected: true` lưu `FAILED` (`USER_REJECTED_SIGNATURE`) và giữ batch có thể retry; nếu `PENDING`/`UNAVAILABLE` trả `202`.
   - `VerificationService` giữ `on_chain_anchor: SKIPPED` ở `offchain`; ở `mock`/`evm` truy vấn `getOnChainBatch` & `isLeafRevoked`, trả `INDETERMINATE` (`UNAVAILABLE`) khi RPC lỗi/timeout, `INVALID` khi lệch root/issuer, và `REVOKED` khi leaf đã thu hồi trên chain.

*Trạng thái:* Đang cập nhật task `T-005`, khởi tạo harness run và triển khai `@certchain/blockchain` + schema PostgreSQL + các module Backend.

### 2.2 Kết quả triển khai `T-005`

- **Run ID:** `20261204140524-b7f7a5d0`
- **Các hạng mục đã xây dựng:**
  - Package `@certchain/blockchain` ([project/packages/blockchain](project/packages/blockchain/src/index.ts)): ABI `CertChainRegistry`, calldata encoders/decoders, `MockBlockchainGateway` (đủ kịch bản `success`, `revert`, `timeout`, `wrong-root`, `duplicate-event`, `unauthorized-wallet`, `rpc-unavailable`) và `EvmBlockchainGateway` (`viem`).
  - Schema & Migration [20261204140000_add_blockchain_tables](project/apps/api/prisma/migrations/20261204140000_add_blockchain_tables/migration.sql) cho `issuer_wallets`, `blockchain_transactions`, `chain_events` và seed ví demo trong [seed.ts](project/apps/api/prisma/seed.ts).
  - Quản lý ví EVM cho tổ chức tại [organizations.service.ts](project/apps/api/src/modules/organizations/organizations.service.ts) (`GET/POST /v1/issuers/:id/wallets`, `POST /v1/issuers/:id/wallets/:walletId/revoke`).
  - Luồng intent & xác nhận receipt: `POST /v1/batches/:id/publish-intent` ([batches.service.ts](project/apps/api/src/modules/batches/batches.service.ts)), `POST /v1/credentials/:id/revoke-intent` ([credentials.service.ts](project/apps/api/src/modules/credentials/credentials.service.ts)), `POST/GET /v1/chain-submissions` ([chain-submissions.service.ts](project/apps/api/src/modules/blockchain/chain-submissions.service.ts)).
  - Nhập hàng loạt CSV/JSON tối đa 5 MB / 2.000 dòng tại [tabular-import.parser.ts](project/apps/api/src/common/import/tabular-import.parser.ts), `POST /v1/learners/import` và `POST /v1/batches/:id/entries/import`.
  - Nâng cấp xác thực on-chain RPC trong [verification.service.ts](project/apps/api/src/modules/verification/verification.service.ts).
  - Bộ kiểm thử: `blockchain-gateway.spec.ts`, `tabular-import.parser.spec.ts`, `env.schema.spec.ts`, `verification.service.spec.ts`, [onchain-issuance.e2e-spec.ts](project/apps/api/test/onchain-issuance.e2e-spec.ts) và [verify-evm-anvil.mjs](project/apps/api/scripts/verify-evm-anvil.mjs).
- **Cổng chất lượng `execute`:** `@certchain/blockchain` build/prettier/eslint + `apps/api` format:check/lint/typecheck/unit (9 suites, 45 tests)/build đều PASS. Đang chạy `validate` (unit + E2E trên `certchain_test` + Anvil live E2E + `git diff --check`).
- **Cổng `validate` & `finalize` (`T-005`):**
  - `npm.cmd test` (`project/apps/api`): PASS (9 suites, 45 tests).
  - `npm.cmd run test:e2e` (`certchain_test`): PASS (3 suites, 20 tests: `app.e2e-spec.ts`, `hardening.e2e-spec.ts`, `onchain-issuance.e2e-spec.ts` gồm import 1.000 dòng CSV, `publish-intent`/`chain-submissions`/`revoke-intent`, revert/wrong-root/duplicate-event/rejected/retry và RPC `INDETERMINATE`).
  - `node scripts/verify-evm-anvil.mjs` (`ISSUANCE_MODE=evm` trên Anvil `31337`): PASS (`registry=0x5fbdb2315678afecb367f032d93f642f64180aa3`, `publishTx=0x8b06570de65263bbfab942b75c9ed4aabce48dad42b219ab1d87e2ce0c33f26c`, `revokeTx=0x22a4e95346a86c1e99247651adceb5ea9156c03f04f75864e3570da8ce71a1e5`).
  - `git diff --check`: PASS.
  - Harness `task_schema`, `scope`, `secrets`, `quality`, `commands`, `event_log`: tất cả PASS (`ok: true`).
  - Đã `finalize --mark-done` chuyển `T-005` sang [T-005-backend-va-quy-trinh-phat-hanh.json](harness/tasks/done/T-005-backend-va-quy-trinh-phat-hanh.json).

---

## Tổng kết phiên `/goal` (04/12/2026)

- **Đã hoàn thành trọn vẹn cả 2 task theo thứ tự:** `T-040` (Done) → `T-005` (Done).
- **Bước tiếp theo đề xuất:** Chuyển sang `T-006` (Frontend kết nối ví EVM + khắc phục 8 lỗi Web từ báo cáo audit `T-038` + Playwright E2E).
