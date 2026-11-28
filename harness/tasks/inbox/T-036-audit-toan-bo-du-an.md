# T-036 — Rà soát toàn bộ đồ án

Rà soát cây làm việc hiện tại của `project/` và đối chiếu với tiêu chí MVP. Phạm vi gồm API NestJS, PostgreSQL, UI React, luồng đăng nhập/phân quyền, phát hành theo lô, xác thực, thu hồi/cấp lại và các thành phần blockchain theo đặc tả. Lấy demo một lô khoảng 1.000 chứng chỉ làm mốc đánh giá, với nhiều đơn vị có thể thao tác đồng thời.

- Đọc tài liệu và lần theo các luồng chính từ giao diện tới dữ liệu. Ưu tiên lỗi nghiệp vụ và tính toàn vẹn dữ liệu.
- Chạy format, lint, typecheck, unit, E2E trên cơ sở dữ liệu thử nghiệm riêng, build API, build Web và validator Web. Ghi rõ kết quả và giới hạn môi trường.
- Sắp xếp phát hiện theo mức độ, dẫn tệp/dòng, nêu ảnh hưởng và cách khắc phục tối thiểu. Kiểm tra bằng chứng, scope, event log và diff của hồ sơ audit trước finalize.

Chỉ ghi hồ sơ công việc trong `harness/tasks/`, `harness/state/`, `harness/runtime/` và `harness/evidence/`. Cho phép đầu ra build bị Git bỏ qua và cơ sở dữ liệu E2E riêng cho phiên. Không sửa mã sản phẩm.
