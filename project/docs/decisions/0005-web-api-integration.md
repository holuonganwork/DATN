# ADR 0005: Tích hợp Frontend `apps/web` với Backend Off-chain `apps/api` (T-032)

- **Ngày:** 2026-11-22
- **Trạng thái:** Accepted
- **Liên quan:** `T-023` (`project/docs/decisions/0004-offchain-first-backend.md`), `T-032`

## Bối cảnh

Sau `T-023` (Backend NestJS + Prisma + PostgreSQL off-chain) và `T-031` (tái cấu trúc modular `project/apps/web/src/`), Frontend vẫn lưu toàn bộ `AppState` vào `localStorage` (`certchain.product.state.v2`) và chạy logic giả lập cục bộ trên trình duyệt. Cần nối `apps/web` vào `apps/api` để đồng bộ dữ liệu thật trên PostgreSQL trước khi tích hợp Smart Contract (`T-004`/`T-005`).

## Quyết định đã chốt (GRILL)

1. **Nối `apps/web` vào API có sẵn, bỏ `localStorage` hoàn toàn cho `AppState`:**
   - Xóa `workspaceStorage.ts` và toàn bộ logic nghiệp vụ/mật mã chạy cục bộ ở client (`organizations.ts`, `catalog.ts`, `batches.ts`, `credentials.ts`, `verifier.ts`, `merkle.ts`, `crypto.ts`, `helpers.ts`, `PublishBatchModal.tsx`).
   - Không sửa đổi `project/apps/api` trong pha này.
2. **Giữ màn chọn vai trò (`RoleSwitcherGateView`) kèm tự đăng nhập tài khoản demo:**
   - Khi người dùng chọn vai trò (`ISSUER_APPROVER`, `ISSUER_OPERATOR`, `AUDITOR`, `SYSTEM_ADMIN`) và bấm Tiếp tục, frontend tự gọi `POST /v1/auth/login` với tài khoản seed `--demo` tương ứng.
   - JWT access token chỉ giữ trong bộ nhớ module RAM (`apiClient.ts`); reload trang sẽ quay về trạng thái public sạch và đăng nhập lại khi cần.
3. **Ẩn/vô hiệu hóa quản lý ví EVM (`wallets`):**
   - Do Backend off-chain (`T-023`) chưa có model và endpoint quản lý `IssuerWallet`, giao diện ẩn biểu mẫu cấp phép ví và hiển thị ghi chú chờ giai đoạn on-chain (`T-004`/`T-005`).
   - Luồng phát hành lô đi thẳng từ `FROZEN` → `CONFIRMED` qua `POST /v1/batches/:id/publish` (gửi kèm `Idempotency-Key`), bỏ modal ký ví EVM ở pha off-chain.
4. **Chuyển toàn bộ xác thực công khai sang Backend:**
   - Tra cứu theo mã gọi `GET /v1/public/credentials/:code`; kiểm định gói `.json` hoặc chỉnh sửa ở Inspector gọi `POST /v1/verifications` (debounce 600ms để tránh chạm throttle 60 req/phút).
   - Các bước chưa kích hoạt ở chế độ off-chain (`on_chain_anchor`, `pdf_sha256`) trả về `SKIPPED` từ Backend và được hiển thị bằng tông trung tính trên UI.
5. **Khởi tạo dữ liệu demo bằng `db:seed -- --demo`:**
   - Seed tổ chức `BKHN-ACADEMY`, tài khoản 4 vai trò, 1 khóa học và 3 học viên để kiểm thử đầy đủ vòng đời chứng chỉ trên trình duyệt.

## Các đánh đổi / Shortcut chấp nhận ở quy mô demo

- **Tải danh sách 1 trang (`page=1&pageSize=100`):** Chưa làm phân trang UI nhiều trang; phù hợp dữ liệu demo nhỏ.
- **N+1 fetch chi tiết batch (`loadWorkspace`):** Endpoint `GET /v1/batches` chỉ trả thông tin tổng quan không kèm `entries`, nên `loadWorkspace` gọi song song `GET /v1/batches/:id` để nạp đủ `entries` cho giao diện hiện tại mà không sửa Backend.
- **Tính SHA-256 tệp PDF ở client chỉ để tham chiếu hiển thị:** Do Backend off-chain chưa hỗ trợ tải lên PDF và đặt `pdf_sha256` ở trạng thái `SKIPPED`, hàm băm tệp PDF trên trình duyệt chỉ hiển thị cho người dùng tự đối chiếu.
