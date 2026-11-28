# ADR 0007: Đăng nhập Email/Mật khẩu thật, HttpOnly Cookie & Bảo vệ RBAC (T-035)

- **Ngày:** 2026-11-28
- **Trạng thái:** Accepted
- **Liên quan:** `T-023` (`0004`), `T-032` (`0005`), `T-033` (`0006`), `T-035`

## Bối cảnh

Ở pha tích hợp API ban đầu (`T-032`), Backend `apps/api` đã có sẵn `POST /v1/auth/login` (bcrypt + JWT) và `GET /v1/auth/me`, nhưng Frontend `apps/web` vẫn dùng màn chọn vai trò demo (`RoleSwitcherGatePage`) tự động đăng nhập và lưu JWT trong biến RAM của tab trình duyệt (khiến F5 bị đăng xuất, chưa có nút Đăng xuất và chưa lọc route/menu Console theo vai trò RBAC).

## Quyết định đã chốt (GRILL)

1. **Form Email & Mật khẩu thật tại `/login` (`LoginPage.tsx`):**
   - Loại bỏ `RoleSwitcherGatePage.tsx` và cơ chế tự đăng nhập khi bấm chọn vai trò.
   - Hiển thị form nhập Email + Mật khẩu thật (có nút Hiện/Ẩn mật khẩu và thông báo lỗi 401/403 tại chỗ).
   - Khối **"Điền nhanh tài khoản demo"** chỉ xuất hiện khi `import.meta.env.DEV` và chỉ điền sẵn giá trị vào ô nhập liệu (người dùng vẫn tự bấm Đăng nhập thật).
2. **Duy trì phiên qua F5 bằng HttpOnly Cookie (`certchain_access_token`):**
   - `POST /v1/auth/login` cấp HttpOnly Cookie (`httpOnly: true`, `sameSite: "lax"`, `secure: NODE_ENV === "production"`, `path: "/"`) song song với việc giữ `{ accessToken, user }` trong response body để tương thích Swagger và Bearer clients.
   - `JwtStrategy` đọc JWT từ `Authorization: Bearer` hoặc `certchain_access_token` cookie (tự parse header `Cookie` trong `auth-cookie.ts`, không cài thêm middleware ngoài).
   - Thêm `POST /v1/auth/logout` xóa cookie và ghi audit `USER_LOGGED_OUT` nếu token còn hợp lệ.
   - Frontend bật `credentials: "include"`, không giữ token trong RAM/localStorage/sessionStorage, gọi `GET /v1/auth/me` khi khởi động kèm cờ `isAuthChecking` để giữ nguyên trang khi F5 mà không flash về `/login`, và đăng ký global `401` handler tự xóa phiên + chuyển về `/login?redirect=...`.
3. **Phân quyền RBAC chặt trên Console & Giữ nguyên phạm vi 4 vai trò:**
   - Định nghĩa bảng quyền `ROLE_ALLOWED_CONSOLE_PAGES` trong `src/domain/routes.ts`:
     - `SYSTEM_ADMIN`: `admin`, `events`, `overview`
     - `ISSUER_OPERATOR` / `ISSUER_APPROVER`: `overview`, `batches`, `credentials`, `catalog`
     - `AUDITOR`: `events`, `overview`
   - Lọc menu `ConsoleSidebar`, hành động trên `ConsoleOverviewPage` và bảo vệ từng route `/console/*` trong `App.tsx`.
   - Giữ đúng 4 vai trò nội bộ đã chốt; không mở đăng ký công khai, đổi mật khẩu hay cổng học viên (`T-009`) trong pha này.
