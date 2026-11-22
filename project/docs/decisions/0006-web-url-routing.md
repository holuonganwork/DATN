# ADR 0006: Bổ sung URL Routing nhiều cấp (`react-router-dom`) cho `apps/web` (T-033)

- **Ngày:** 2026-11-22
- **Trạng thái:** Accepted
- **Liên quan:** `T-031`, `T-032` (`project/docs/decisions/0005-web-api-integration.md`), `T-033`

## Bối cảnh

Sau `T-032`, Frontend đã kết nối trực tiếp Backend API off-chain nhưng vẫn chuyển màn hình bằng state nội bộ (`surfaceMode`, `publicPage`, `consolePage`), dẫn đến URL luôn giữ ở `/` — không dùng được Back/Forward trình duyệt, F5 luôn về trang chủ và chưa hỗ trợ liên kết chia sẻ trực tiếp `/verify/:code` cho chứng chỉ.

## Quyết định đã chốt (GRILL)

1. **Dùng `react-router-dom` (`^6`) với `BrowserRouter`:**
   - Cài đặt với `--legacy-peer-deps` để giữ nguyên cặp `vite@^8.3.8` / `@vitejs/plugin-react@^4.3.3` hiện hữu mà không làm xáo trộn build toolchain.
2. **Sơ đồ đường dẫn URL tiếng Anh chuẩn:**
   - Public: `/`, `/verify`, `/verify/:code`, `/directory`, `/standards`
   - Auth Gate: `/login`
   - Console: `/console/overview`, `/console/batches`, `/console/credentials`, `/console/catalog`, `/console/admin`, `/console/audit` (mọi `/console` hoặc `/console/*` lạ chuyển về `/console/overview`; mọi route lạ khác chuyển về `/`).
3. **Bảo vệ route `/console/*` khi chưa đăng nhập:**
   - Redirect sang `/login?redirect=<encoded_console_path>` và chỉ chấp nhận redirect về đúng một trong 6 đường dẫn Console hợp lệ (`sanitizeConsoleRedirect`) sau khi đăng nhập thành công.
   - Không lưu JWT vào `localStorage` hoặc `sessionStorage`; token vẫn nằm trên RAM.
4. **Đồng bộ & chia sẻ link xác thực `/verify/:code`:**
   - Khi tra cứu hoặc chuyển từ phôi/sổ chứng chỉ sang kiểm định, URL đồng bộ thành `/verify/<CODE>`. Mở trực tiếp hoặc F5 tại `/verify/:code` tự gọi `GET /v1/public/credentials/:code`.
   - Bổ sung nút sao chép link xác thực tại `CredentialDetailModal` và `PublicVerifierPage` thông qua `buildVerifyUrl` + `copyTextToClipboard`.
