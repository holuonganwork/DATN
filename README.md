# CertChain — Hệ thống Phát hành và Xác thực Chứng chỉ Đào tạo Tích hợp Blockchain EVM

Mã nguồn sản phẩm đầy đủ của đồ án tốt nghiệp nằm trong thư mục `project/`.

## Hướng dẫn nhanh (Quickstart Local & Docker)

```powershell
# 1. Cài đặt phụ thuộc monorepo
Set-Location f:\DATN\project
npm.cmd install

# 2. Khởi chạy PostgreSQL 16 (5433) + Redis 7 (6379) & chuẩn hóa DB + Seed mẫu (--demo)
Set-Location f:\DATN\project\infra
docker compose up -d postgres redis
Set-Location f:\DATN\project\apps\api
npm.cmd run db:generate
npm.cmd run db:migrate
node dist/prisma/seed.js --demo

# 3. Chạy kịch bản Demo 13 bước tự động (Anvil + API + Worker + CLI + 1.000 học viên)
Set-Location f:\DATN\project
node scripts/run-demo-13-steps.mjs

# 4. Chạy ma trận xác thực 17 kịch bản và Benchmark A/B/C
node tests/verification-matrix.mjs
node benchmarks/run-benchmarks.mjs
node benchmarks/generate-charts.mjs
```

## Tài liệu kỹ thuật & Bàn giao

- Báo cáo hoàn chỉnh Đồ án Tốt nghiệp: [`docs/THESIS_REPORT.md`](docs/THESIS_REPORT.md)
- Đề cương Slide bảo vệ Đồ án: [`docs/SLIDE_DECK.md`](docs/SLIDE_DECK.md)
- Báo cáo Kiểm thử & Ma trận 17 ca: [`docs/TEST_REPORT.md`](docs/TEST_REPORT.md)
- Báo cáo Benchmark 3 phương án A/B/C & Biểu đồ SVG: [`docs/BENCHMARK_REPORT.md`](docs/BENCHMARK_REPORT.md)
- Playbook vận hành & kỹ thuật toàn diện: [`docs/PLAYBOOK.md`](docs/PLAYBOOK.md)
- Bộ sơ đồ kiến trúc, dữ liệu & quy trình (Mermaid): [`docs/DIAGRAMS.md`](docs/DIAGRAMS.md)
- Bộ sơ đồ hệ thống Draw.io XML đa trang (10 tab, tự vẽ từ mã nguồn): [`docs/diagrams/certchain-system-diagrams.drawio`](docs/diagrams/certchain-system-diagrams.drawio)
- Hướng dẫn đóng gói & triển khai Docker Compose: [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)
- Worker/Indexer & cơ chế phục hồi checkpoint: [`docs/worker-indexer.md`](docs/worker-indexer.md)
- Verifier độc lập (SDK / CLI / Static Web): [`docs/independent-verifier.md`](docs/independent-verifier.md)
- Yêu cầu sản phẩm & Use cases MVP: [`docs/requirements.md`](docs/requirements.md) · [`docs/use-cases.md`](docs/use-cases.md)
- Kiến trúc, Dữ liệu & API Contract: [`docs/architecture.md`](docs/architecture.md) · [`docs/data-model.md`](docs/data-model.md) · [`docs/api-contract.md`](docs/api-contract.md)
- Thuật ngữ & Quyết định kiến trúc (ADR / Decisions): [`docs/glossary.md`](docs/glossary.md) · [`docs/adr/`](docs/adr/) · [`docs/decisions/`](docs/decisions/)
- Tài liệu từng ứng dụng: [`apps/api/README.md`](apps/api/README.md) · [`apps/web/README.md`](apps/web/README.md)
- Quy trình kiểm soát harness & Rules: [`../harness/`](../harness/) · [`AGENTS.md`](AGENTS.md)
