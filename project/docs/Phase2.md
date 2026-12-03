# Giai đoạn 2 (Mốc 2) — Quyết định Kiến trúc & Lộ trình Triển khai

Tài liệu này tổng hợp các quyết định đã chốt trong pha **GRILL** cho Giai đoạn 2 (`T-037 → T-005 → T-006`) sau khi hoàn tất Mốc 1 (`T-004`, commit `f9d0fb6`).

## Bối cảnh & Mục tiêu Mốc 2

- **Mốc 1 đã đạt (`T-004`):** Hợp đồng `CertChainRegistry.sol` đã hoàn thiện, đối chiếu khớp 100% vector Merkle với `@certchain/credential-core` (`merkle-v1.json`) và chạy kiểm thử live trên Anvil (`31337`).
- **Mục tiêu Mốc 2:** Khép kín luồng End-to-End on-chain trên Web (cấp phát ví issuer, nhập 1.000 học viên, duyệt/đóng băng, ký giao dịch `publishBatch` / `revokeCredential` bằng ví trình duyệt, kiểm tra receipt/event và xác thực qua EVM RPC), đồng thời xử lý dứt điểm toàn bộ nợ kỹ thuật từ báo cáo rà soát [T-036](../../harness/evidence/task-reports/T-036-20261128074714-1722cfec.md).
- **Thứ tự thực hiện:** `T-037` (Vá 7 lỗi lõi Backend) → `T-005` (Backend On-chain & Import CSV/JSON) → `T-006` (Frontend kết nối ví & Vá lỗi Web).

---

## Các quyết định đã xác nhận (Q1–Q5)

### Q1 — Tách `T-037` vá 7 lỗi lõi Backend trước `T-005`

- **Câu hỏi:** Tách 1 task nhỏ `T-037` để xử lý dứt điểm 7 lỗi lõi Backend từ `T-036` trước khi triển khai `T-005`, hay gộp chung vào `T-005`?
- **Quyết định:** **Đồng ý tách riêng `T-037` làm ngay trước `T-005`.**
- **Lý do:** Đảm bảo luồng `validate → approve → freeze → publish` chạy mượt với lô **1.000 chứng chỉ**, khóa bất biến snapshot sau duyệt, chống race condition và siết chặt bảo mật/idempotency trên nền off-chain trước khi chồng thêm migration bảng blockchain và adapter `viem`.

### Q2 — Chế độ `ISSUANCE_MODE` và cơ chế xác nhận receipt trong `T-005`

- **Câu hỏi:** Hỗ trợ đồng thời 3 chế độ `ISSUANCE_MODE=offchain | mock | evm` qua `packages/blockchain` (`BlockchainGateway`) và kiểm tra trực tiếp receipt + event qua `POST /v1/chain-submissions` trước khi chuyển `CONFIRMED`?
- **Quyết định:** **Đồng ý.**
- **Chi tiết thiết kế:**
  - `offchain`: giữ tương thích ngược cho `apps/web` trước khi nâng cấp ví ở `T-006`.
  - `mock`: dùng `MockBlockchainGateway` phục vụ unit/E2E test nhanh (kịch bản `success`, `revert`, `timeout`, `wrong-root`, `duplicate-event`).
  - `evm`: dùng `EvmBlockchainGateway` (`viem` + `CertChainRegistry.abi.json`), đối chiếu đầy đủ `chainId`, `registryAddress`, `issuerId`, `batchId`, `merkleRoot`, receipt thành công và event (`BatchPublished` / `CredentialRevoked`); tuyệt đối không tin `txHash` đơn lẻ. Logic kiểm tra này sẽ được Worker/Indexer (`T-008`) tái sử dụng trực tiếp.

### Q3 — Đồng bộ ủy quyền ví Issuer giữa PostgreSQL và Smart Contract

- **Câu hỏi:** Chọn phương án **(A)** — `POST /v1/issuers/:id/wallets` lưu trạng thái ví vào `issuer_wallets` theo ràng buộc DB (`data-model.md`), trả kèm `onChainIntents` (calldata `registerIssuer` / `authorizeIssuerWallet` để Admin ký trên ví ở `T-006`), và Backend kiểm tra chéo `isAuthorizedWallet` trực tiếp trên contract khi tạo `publish-intent` / `revoke-intent` ở chế độ `evm` — hay phương án **(B)** bắt buộc mọi thao tác tổ chức/ví phải qua 2 bước intent → submission?
- **Quyết định:** **Đồng ý chọn phương án (A).**
- **Lý do:** Giữ nguyên hợp đồng API đã chốt tại `project/docs/api-contract.md`, đồng thời ngăn chặn triệt để giao dịch sai quyền nhờ kiểm tra đối chiếu `isAuthorizedWallet` trực tiếp trên `CertChainRegistry` ở chế độ `evm`.

