# T-042: Viết Engineering & Operations Playbook cho dự án CertChain

## Mục tiêu

Xây dựng tài liệu **Engineering & Operations Playbook** toàn diện cho sản phẩm CertChain tại `project/docs/PLAYBOOK.md`, gắn liên kết vào `project/README.md`, và hoàn tất trọn vòng đời task `T-042` qua harness.

## Quyết định đã chốt (GRILL)

- **Q1 (Phạm vi):** Engineering & Operations Playbook toàn diện cho sản phẩm trong `project/` (kiến trúc & ranh giới, đặc tả nghiệp vụ & mật mã, cài đặt & vận hành 3 chế độ `offchain`/`mock`/`evm`, runbook demo E2E kể cả tắt API xác minh độc lập, troubleshooting sự cố, danh mục lệnh kiểm thử/quality gates). Không trộn quy trình nội bộ `harness/` vào `project/docs/PLAYBOOK.md`.
- **Q2 (Lưu trữ & Harness):** Lưu tại `project/docs/PLAYBOOK.md`, gắn link từ `project/README.md`, cập nhật `harness/context/current-state.md` và hoàn tất `T-042` với đầy đủ validation/evidence.
- **Q3 (Hiện trạng vs Roadmap):** Bám sát 100% mã nguồn thực tế hiện có (`T-001` → `T-007`, `T-041`), tách riêng một mục ngắn cuối tài liệu đánh dấu rõ trạng thái *Planned / Chưa triển khai* cho `T-008` → `T-011`.
- **Q4 (Ngôn ngữ & Độ sâu):** Tiếng Việt kỹ thuật chuyên sâu, có sơ đồ Mermaid, công thức mật mã LaTeX (`$$...$$`), bảng RBAC & ma trận xác thực, dẫn chiếu đường dẫn tương đối + dòng code thực tế trong `project/`, và lệnh copy-paste chuẩn Windows PowerShell (kèm lưu ý ngắn cho bash).

## Allowed paths

- `project/docs/PLAYBOOK.md`
- `project/README.md`

## Acceptance criteria

1. `project/docs/PLAYBOOK.md` bao phủ đủ 11 phần cốt lõi, dẫn chiếu chính xác đường dẫn/line thực tế, không chứa secret thật hay quy trình nội bộ `harness/`.
2. `project/README.md` và `harness/context/current-state.md` được cập nhật đồng bộ.
3. `doctor`, `validate-secrets`, `git diff --check`, `quality_reviewed`, `validate` và `finalize --mark-done` đạt 100%.
