# Quyết định 0001 — Ngăn xếp công nghệ

**Trạng thái:** Đã chốt (Cập nhật thực tế sau T-023 và T-033)

## Quyết định

- Frontend: React 18, Vite 8, TypeScript, React Router v6, CSS thuần theo `DESIGN.md` (điều chỉnh từ baseline Next.js/Tailwind ban đầu để giữ nhẹ và tách rõ ranh giới build; kết nối ví EVM bổ sung ở `T-006`).
- Backend: NestJS, TypeScript, PostgreSQL và Prisma.
- Blockchain: Solidity, OpenZeppelin Contracts, Foundry, Anvil và viem; Base Sepolia dùng cho bản demo nếu được chọn.
- Lõi chứng chỉ: JCS, Keccak-256, SHA-256 (PDF) và Merkle tree/proof tương thích giữa TypeScript và Solidity.
- Tác vụ nền: Redis và BullMQ cho worker/indexer.
- Kiểm thử và quan sát: Foundry (contract), Jest + Supertest (API), Playwright (Web E2E), k6 (benchmark), Pino, Prometheus, Grafana và Docker Compose khi cần.

## Lý do

Ngăn xếp này phù hợp với kiến trúc modular monolith, có thư viện hỗ trợ EVM và đủ khả năng kiểm thử end-to-end trong thời hạn đồ án 10 tuần.

## Ràng buộc

Quy tắc chuẩn hóa payload, hash và leaf phải được định nghĩa trong package dùng chung trước khi tích hợp contract.
