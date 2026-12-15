# Hướng dẫn Đóng gói & Triển khai Production (Docker Compose)

Tài liệu này mô tả cách đóng gói, cấu hình và vận hành **CertChain** bằng Docker Compose (`project/infra/docker-compose.prod.yml`) cho máy chủ tự vận hành (VPS / server) hoặc môi trường demo on-chain khép kín.

---

## 1. Kiến trúc Triển khai

```mermaid
flowchart LR
  USER["Trình duyệt người dùng<br/>& Ví EIP-1193"] -->|"HTTP/HTTPS :WEB_PORT (8080)"| WEB["web (Nginx + React SPA)"]
  USER -->|"HTTP/HTTPS :VERIFIER_PORT (8081)"| VWEB["verifier-web (Nginx Static SPA)"]
  WEB -->|"/v1/* reverse proxy"| API["api (NestJS :3000)"]
  API -->|"Internal network :5432"| PG[("postgres (PostgreSQL 16)")]
  API -->|"JSON-RPC"| RPC["EVM RPC<br/>(Base Sepolia / Anvil)"]
  VWEB -->|"Direct JSON-RPC (no API)"| RPC
```

### Danh sách dịch vụ

| Dịch vụ | Vai trò | Cổng host | Phụ thuộc |
| --- | --- | --- | --- |
| `postgres` | Cơ sở dữ liệu PostgreSQL 16 (volume `certchain_prod_pgdata`) | Không mở ra host | — |
| `redis` | Hàng đợi Redis 7 cho BullMQ (`certchain_prod_redis`) | Không mở ra host | — |
| `api` | NestJS Business API (`NODE_ENV=production`), chạy `prisma migrate deploy` khi boot, lưu PDF vào `certchain_prod_storage`, xuất `/v1/metrics` | Không mở ra host | `postgres`, `redis` |
| `worker` | Worker/Indexer `@certchain/chain-worker` đồng bộ sự kiện & `/health`, `/metrics` (`:3001`) | Không mở ra host | `postgres`, `redis`, `api` |
| `web` | Cổng Web chính + Nginx reverse proxy `/v1/*` về `api` cùng 1 origin | `WEB_PORT` (mặc định `8080`) | `api` (healthy) |
| `verifier-web` | Web xác thực độc lập (Static SPA), xác minh trực tiếp qua EVM RPC | `VERIFIER_PORT` (mặc định `8081`) | Không phụ thuộc `api` |
| `anvil` *(profile `local-evm`)* | Node EVM cục bộ (`chainId: 31337`) phục vụ demo khép kín | `127.0.0.1:8545` | — |
| `contract-deployer` *(profile `local-evm`)* | Tự biên dịch & deploy `CertChainRegistry` lên `anvil` khi chưa có bytecode | — (one-shot) | `anvil` (healthy) |

> [!NOTE]
> Toàn bộ 8 thành phần (`postgres`, `redis`, `api`, `worker`, `web`, `verifier-web`, và `anvil`/`contract-deployer` khi bật profile `local-evm`) cùng Prometheus config (`project/infra/prometheus.yml`) đã tích hợp hoàn chỉnh trong `docker-compose.prod.yml`.

---

## 2. Yêu cầu trước khi triển khai

- Docker Engine `>= 24` và Docker Compose v2 (`docker compose version`).
- Nếu chạy chế độ `ISSUANCE_MODE=evm` trên mạng testnet/public (ví dụ Base Sepolia `84532`):
  - Smart contract [`CertChainRegistry.sol`](../contracts/src/CertChainRegistry.sol) đã được deploy lên mạng đích và có địa chỉ `ANCHOR_REGISTRY_ADDRESS` hợp lệ (không phải zero address).
  - Có `EVM_RPC_URL` ổn định.

---

## 3. Triển khai Production / Testnet (Base Sepolia `84532`)

### Bước 1: Tạo file cấu hình `.env`

```powershell
Set-Location f:\DATN\project\infra
Copy-Item .env.example .env
```

Mở `project/infra/.env` và thay toàn bộ giá trị placeholder:

- `POSTGRES_PASSWORD`: mật khẩu mạnh cho PostgreSQL, đồng bộ lại trong `DATABASE_URL`.
- `JWT_SIGNING_KEY`: chuỗi ngẫu nhiên tối thiểu 32 ký tự.
- `WEB_ORIGIN`: URL gốc truy cập Web Portal (ví dụ `https://cert.example.edu.vn` hoặc `http://localhost:8080`).
- `ANCHOR_CHAIN_ID`, `ANCHOR_REGISTRY_ADDRESS`, `EVM_RPC_URL`, `VITE_BLOCK_EXPLORER_URL`: khớp với mạng EVM đã deploy contract (hoặc đặt `ISSUANCE_MODE=offchain` nếu chỉ chạy nghiệp vụ ngoài chuỗi).
- `SEED_ADMIN_PASS`: mật khẩu cho tài khoản `SYSTEM_ADMIN` ban đầu khi chạy lệnh seed thủ công.

> [!IMPORTANT]
> Tuyệt đối không commit `project/infra/.env` lên Git.

