# T-032: Nối Frontend `project/apps/web` vào Backend off-chain `project/apps/api` (bỏ localStorage)

## Mục tiêu
Kết nối ứng dụng Frontend tại `project/apps/web` với Backend REST API off-chain tại `project/apps/api`, loại bỏ hoàn toàn cơ chế lưu trữ `AppState` trong `localStorage` và các hàm xử lý nghiệp vụ giả lập phía client, chuyển toàn bộ thao tác CRUD, quy trình phát hành batch, thu hồi/cấp lại chứng chỉ và xác thực công khai sang gọi Backend qua HTTP.

## Yêu cầu đã chốt (GRILL)
1. **Phạm vi**: Nối `project/apps/web` vào API có sẵn của `project/apps/api`, bỏ lưu `AppState` vào `localStorage`. Không chỉnh sửa `project/apps/api`.
2. **Đăng nhập**: Giữ màn hình chọn vai trò (`RoleSwitcherGatePage`); khi tiếp tục, frontend tự gọi `POST /v1/auth/login` bằng tài khoản demo đã seed tương ứng với vai trò được chọn và giữ JWT token trong bộ nhớ RAM.
3. **Quản lý ví issuer**: Backend chưa có model/API ví; ẩn/vô hiệu hóa phần quản lý ví ở giao diện và ghi chú sẽ cấu hình ở giai đoạn on-chain (`T-004`/`T-005`).
4. **Verifier công khai**: Chuyển toàn bộ logic xác thực sang Backend (`GET /v1/public/credentials/:code`, `POST /v1/verifications`); frontend chỉ hiển thị kết quả trả về (bao gồm trạng thái `SKIPPED` ở chế độ off-chain).
5. **Dữ liệu demo**: Chạy `db:migrate` và `db:seed -- --demo` trên PostgreSQL local.

## Phạm vi cho phép
- `project/apps/web/`
- `project/docs/decisions/0005-web-api-integration.md`
- `project/docs/api-contract.md`
- `harness/context/current-state.md`

## Tiêu chí hoàn thành
- `AC-1`: `project/apps/web` giao tiếp với `project/apps/api` qua HTTP (`/v1/auth/login`, `/v1/issuers`, `/v1/public/issuers`, `/v1/courses`, `/v1/learners`, `/v1/batches`, `/v1/credentials`, `/v1/audit`, `/v1/public/credentials/:code`, `/v1/verifications`), gửi kèm `Authorization: Bearer` và `Idempotency-Key` cho các thao tác phát hành/thu hồi/cấp lại.
- `AC-2`: Loại bỏ hoàn toàn `localStorage` (`workspaceStorage.ts`) và các module nghiệp vụ chạy cục bộ cũ (`organizations.ts`, `catalog.ts`, `batches.ts`, `credentials.ts`, `verifier.ts`, `merkle.ts`, `crypto.ts`, `helpers.ts`, `PublishBatchModal.tsx`), đồng bộ kiểu dữ liệu với hợp đồng API và ẩn phần ví EVM sang giai đoạn on-chain.
- `AC-3`: Cập nhật `project/apps/web/scripts/validate-web.mjs` kiểm tra tích hợp API và cấm `localStorage`; đồng bộ `project/apps/web/README.md`, `project/docs/decisions/0005-web-api-integration.md` và `harness/context/current-state.md`.
- `AC-4`: `npm.cmd run build`, `node --check scripts/validate-web.mjs`, `node scripts/validate-web.mjs`, `git diff --check`, `harness doctor`, smoke API và walkthrough UI trên trình duyệt đều đạt.