### Q4 — Phạm vi API nhập hàng loạt CSV/JSON cho kịch bản demo 1.000 học viên (`T-005`)

- **Câu hỏi:** Hỗ trợ đồng thời cả hai endpoint import CSV/JSON (giới hạn 5 MB / 2.000 dòng, trả lỗi chi tiết theo từng dòng, chống trùng) gồm `POST /v1/learners/import` và `POST /v1/batches/:id/entries/import`?
- **Quyết định:** **Đồng ý hỗ trợ cả hai endpoint.**
- **Lý do:** Đáp ứng đúng checklist `T-005` (`learners/import`) và cho phép kịch bản demo 13 bước nạp thẳng 1.000 học viên kèm kết quả vào 1 lô `DRAFT` từ duy nhất một tệp CSV/JSON.

### Q5 — Quy tắc bất biến `validate → approve → freeze` và ẩn lý do thu hồi nội bộ (`T-037`)

- **Câu hỏi:**
  1. `freeze` đóng băng trực tiếp từ snapshot (`payloadJson`, `payloadDigest`, `leaf`, `proofJson`, `merkleRoot`, `inputDigest`) đã tạo tại `validate` và được duyệt tại `approve`, không đọc lại tên khóa học/học viên sửa sau `approve`?
  2. Cổng xác thực công khai (`GET /v1/public/credentials/:code`, `POST /v1/verifications`) chỉ trả trạng thái `REVOKED` và `revokedAt`, không lộ `revocationReason` nội bộ?
- **Quyết định:** **Đồng ý chốt cả hai quy tắc.**

---

## Phân bổ xử lý các lỗi rà soát từ `T-036`

| Mã mục T-036 | Hạng mục | Task xử lý | Cách khắc phục |
| --- | --- | --- | --- |
| **#3** | Đổi tên khóa học/học viên sau `approve` làm trôi `merkleRoot` khi `freeze` | `T-037` | `validate` lưu đủ snapshot + `proofJson`; `freeze` xác minh lại toàn bộ digest/proof từ snapshot đã duyệt và từ chối (`409`) nếu lệch |
| **#4** | Race condition khi sửa dòng, duyệt, phát hành hoặc thu hồi song song | `T-037` | Dùng `updateMany` có điều kiện trạng thái ngay đầu transaction để khóa hàng nguyên tử |
| **#5** | `freeze` 1.000 chứng chỉ lỗi `P2028` (chạy tuần tự từng dòng) | `T-037` | Bulk SQL `UNNEST` tại `validate`, xác minh O(n·log n) bằng `verifyMerkleLeafProof` và bulk `createMany` tại `freeze` |
| **#7** | `NODE_ENV=production` vẫn chấp nhận JWT secret & DB URL mặc định | `T-037` | Bắt buộc truyền rõ `DATABASE_URL` và `JWT_SIGNING_KEY` (>= 32 ký tự, khác default dev) khi `NODE_ENV=production` |
| **#8** | Idempotency trả cache trước kiểm tra quyền & thiếu scope tổ chức | `T-037` | Phân vùng khóa `org:<organizationId>:<scope>` và gọi `assertOrgScope` trước mọi đường đọc/trả cache |
| **#10** | E2E / reset script chấp nhận mọi `TEST_DATABASE_URL` trước khi `TRUNCATE` | `T-037` | Kiểm tra bắt buộc DB cục bộ tên kết thúc bằng `_test` trước khi chạy migrate/reset/truncate |
| **#14** | Public lookup/verify trả tự do `revocationReason` nội bộ | `T-037` | Đặt `revokedReason: null` ở `verifyByCode` và thông báo chuẩn hóa không chứa ghi chú nội bộ ở `verifyPackage` |
| **#1** | Thiếu luồng blockchain EVM (ví, gateway, RPC verification) | `T-005` | Triển khai `packages/blockchain`, migration `issuer_wallets`/`blockchain_transactions`/`chain_events`, `publish-intent`/`chain-submissions`/`revoke-intent`, xác thực RPC |
| **#2, #6, #9, #12, #13, #15** | Kết luận Web sai phạm vi off-chain, cắt trang 100 dòng, giữ báo cáo cũ khi lỗi mạng, toast logout, ẩn cấp lại khi `REVOKED`, peer deps Vite | `T-006` | Xử lý đồng bộ cùng giao diện kết nối ví EVM và Playwright E2E |
| **#11** | PDF thật, QR quét được, cổng học viên phân quyền | `T-009` | Triển khai ở Mốc 3 theo đúng lộ trình MVP |
