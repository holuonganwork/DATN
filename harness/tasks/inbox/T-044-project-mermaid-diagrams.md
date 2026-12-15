# T-044: Bộ sơ đồ Mermaid kiến trúc, dữ liệu và quy trình hệ thống CertChain

## Mục tiêu

Xây dựng tài liệu `project/docs/DIAGRAMS.md` tổng hợp 10 sơ đồ Mermaid trọng tâm của dự án **CertChain** (bám sát 100% mã nguồn thực tế sau khi hoàn tất `T-001` → `T-043`), gắn liên kết vào `project/README.md`, hoàn tất quy trình kiểm soát qua harness, sau đó commit và push lên nhánh `Build-BE`.

## Quyết định đã chốt (GRILL)

- **Q1 (Vị trí & README):** Lưu toàn bộ sơ đồ vào `project/docs/DIAGRAMS.md` và gắn liên kết tham chiếu vào `project/README.md`.
- **Q2 (Bộ 10 sơ đồ Mermaid tiếng Việt):**
  1. Kiến trúc hệ thống tổng thể & Ranh giới tin cậy (`flowchart LR`).
  2. Bản đồ phụ thuộc Monorepo & Phân tách SOLID (`flowchart TB`).
  3. Mô hình dữ liệu quan hệ chi tiết — ERD 13 bảng (`erDiagram`).
  4. Biểu đồ Use Case & Ma trận phân quyền RBAC (`flowchart LR`).
  5. Luồng phát hành chứng chỉ theo lô E2E (`sequenceDiagram`).
  6. Luồng thu hồi 1 chiều & Cấp lại chứng chỉ (`sequenceDiagram`).
  7. Pipeline mật mã, Cây Merkle & Parity TypeScript ↔ Solidity (`flowchart TB`).
  8. Quy trình xác minh độc lập 11 bước & Cơ chế Fail-Closed (`flowchart TD`).
  9. Các máy trạng thái vòng đời — State Machines (`stateDiagram-v2`).
  10. Kiến trúc triển khai Docker Compose & Phục hồi Worker/Indexer (`flowchart LR` + `sequenceDiagram`).
- **Q3 (Git Commit & Push):** Sau khi hoàn tất `T-044` qua harness (`execute`, `quality_reviewed`, `validate`, `finalize --mark-done`), tách 2 commit theo Conventional Commits (`docs(diagrams): ...` và `chore(harness): ...`) rồi `git push origin Build-BE`.

## Allowed paths

- `project/docs/DIAGRAMS.md`
- `project/README.md`

## Acceptance criteria

1. `project/docs/DIAGRAMS.md` chứa đủ 10 mục sơ đồ Mermaid hợp lệ, phản ánh chính xác mã nguồn thực tế (`schema.prisma`, `CertChainRegistry.sol`, `packages/*`, `apps/*`, `workers/chain-worker`, `infra/docker-compose.prod.yml`), và mọi link tương đối đều tồn tại.
2. `project/README.md` có liên kết tới `docs/DIAGRAMS.md` và `harness/context/current-state.md` ghi nhận hoàn tất `T-044`.
3. `doctor`, `validate-secrets`, `git diff --check`, `quality_reviewed`, `validate`, `finalize --mark-done` đạt, sau đó `git commit` và `git push origin Build-BE` thành công.