### Bước 2: Build và khởi chạy stack

```powershell
Set-Location f:\DATN\project\infra
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml ps
```

Đợi tất cả dịch vụ `postgres`, `api`, `web`, `verifier-web` chuyển sang trạng thái `healthy`. Container `api` tự động chạy `prisma migrate deploy` trước khi nhận traffic.

### Bước 3: Kiểm tra nhanh sức khỏe hệ thống

```powershell
Invoke-RestMethod http://localhost:8080/v1/health
```

Kết quả mong đợi: `{"status":"ok","database":"up","mode":"EVM"}` (hoặc `OFF_CHAIN` / `MOCK` tùy `ISSUANCE_MODE`). Ở chế độ `NODE_ENV=production`, Swagger `/docs` mặc định bị tắt (`HTTP 404`) trừ khi đặt `ENABLE_SWAGGER=true`.

### Bước 4: Khởi tạo tài khoản quản trị (Thủ công — không tự seed khi boot)

Theo chính sách an toàn production, container `api` **không** tự động seed dữ liệu mẫu (`--demo`) khi khởi động. Chạy một trong hai lệnh sau tùy môi trường:

```powershell
# Production: chỉ tạo/cập nhật duy nhất tài khoản SYSTEM_ADMIN (admin@certchain.local)
docker compose -f docker-compose.prod.yml exec api node /app/apps/api/dist/prisma/seed.js

# Hoặc môi trường Staging/Demo: tạo thêm tổ chức mẫu BKHN-ACADEMY và 3 tài khoản nghiệp vụ mẫu
docker compose -f docker-compose.prod.yml exec api node /app/apps/api/dist/prisma/seed.js --demo
```

---

## 4. Chế độ Demo EVM Khép kín (`--profile local-evm`)

Nếu muốn chạy thử trọn bộ luồng on-chain mà không cần cài Foundry trên máy host và không cần RPC ngoài:

1. Trong `project/infra/.env`, chỉnh 4 biến sau:
   ```text
   ISSUANCE_MODE=evm
   ANCHOR_CHAIN_ID=31337
   ANCHOR_REGISTRY_ADDRESS=0x5fbdb2315678afecb367f032d93f642f64180aa3
   EVM_RPC_URL=http://anvil:8545
   VITE_BLOCK_EXPLORER_URL=
   ```
2. Khởi chạy kèm profile `local-evm`:
   ```powershell
   Set-Location f:\DATN\project\infra
   docker compose -f docker-compose.prod.yml --profile local-evm up -d --build
   ```
3. Đợi container `contract-deployer` hoàn tất (`Exited (0)`), sau đó seed dữ liệu demo nếu cần:
   ```powershell
   docker compose -f docker-compose.prod.yml logs contract-deployer
   docker compose -f docker-compose.prod.yml exec api node /app/apps/api/dist/prisma/seed.js --demo
   ```
4. Khi kết nối ví MetaMask hoặc dùng `verifier-web` tại `http://localhost:8081`, cấu hình RPC trình duyệt trỏ tới `http://127.0.0.1:8545` (Chain ID `31337`).

---

## 5. Cấu hình Reverse Proxy, HTTPS & Biến Hardening API

| Biến môi trường | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `ENABLE_SWAGGER` | tự động (`false` ở `production`) | Đặt `true` nếu cần mở lại `/docs` trên staging. |
| `TRUST_PROXY` | `false` (`1` trong Compose mẫu) | Bật `1` (1 hop) hoặc `true` khi chạy sau Nginx / Cloudflare để đọc đúng IP client và `X-Forwarded-Proto`. |
| `AUTH_COOKIE_SAME_SITE` | `lax` | Dùng `lax` khi `web` và `/v1` đi chung origin qua Nginx; chỉ đặt `none` khi tách domain trên HTTPS (`NODE_ENV=production`). |
| `WEB_PORT` / `VERIFIER_PORT` | `8080` / `8081` | Cổng host mở ra cho `web` và `verifier-web`. |

Khi triển khai lên VPS có domain thật, đặt Nginx/Caddy/Cloudflare TLS phía trước `127.0.0.1:8080` và `127.0.0.1:8081`, cập nhật `WEB_ORIGIN=https://your-domain` và giữ `TRUST_PROXY=1`.

---

## 6. Vận hành, Sao lưu & Nâng cấp

- **Xem log:** `docker compose -f docker-compose.prod.yml logs -f api web`
- **Sao lưu PostgreSQL:**
  ```powershell
  docker compose -f docker-compose.prod.yml exec -T postgres pg_dump -U certuser certchain_prod > certchain_backup.sql
  ```
- **Khôi phục PostgreSQL:**
  ```powershell
  Get-Content .\certchain_backup.sql | docker compose -f docker-compose.prod.yml exec -T postgres psql -U certuser -d certchain_prod
  ```
- **Cập nhật phiên bản mới:**
  ```powershell
  docker compose -f docker-compose.prod.yml up -d --build
  ```
- **Dừng stack (giữ lại dữ liệu DB):**
  ```powershell
  docker compose -f docker-compose.prod.yml down
  ```
