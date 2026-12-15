# Báo cáo Benchmark Định lượng — So sánh Ba Phương án (A / B / C)

Báo cáo này tổng hợp kết quả đo đạc thực nghiệm cho 3 phương án kiến trúc phát hành, thu hồi và xác thực chứng chỉ đào tạo trên cùng môi trường phần cứng và blockchain cục bộ (`Anvil EIP-1559 Chain ID 31337`). Toàn bộ dữ liệu thô được lưu tại [`benchmark-results.json`](../benchmarks/results/benchmark-results.json) và [`benchmark-results.csv`](../benchmarks/results/benchmark-results.csv).

---

## 1. Môi trường & Cấu hình Thử nghiệm

| Tham số | Giá trị thực tế |
|---|---|
| **Hệ điều hành** | `win32 10.0.26300 (x64)` |
| **CPU** | `Intel(R) Core(TM) i7-10510U CPU @ 1.80GHz` |
| **Node.js Runtime** | `v22.12.0` |
| **Foundry / Anvil** | `forge Version: 1.4.3-stable` |
| **Solidity Compiler** | `0.8.28+commit.7893614a` (`evm_version` mặc định của `foundry.toml`) |
| **EVM Network** | Anvil Local (`chainId: 31337`, `--gas-limit 30000000`) |
| **CertChainRegistry (Option C)** | `0x5fbdb2315678afecb367f032d93f642f64180aa3` |
| **PerCredentialRegistry (Option B)** | `0x8464135c8f25da09e49bc8782676a84730c318bc` |
| **Lệnh tái lập toàn bộ** | `node benchmarks/run-benchmarks.mjs && node benchmarks/generate-charts.mjs` |

---

## 2. Mô tả Ba Phương án So sánh

| Tiêu chí | Phương án A (Off-chain HMAC) | Phương án B (`PerCredentialRegistry.sol`) | Phương án C (`CertChainRegistry.sol` — Đồ án) |
|---|---|---|---|
| **Cơ chế cam kết** | JSON chuẩn hóa JCS RFC 8785 + HMAC-SHA256 | Ghi 1 giao dịch/chứng chỉ lên Smart Contract | Gom lô **StandardMerkleTree**, chỉ ghi 1 `merkleRoot` cho cả lô |
| **Độ phức tạp giao dịch phát hành** | $O(0)$ on-chain | $O(N)$ giao dịch on-chain | $O(1)$ giao dịch duy nhất bất kể $N$ |
| **Xác minh độc lập khi tắt API** | **Không** (phụ thuộc khóa/DB đơn vị cấp) | **Có** (qua EVM RPC `getCredential`) | **Có** (qua SDK/CLI/Web tĩnh + EVM RPC) |
| **Thu hồi chứng chỉ** | Cập nhật cờ trong DB tập trung | Gửi 1 giao dịch `revokeCredential(credHash)` | Gửi 1 giao dịch `revokeCredential(batchId, leaf, proof)` |

---

## 3. Kết quả Định lượng theo Kích thước Lô ($N = 1 \rightarrow 10{,}000$)

### 3.1. Chi phí Gas Phát hành & Thời gian Xử lý

| Kích thước lô ($N$) | Option A Issue (ms) | Option B Total Gas | Option B Gas / Cert | Option C Total Gas | Option C Gas / Cert | Tỉ lệ tiết kiệm Gas (B / C) | Option C Merkle + Tx (ms) | Chế độ đo Option B |
|---:|---:|---:|---:|---:|---:|---:|---:|---|
| **1** | `0.97` | `114,383` | `114,383.00` | `146,249` | `146,249.00` | `0.78×` (đơn lẻ) | `8.42 + 3.26 = 11.68` | `measured` (Anvil live) |
| **10** | `0.39` | `1,143,914` | `114,391.40` | `146,261` | `14,626.10` | `7.82×` | `15.10 + 5.85 = 20.95` | `measured` (Anvil live) |
| **100** | `2.29` | `11,439,176` | `114,391.76` | `146,273` | `1,462.73` | `78.20×` | `152.36 + 26.58 = 178.94` | `measured` (Anvil live) |
| **1,000** | `52.34` | `114,392,000` | `114,392.00` | `146,285` | `146.29` | `781.98×` | `2,465.78 + 33.12 = 2,498.90` | `measured` (Anvil live) |
| **10,000** | `211.32` | `1,143,920,000` | `114,392.00` | `146,297` | `14.63` | **`7,819.16×`** | `22,971.22 + 35.05 = 23,006.27` | `measured_per_tx_extrapolated` (từ $N=1{,}000$) |

> **Nhận xét:**
> - Với $N = 1$ đơn lẻ, Option C tốn thêm phần lưu chuỗi `issuerId`/`batchId` (`146,249` vs `114,383` gas). Từ $N \ge 2$ trở đi, Option C luôn rẻ hơn rõ rệt.
> - Tại $N = 1{,}000$, Option C giảm chi phí gas xuống còn **`146.29` gas/chứng chỉ** (tiết kiệm **781.98×**); tại $N = 10{,}000$ giảm còn **`14.63` gas/chứng chỉ** (tiết kiệm **7,819.16×**). Thời gian gửi giao dịch on-chain `publishBatch` giữ ổn định quanh `3.26–35.05 ms` thay vì tăng tuyến tính theo $10{,}000$ tx.

