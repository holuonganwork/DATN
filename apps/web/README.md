# CertChain Web Application (`project/apps/web`)

Ứng dụng web cho đồ án: **Hệ thống phát hành và xác thực chứng chỉ đào tạo tích hợp Blockchain** (kết nối Backend REST API off-chain tại `project/apps/api` và điều hướng URL nhiều cấp qua `react-router-dom`).

## 1. Hệ thống thiết kế (`DESIGN.md`) & Nhận diện Thương hiệu
- **Logo thương hiệu**: Đặt tại `public/logo.svg` (biểu tượng vector **Azure 3-Layer Isometric Monolith** nền trong suốt theo bảng màu Academic Azure), được tích hợp làm favicon, thanh Header, Sidebar, màn hình Đăng nhập, thẻ `Cryptographic Anchor` và con dấu trên phôi chứng chỉ.
- **Chuẩn thiết kế**: Tuân thủ `DESIGN.md` theo phong cách **Academic Azure · Bright Marine 1D Light-Only** (từ `VoltAgent/awesome-design-md`).
- **Nguồn dữ liệu & phiên thực từ Backend**: Toàn bộ dữ liệu nghiệp vụ (`organizations`, `courses`, `learners`, `batches`, `credentials`, `events`) được nạp trực tiếp qua HTTP từ `project/apps/api` (PostgreSQL). Phiên đăng nhập dùng **HttpOnly Cookie** (`credentials: "include"` + khôi phục qua `GET /v1/auth/me`), hoàn toàn không lưu token hay dữ liệu vào `localStorage` hoặc `sessionStorage`.

## 2. Sơ đồ URL Routing (`react-router-dom`)

| Nhóm | Đường dẫn URL | Màn hình / Chức năng |
| --- | --- | --- |
| Public | `/` | `PublicHomeView` — Trang chủ & tra cứu nhanh |
| Public | `/verify`, `/verify/:code` | `PublicVerifierView` — Cổng xác thực độc lập (mở `/verify/:code` tự gọi API và có nút sao chép link xác thực) |
| Public | `/directory` | `PublicDirectoryView` — Danh bạ đơn vị đào tạo |
| Public | `/standards` | `PublicStandardsView` — Chuẩn kỹ thuật & mật mã |
| Auth Gate | `/login` | `LoginPage` — Form đăng nhập Email & Mật khẩu thật (kèm khối điền nhanh demo chỉ hiển thị ở DEV; `?redirect=/console/...` tự quay lại nếu đúng quyền RBAC) |
| Console | `/console/overview` | `ConsoleOverviewView` — Tổng quan đơn vị |
| Console | `/console/batches` | `IssuerBatchesTab` — Đường ống phát hành lô |
| Console | `/console/credentials` | `IssuerCredentialsTab` — Sổ chứng chỉ, tải `.json`, thu hồi, cấp lại |
| Console | `/console/catalog` | `IssuerCatalogTab` — Khóa học & học viên |
| Console | `/console/admin` | `SystemAdminPortal` — Quản trị tổ chức (quản lý ví EVM chờ pha on-chain `T-004`/`T-005`) |
| Console | `/console/audit` | `AuditTrailPortal` — Nhật ký kiểm toán |

- Truy cập `/console/*` khi chưa có phiên đăng nhập sẽ tự động chuyển về `/login?redirect=<path>` và tự quay lại đường dẫn đó sau khi đăng nhập thành công.
- Đường dẫn không tồn tại ngoài danh sách trên tự chuyển về `/` (hoặc `/console/overview` nếu nằm trong `/console/*`).

## 3. Cấu trúc mã nguồn (`src/`)
- `src/main.tsx`, `src/App.tsx`, `src/vite-env.d.ts`: Bọc `<BrowserRouter>`, khai báo Vite env và cấu hình `<Routes>` / `<Outlet>` cho 3 phân hệ.
- `src/domain/`: Kiểu dữ liệu khớp hợp đồng Backend (`types.ts`), hằng số & nhãn (`constants.ts`), state khởi tạo rỗng trên RAM (`state.ts`) và định nghĩa/chuẩn hóa tuyến đường (`routes.ts`).
- `src/services/`: HTTP client (`apiClient.ts`), cấu hình tài khoản demo (`demoAccounts.ts`), các hàm gọi API & nạp workspace (`api.ts`), tạo/sao chép link xác thực (`/verify/:code` trong `shareLink.ts`), tải gói JSON (`packageExport.ts`), SHA-256 tệp đính kèm (`fileCrypto.ts`) và hàm format (`formatters.ts`).
- `src/components/`: UI dùng chung (`ui/`), khung điều hướng (`layout/`) và 3 hộp thoại nghiệp vụ (`modals/` — `CredentialDetailModal` hỗ trợ nút `Sao chép link xác thực`).
- `src/pages/`: Các trang top-level cho Website Công khai (`public/`), cổng chọn vai trò (`auth/`) và tổng quan Console (`console/`).
- `src/features/`: Các phân hệ nghiệp vụ trong Console (`issuer/` tách riêng 3 tab `Batches`, `Credentials`, `Catalog`; `admin/`; `audit/`).
- `src/styles/`: CSS thuần tách theo phân hệ và nạp đúng thứ tự cascade qua `src/styles/index.css`.

## 4. Hướng dẫn chạy toàn hệ thống (Off-chain) & Biến môi trường
1. Khởi động PostgreSQL từ `project/infra`:
   ```bash
   docker compose up -d
   ```
2. Chạy migration & seed dữ liệu demo tại `project/apps/api`:
   ```bash
   npm.cmd run db:migrate
   npm.cmd run db:seed -- --demo
   npm.cmd run start:dev
   ```
3. Khởi động Frontend tại `project/apps/web`:
   ```bash
   npm.cmd run dev
   ```
4. Biến môi trường tùy chọn cho Frontend (`Vite`):
   - `VITE_API_BASE_URL` (mặc định `http://localhost:3000/v1`)
   - `VITE_DEMO_PASS` (mật khẩu tài khoản demo `operator`/`approver`/`auditor` nếu override khi seed qua `SEED_DEMO_PASS`)
   - `VITE_DEMO_ADMIN_PASS` (mật khẩu `admin@certchain.local` nếu override khi seed qua `SEED_ADMIN_PASS`)

## 5. Lệnh kiểm tra Frontend
```bash
npm.cmd run build
node --check scripts/validate-web.mjs
node scripts/validate-web.mjs
```
