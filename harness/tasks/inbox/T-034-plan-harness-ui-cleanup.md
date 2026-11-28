# T-034: Dọn dẹp Kế hoạch, Harness và Nhãn Mật mã/Use Case trên Web UI

## Mục tiêu
Đồng bộ toàn bộ sai lệch giữa trạng thái Harness, tài liệu kế hoạch/ADR, file mẫu biến môi trường và các nhãn hiển thị mật mã/Use Case đã lỗi thời trên `project/apps/web` (Bước 0 trước khi triển khai chuỗi on-chain `T-003` → `T-011`).

## Yêu cầu đã chốt (GRILL)
1. **Phạm vi trọn Bước 0:**
   - **Harness:** Khép run treo `T-022` (`20261114094417-4f54ef10`), sửa bug `harness.mjs` (tự động cập nhật `completed_tasks` vào `project-state.json` và tự động di chuyển task JSON từ `ready/` sang `done/` khi `--mark-done`), sửa `secrets.mjs` cho phép `.env.example`/`.env.sample` sạch (vẫn quét nội dung), thêm regression tests vào `harness.test.mjs`, chuyển `T-013`/`T-014`/`T-015`/`T-022` sang `done/` và đồng bộ `harness/state/project-state.json`.
   - **Kế hoạch & Tài liệu:** Giữ nguyên vị trí thư mục quyết định kiến trúc hiện tại; cập nhật nội dung stack thực tế (`React 18`, `Vite 8`, `React Router v6`, CSS thuần, `Jest + Supertest`) trong `harness/context/decisions/0001-technology-stack.md`; chốt trạng thái `0002-blockchain-scope.md`; bổ sung liên kết trong `project/README.md`; điền mẫu biến môi trường an toàn cho `project/.env.example`; đồng bộ lại checklist/scope thực tế cho `T-003`, `T-005`, `T-006`, `T-009`, `T-011` và cập nhật `harness/context/current-state.md`.
   - **Web UI (`project/apps/web`):** Sửa các nhãn thuật toán mật mã sai (`SHA-256` phi-PDF → `Keccak-256` / `StandardMerkleTree`) tại `PublicStandardsPage.tsx`, `CredentialDetailModal.tsx`, `IssuerBatchesTab.tsx`, `PublicFooter.tsx`, `DESIGN.md`, và sửa mã Use Case lệch (`UC-07` Xác minh, `UC-08` Thu hồi, `UC-09` Cấp lại) tại các trang/modal/footer/constants liên quan. Giữ nguyên mọi nhãn `SHA-256` dành cho kiểm tra tệp PDF.
2. **Ngoài phạm vi:** Không vẽ QR SVG mới (`T-009`), không thay đổi logic KPI Trang chủ khi chưa đăng nhập, không hợp nhất thư mục ADR, không commit hoặc push Git.

## Tiêu chí hoàn thành
- `AC-1`: `harness.mjs` tự chuyển file task sang `done/` và cập nhật `completed_tasks` trong `project-state.json` khi `--mark-done`; `secrets.mjs` cho phép `.env.example` sạch nhưng vẫn chặn secret thật; có unit tests kiểm chứng.
- `AC-2`: `T-013`, `T-014`, `T-015`, `T-022` nằm ở `harness/tasks/done/` với `status: "done"`; `project-state.json` ghi nhận đủ danh sách task đã hoàn thành; ADR/README/`.env.example`/task `ready/` (`T-003`, `T-005`, `T-006`, `T-009`, `T-011`) phản ánh đúng thực tế.
- `AC-3`: Giao diện Web và `DESIGN.md` hiển thị chính xác chuẩn mật mã `Keccak-256` + `StandardMerkleTree` (giữ nguyên PDF `SHA-256`) và đúng mã `UC-07` / `UC-08` / `UC-09`.
- `AC-4`: `doctor`, `harness-tests`, `build-web`, `validate-web`, `git diff --check` và validation harness đều PASS.
