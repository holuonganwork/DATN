# T-041 - Tái cấu trúc mã nguồn theo nguyên lý SOLID (Backend + Frontend)

## GRILL (Đã thống nhất với người dùng)

1. **Q1 — Phạm vi cải thiện SOLID:**
   - Chọn Phương án A: Làm trọn bộ 4 điểm có giá trị cao nhất mà không đổi REST API contract, DB schema hay Smart Contract:
     1. Tách `project/apps/api/src/modules/batches/batches.service.ts` (SRP).
     2. Phân tách interface `BlockchainGateway` theo vai trò đọc/xác minh (ISP).
     3. Chuẩn hóa dùng `ID_GENERATOR_PORT` thay cho `ulid()` trực tiếp (DIP) và nới kiểu `IssuanceReceipt.mode` (LSP).
     4. Tách state/logic khỏi `project/apps/web/src/App.tsx` sang custom hooks (SRP Frontend).

2. **Q2 — Cách tách `BatchesService` (SRP Backend):**
   - Tách thành các sub-service chuyên biệt trong `project/apps/api/src/modules/batches/` (`batch.mapper.ts`, `batch-entries.service.ts`, `batch-lifecycle.service.ts`, `batch-publish.service.ts`) và giữ `BatchesService` làm facade mỏng tương thích ngược 100%.

3. **Q3 — Cách phân tách `BlockchainGateway` (ISP):**
   - Tách `BlockchainGateway` thành `BlockchainWalletReader`, `BlockchainStateReader`, `BlockchainTxVerifier`, giữ `interface BlockchainGateway extends ...` để không phá vỡ adapter/caller hiện tại, đồng thời chuyển `VerificationService`, `@certchain/verifier-sdk` và các service API chỉ phụ thuộc đúng interface tối thiểu cần dùng.

4. **Q4 — Cách tách `App.tsx` (SRP Frontend):**
   - Gom các khối logic độc lập ra custom hooks trong `project/apps/web/src/hooks/` (`useToastNotice`, `useWalletConnection`, `usePublicVerifier`, `useChainActions`, `useAuthSession`) và giữ nguyên 100% UI, CSS, routes và behavior.

5. **Q5 — Mức kiểm thử & theo dõi task qua harness:**
   - Tạo task `T-041` trong harness và chạy đầy đủ `format:check`, `lint`, `typecheck`, `unit tests`, `validate-web`, `build`, `git diff --check`, cộng thêm API E2E nếu PostgreSQL local (cổng `5433`) đang sẵn sàng.

## PLAN

- **Mục tiêu:** Cải thiện SOLID tại 4 điểm trọng tâm mà giữ nguyên 100% hành vi, API contract, DB schema và giao diện Web.
- **Phạm vi (`allowed_paths`):** `project/packages/blockchain/`, `project/packages/verifier-sdk/`, `project/apps/api/`, `project/apps/web/`.
- **Tiêu chí chấp nhận:** Toàn bộ unit test, build, lint, typecheck, `validate-web.mjs`, `git diff --check` đạt; có unit test bổ sung chứng minh ISP cho `BlockchainStateReader` và DIP cho `IdGenerator`.
