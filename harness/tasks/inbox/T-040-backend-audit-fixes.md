# T-040 - Vá 5 lỗi Backend từ báo cáo audit T-038

## GRILL (Tự đặt câu hỏi và tự quyết định)

1. **G1 (#1 Race condition hồi sinh tổ chức `REVOKED`):**
   - *Câu hỏi:* Làm thế nào chặn triệt để trường hợp yêu cầu `SUSPENDED -> ACTIVE` chạy song song với `REVOKED` làm hồi sinh tổ chức đã thu hồi?
   - *Quyết định:* Đưa toàn bộ kiểm tra tồn tại, chuyển trạng thái và cập nhật vào trong cùng `$transaction`; khóa dòng trước bằng `SELECT 1 FROM "organizations" WHERE "id" = $id FOR UPDATE`, sau đó cập nhật có điều kiện `updateMany({ where: { id, status: existing.status, updatedAt: existing.updatedAt }, data: { status: dto.status } })` và trả `409 INVALID_STATE_TRANSITION` nếu `count === 0`.

2. **G2 (#8 Ngày lịch vô lý như `2026-02-31T00:00:00Z`):**
   - *Câu hỏi:* Vì sao `@IsDateString()` lọt qua ngày vô lý và phạm vi cần chặn ở đâu?
   - *Quyết định:* Bổ sung validator `@IsStrictIsoDateString()` + `parseStrictIsoDate()` tại `project/apps/api/src/common/validators/strict-iso-date.validator.ts`, kiểm tra định dạng ISO-8601 có múi giờ và đối chiếu ngược `Date.UTC(year, month - 1, day)` không bị cuộn lịch; áp dụng cho tất cả DTO nhận ngày cấp/hết hạn (`UpsertBatchEntryDto`, `UpdateBatchEntryDto`, `ReissueCredentialDto`).

3. **G3 (#9 Race condition khi gửi đồng thời cùng `Idempotency-Key`):**
   - *Câu hỏi:* Làm sao để 2 request đồng thời cùng `scope + Idempotency-Key` không chạy song song vào nghiệp vụ rồi một bên trả `409`?
   - *Quyết định:* Trong `IdempotencyService.executeInTransaction`, lấy PostgreSQL transaction-scoped advisory lock `SELECT pg_advisory_xact_lock($lockKey)` (băm SHA-256 64-bit từ `${scopedScope}:${key}`) ngay đầu `$transaction` trước bước `findUnique`; giữ lại nhánh bắt lỗi `P2002` làm lớp phòng vệ thứ hai.

4. **G4 (#10 Giá trị `null` vượt qua `@IsOptional()` ở field không cho phép `null`):**
   - *Câu hỏi:* Vì sao `PATCH` với `{"name": null}` gây HTTP 500?
   - *Quyết định:* Tạo `@IsOptionalNonNull()` (`ValidateIf((_obj, value) => value !== undefined)`) tại `project/apps/api/src/common/validators/optional-non-null.validator.ts` và thay `@IsOptional()` trên toàn bộ field tùy chọn nhưng không cho phép `null` trong `Update*Dto`, `Create*Dto` (`organizationId?: string`) và `ReissueCredentialDto` (`holderName`), giữ nguyên `@IsOptional()` cho các field cho phép xóa về `null` (`description`, `cohort`, `contactRef`, `expiresAt`, `verificationRef`, `UpdateUserDto.organizationId`).

5. **G5 (#11 `JWT_EXPIRES_IN` dạng số thuần bị lệch đơn vị giữa JWT và cookie):**
   - *Câu hỏi:* Xử lý `"120"` (chuỗi số không đơn vị) theo hướng tự đoán đơn vị hay bắt buộc khai báo đơn vị tường minh?
   - *Quyết định:* Bắt buộc `JWT_EXPIRES_IN` phải có hậu tố đơn vị `/^[1-9]\d*[smhd]$/i` trong `env.schema.ts` và `parseExpiresInMs()` (`auth-cookie.ts`); từ chối chuỗi số thuần khi validate cấu hình và fallback về mặc định `8h` trong `parseExpiresInMs()`.

## PLAN

- **Mục tiêu:** Vá dứt điểm 5 lỗi Backend (`#1`, `#8`, `#9`, `#10`, `#11`) từ báo cáo `T-038` trước khi triển khai `T-005`.
- **Phạm vi (`allowed_paths`):** `project/apps/api/`, `worklog041226.md`.
- **Tiêu chí chấp nhận:** Tất cả 5 lỗi có sửa đổi code sạch và unit/E2E regression test chứng minh; toàn bộ build, format, lint, typecheck, unit test, E2E test và `git diff --check` đạt.
- **Gates:** `format:check`, `lint`, `typecheck`, `npm.cmd test`, `npm.cmd run build`, `npm.cmd run test:e2e`, `git diff --check`.
