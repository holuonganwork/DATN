# T-035: Triển khai Hệ thống Đăng nhập Thật (HttpOnly Cookie + Email/Password + RBAC)

## Mục tiêu
Chuyển luồng xác thực của hệ thống từ màn chọn vai trò demo tự động (`RoleSwitcherGateView`) sang hệ thống đăng nhập thật hoàn chỉnh cho 4 vai trò nội bộ (`SYSTEM_ADMIN`, `ISSUER_OPERATOR`, `ISSUER_APPROVER`, `AUDITOR`) sử dụng email/mật khẩu, HttpOnly Cookie giữ phiên qua F5, đăng xuất thật, global 401 handler và lọc/bảo vệ RBAC trên Console.

## Yêu cầu đã chốt (GRILL)
1. **Login UI & DEV quick-fill:** Thay `RoleSwitcherGatePage.tsx` bằng `LoginPage.tsx` nhập Email & Mật khẩu thật (có nút hiện/ẩn mật khẩu, hiển thị lỗi 401/403 rõ ràng). Chỉ hiển thị khối **"Điền nhanh tài khoản demo"** khi `import.meta.env.DEV` (bấm chỉ điền form, không tự submit).
2. **HttpOnly Cookie giữ phiên qua F5:**
   - Backend (`project/apps/api`) cấp HttpOnly Cookie `certchain_access_token` khi `POST /v1/auth/login`, hỗ trợ đọc JWT từ cả `Authorization: Bearer` lẫn HttpOnly Cookie trong `JwtStrategy`, và bổ sung `POST /v1/auth/logout` xóa cookie (kèm ghi audit `USER_LOGGED_OUT` nếu token còn hợp lệ).
   - Frontend bật `credentials: "include"`, bỏ lưu token ở client (`localStorage`, `sessionStorage` và biến RAM `authToken`), gọi `GET /v1/auth/me` khi khởi động với trạng thái `isAuthChecking` để giữ phiên qua F5.
3. **Gói gọn hành vi phiên & RBAC:** Có nút **Đăng xuất** thật, hiển thị tên & email tài khoản ở `ConsoleSidebar`, xử lý global `401` tự động xóa phiên và chuyển hướng `/login?redirect=...`, lọc menu và bảo vệ toàn bộ route `/console/*` theo đúng vai trò RBAC (`ROLE_ALLOWED_CONSOLE_PAGES`).
4. **Phạm vi đối tượng:** Giữ đúng 4 vai trò nội bộ đã chốt; không thêm đăng ký công khai, đổi mật khẩu hay CRUD `/v1/users` trong đợt này.

## Phạm vi cho phép
- `project/apps/api/src/modules/auth/`
- `project/apps/api/src/common/auth/jwt.guard.ts`
- `project/apps/api/test/app.e2e-spec.ts`
- `project/apps/api/README.md`
- `project/apps/web/`
- `project/docs/api-contract.md`
- `project/docs/decisions/0007-real-auth-httponly-cookie-and-rbac.md`
- `harness/context/current-state.md`

## Tiêu chí hoàn thành
- `AC-1`: `POST /v1/auth/login` set HttpOnly Cookie `certchain_access_token` (vẫn trả JSON `{ accessToken, user }`), `GET /v1/auth/me` đọc được từ cả Bearer và Cookie, `POST /v1/auth/logout` xóa cookie và ghi audit `USER_LOGGED_OUT` khi token hợp lệ.
- `AC-2`: `LoginPage.tsx` thay thế `RoleSwitcherGatePage.tsx`, xác thực bằng Email & Mật khẩu thật; khối điền nhanh demo chỉ xuất hiện trong môi trường DEV và không tự submit.
- `AC-3`: Tải lại trang (F5) giữ phiên đăng nhập qua `GET /v1/auth/me` + `isAuthChecking`; nút Đăng xuất hoạt động; global 401 chuyển về `/login?redirect=...`; sidebar và route `/console/*` lọc/bảo vệ đúng RBAC của từng vai trò.
- `AC-4`: Toàn bộ kiểm tra API (`format:check`, `lint`, `typecheck`, `test`, `test:e2e`, `build`), Web (`build`, `validate-web.mjs`), `harness doctor` và `git diff --check` đều PASS.