### 3.2. Độ trễ Xác minh (p50 / p95), Kích thước Proof & Gói JSON

| $N$ | Opt A p50 / p95 (ms) | Opt B p50 / p95 (ms) | Opt C SDK+RPC p50 / p95 (ms) | Opt C Proof Depth ($\lceil \log_2 N \rceil$) | Opt A JSON (bytes) | Opt B JSON (bytes) | Opt C Package JSON (bytes) |
|---:|---:|---:|---:|---:|---:|---:|---:|
| **1** | `0.05` / `0.08` | `1.05` / `1.54` | `7.75` / `9.67` | `0` | `470` | `450` | `685` |
| **10** | `0.03` / `0.04` | `0.91` / `2.81` | `6.84` / `9.63` | `3` | `472` | `452` | `894` |
| **100** | `0.04` / `0.07` | `0.86` / `2.02` | `7.33` / `11.17` | `7` | `474` | `454` | `1,173` |
| **1,000** | `0.04` / `0.05` | `1.11` / `1.58` | `7.62` / `16.28` | `10` | `476` | `456` | `1,383` |
| **10,000** | `0.02` / `0.04` | `0.90` / `1.97` | `7.35` / `9.78` | `13` | `478` | `458` | `1,593` |

> **Nhận xét:** Kích thước `CredentialPackage` của Option C chỉ tăng logarit $\mathcal{O}(\log_2 N)$ (`685 B → 1,593 B` tại 10.000 chứng chỉ, chưa tới `2.5%` giới hạn `64 KB`), còn độ trễ xác minh độc lập toàn phần qua `@certchain/verifier-sdk` giữ mức `~7.35 ms (p50)` và `9.63–16.28 ms (p95)` (gồm JCS + Keccak-256 + Merkle verification + 2 lượt đọc RPC `getBatch` & `isRevoked`).

### 3.3. Chi phí Thu hồi (Revocation) & Khả năng Phục hồi Worker

| Chỉ số | Kết quả đo thực tế |
|---|---|
| **Option A Revoke Gas** | `0` (cập nhật DB tập trung, không công khai minh bạch on-chain) |
| **Option B Revoke Gas (`PerCredentialRegistry`)** | `31,192` gas (`revokeCredential(bytes32)`) |
| **Option C Revoke Gas tại lô $N=1{,}000$** | `71,750` gas (`revokeCredential(batchId, leaf, proof)` với mảng `proof` 10 phần tử) |
| **Event Recovery Backfill (`eth_getLogs`)** | Quét `69` blocks, `9` events tìm thấy, `9` unique events, **`0` trùng lặp khi replay**, thời gian `1.75 ms` |
| **Độ chính xác xác minh (Ma trận 17 ca)** | `17/17` (`100%`), `falseAccepts = 0`, `falsePassOnUnavailable = 0` |

---

## 4. Biểu đồ So sánh (SVG)

- [`gas-total-comparison.svg`](../benchmarks/results/charts/gas-total-comparison.svg) — Tổng chi phí Gas phát hành (thang Log10): Option B vs Option C.
- [`gas-per-credential.svg`](../benchmarks/results/charts/gas-per-credential.svg) — Gas trung bình trên mỗi chứng chỉ ($\mathcal{O}(1)$ vs $\mathcal{O}(1/N)$).
- [`verify-latency-p95.svg`](../benchmarks/results/charts/verify-latency-p95.svg) — Độ trễ xác minh p95 (ms) giữa Option A, B và C.
- [`proof-and-package-size.svg`](../benchmarks/results/charts/proof-and-package-size.svg) — Kích thước gói JSON & nhánh Merkle theo $N$.

---

## 5. Giới hạn & Lưu ý Khi Diễn giải Kết quả

1. **Mạng đo cục bộ Anvil (`31337`):** Độ trễ RPC (~`1–16 ms`) phản ánh loopback HTTP trên localhost, chưa bao gồm độ trễ mạng công cộng hoặc tắc nghẽn mempool trên testnet/mainnet (`Base Sepolia`). Tuy nhiên **số gas EVM (`gasUsed`) là tất định** giữa Anvil và mạng EVM thật cùng compiler `0.8.28`.
2. **Ngoại suy Option B ở $N=10{,}000$:** Do phải gửi $10{,}000$ giao dịch tuần tự qua RPC, chỉ số Option B tại $N=10{,}000$ được nhân tuyến tính từ mức đo trực tiếp 1.000 tx trên Anvil (`114,392` gas/tx, gắn nhãn `measured_per_tx_extrapolated`), trong khi Option C được dựng cây Merkle 10.000 leaf và gửi giao dịch on-chain thật (`measured`).
3. **Đổi lấy sự phân mảnh proof:** Option C tiết kiệm tới ~`7,819×` gas phát hành và bỏ sự phụ thuộc API, đổi lại file `CredentialPackage` cần kèm mảng `proof.path` ($13 \times 32$ bytes tại $N=10{,}000$) và thao tác thu hồi cần truyền kèm `proof` (`71,750` gas so với `31,192` gas của Option B).
