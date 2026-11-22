# T-033: Bổ sung URL Routing nhiều cấp (`react-router-dom`) cho `project/apps/web`

## Mục tiêu
Nâng cấp điều hướng trong `project/apps/web` từ state nội bộ sang URL routing nhiều cấp thực tế bằng `react-router-dom`, hỗ trợ nút Back/Forward, F5 giữ đúng đường dẫn, bảo vệ route `/console/*` qua `/login?redirect=...`, đồng bộ link xác thực công khai `/verify/:code` và thêm nút sao chép link xác thực.

## Yêu cầu đã chốt (GRILL)
1. **Thư viện:** Cài `react-router-dom` (`^6`) vào `project/apps/web/package.json`.
2. **Sơ đồ URL:**
   - Public: `/`, `/verify`, `/verify/:code`, `/directory`, `/standards`
   - Auth Gate: `/login`
   - Console: `/console/overview`, `/console/batches`, `/console/credentials`, `/console/catalog`, `/console/admin`, `/console/audit` (`/console` và `/console/*` không khớp chuyển về `/console/overview`)
   - Fallback `*`: chuyển về `/`
3. **Bảo vệ `/console/*` khi chưa đăng nhập:** Tự chuyển hướng sang `/login?redirect=<encoded_console_path>`; sau khi chọn vai trò và đăng nhập thành công tự quay lại đúng URL đích đó nếu hợp lệ. Không dùng `localStorage` hay `sessionStorage`; JWT tiếp tục nằm trong RAM.
4. **Chia sẻ link xác thực (`/verify/:code`):** Đồng bộ URL `/verify/<CODE>` khi tra cứu/chọn chứng chỉ; mở thẳng `/verify/<CODE>` tự động gọi `GET /v1/public/credentials/:code`; bổ sung nút **"Sao chép link xác thực"** trên `CredentialDetailModal` và `PublicVerifierPage`.

## Phạm vi cho phép
- `project/apps/web/`
- `project/docs/decisions/0006-web-url-routing.md`
- `harness/context/current-state.md`

## Tiêu chí hoàn thành
- `AC-1`: Toàn bộ các phân hệ Website Công khai, Auth Gate (`/login`) và Cổng Quản lý (`/console/*`) điều hướng qua `react-router-dom` với `BrowserRouter` và URL nhiều cấp khớp sơ đồ đã chốt.
- `AC-2`: Truy cập `/console/*` khi chưa đăng nhập chuyển về `/login?redirect=...` và điều hướng lại đúng trang sau khi đăng nhập; không dùng `localStorage` hay `sessionStorage`.
- `AC-3`: Truy cập trực tiếp hoặc F5 tại `/verify/:code` tự xác thực qua API; `CredentialDetailModal` và `PublicVerifierPage` có nút sao chép link xác thực hoạt động.
- `AC-4`: `npm.cmd run build`, `node --check scripts/validate-web.mjs`, `node scripts/validate-web.mjs`, `git diff --check`, browser walkthrough và `harness doctor` đều PASS.
