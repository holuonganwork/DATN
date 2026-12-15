# T-043: Đóng gói triển khai Docker Compose & Production Hardening

## Bối cảnh & Quyết định GRILL đã chốt

- **Q1 — Mô hình triển khai:** Đóng gói theo Docker Compose production-ready (`project/infra/docker-compose.prod.yml`), dùng multi-stage `Dockerfile` cho từng ứng dụng và Nginx reverse proxy gom `web` + `/v1/*` API chung một origin (`VITE_API_BASE_URL=/v1`).
- **Q2 — Dịch vụ đóng gói:** 4 dịch vụ lõi đã hoàn thiện gồm `postgres` (16-alpine), `api` (NestJS, tự chạy `prisma migrate deploy` khi khởi động), `web` (Cổng chính + Nginx proxy `/v1`), và `verifier-web` (Web xác thực độc lập, không phụ thuộc API). Chưa bao gồm Redis/Worker của `T-008`.
- **Q3 — Chế độ Blockchain:** Hỗ trợ `ISSUANCE_MODE=offchain|mock|evm` qua `.env` (file mẫu mặc định hướng tới Base Sepolia `84532` / EVM RPC ngoài), kèm profile tùy chọn `--profile local-evm` (`anvil` + `contract-deployer` dùng image Foundry để demo on-chain khép kín không cần `forge` trên máy host).
- **Q4 — Production Hardening Backend API:**
  1. Tắt Swagger `/docs` mặc định khi `NODE_ENV=production` (hỗ trợ `ENABLE_SWAGGER=true|false` để ghi đè), cập nhật tiêu đề/mô tả Swagger chuẩn hóa.
  2. Bổ sung `AUTH_COOKIE_SAME_SITE` (`lax` | `strict` | `none`, bắt buộc `NODE_ENV=production` khi chọn `none`) và `TRUST_PROXY` (`false` | `true` | positive integer).
  3. Bật `enableShutdownHooks()`, lắng nghe `0.0.0.0`, và dùng `/v1/health` làm Docker `HEALTHCHECK`.
- **Q5 — Phạm vi:** Chỉ thực hiện trong `project/` cùng hồ sơ task `T-043` trong `harness/`; không thêm GitHub Actions CI, không dọn file root ngoài phạm vi, không commit/push Git.
- **Q6 — Bố trí cổng & mạng:** Mở 2 cổng host cấu hình được (`WEB_PORT=8080`, `VERIFIER_PORT=8081`), giữ `postgres` và `api` trong internal Docker network (không expose ra host), không gắn sẵn TLS trong Compose.
- **Q7 — Khởi tạo dữ liệu:** `api` tự động chạy `prisma migrate deploy` khi boot, **không** tự động seed dữ liệu mẫu (`--demo`) khi khởi động container; tài liệu hóa lệnh chạy tay tạo `SYSTEM_ADMIN` và lệnh `--demo`.

## Tiêu chí chấp nhận

1. `project/apps/api` đạt `format:check`, `lint`, `typecheck`, `test` (gồm unit tests mới cho `env.schema` và `auth-cookie`) và `build`.
2. `project/apps/web` đạt `validate-web.mjs` + `build`; `project/apps/verifier-web` đạt `build`.
3. `docker compose --env-file project/infra/.env.example -f project/infra/docker-compose.prod.yml --profile local-evm config --quiet` hợp lệ.
4. Build và smoke-test container sống thành công: `postgres`, `api`, `web`, `verifier-web`, `anvil` đạt `healthy`, `contract-deployer` deploy thành công `CertChainRegistry`, `GET /v1/health` trả `200`, `GET /docs` trả `404` ở production, seed thủ công và đăng nhập cookie `HttpOnly` hoạt động qua Nginx.
5. `project/docs/DEPLOYMENT.md` đầy đủ hướng dẫn, được liên kết từ `project/README.md` và `project/docs/PLAYBOOK.md`; `harness/context/current-state.md` cập nhật trạng thái `T-043`; toàn bộ harness gates (`doctor`, `scope`, `secrets`, `quality`, `commands`, `event_log`, `evidence`) đạt.
