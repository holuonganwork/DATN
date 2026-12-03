# T-037 — Ghi Phase2.md và Vá 7 lỗi lõi Backend từ rà soát T-036

## Mục tiêu

1. Ghi lại toàn bộ 5 câu hỏi GRILL và quyết định đã chốt cho Giai đoạn 2 (`T-037 → T-005 → T-006`) vào `project/docs/Phase2.md`.
2. Khắc phục 7 lỗi lõi Backend được phát hiện trong `harness/evidence/task-reports/T-036-20261128074714-1722cfec.md` để có nền ổn định trước khi triển khai tích hợp EVM (`T-005`).

## Phạm vi sửa trong T-037

- **#3 & #5 (`batches.service.ts`, `credential-core`)**: Tối ưu `validate()` và `freeze()` cho lô 1.000 dòng bằng bulk SQL `UNNEST` và bulk `createMany`, đồng thời khóa bất biến snapshot từ lúc `validate → approve → freeze` (không đọc lại tên khóa học/học viên sau `approve`).
- **#4 (`batches.service.ts`, `credentials.service.ts`)**: Chuyển kiểm tra trạng thái vào điều kiện atomic `updateMany` trong cùng transaction để chống race condition.
- **#8 (`idempotency.service.ts`, `batches.service.ts`, `credentials.service.ts`)**: Phân vùng khóa idempotency theo `organizationId` và bắt buộc kiểm tra quyền tổ chức trước khi trả kết quả cache.
- **#7 (`env.schema.ts`)**: Buộc `NODE_ENV=production` khai báo rõ `DATABASE_URL` và `JWT_SIGNING_KEY` (>= 32 ký tự, không dùng mặc định dev).
- **#10 (`scripts/run-e2e.mjs`, `scripts/reset-test-db.mjs`, `test/app.e2e-spec.ts`)**: Chặn mọi thao tác migrate/reset/truncate nếu URL database không trỏ đúng database test (`*_test` trên local).
- **#14 (`verification.service.ts`)**: Không lộ lý do thu hồi nội bộ (`revocationReason`) trên cổng xác thực/tra cứu công khai.
