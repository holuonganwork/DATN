# Báo cáo Đồ án Tốt nghiệp — Hệ thống Phát hành và Xác thực Chứng chỉ Đào tạo Tích hợp Blockchain (CertChain)

**Đề tài:** Thiết kế và xây dựng hệ thống phát hành, quản lý, thu hồi và xác thực chứng chỉ đào tạo tích hợp Blockchain EVM (`CertChain`).

---

## Tóm tắt Điều hành (Executive Summary)

**CertChain** giải quyết bài toán giả mạo chứng chỉ đào tạo và sự phụ thuộc vào máy chủ đơn lẻ của cơ sở cấp bằng mà vẫn bảo vệ quyền riêng tư dữ liệu cá nhân (PII) và tối ưu chi phí giao dịch trên chuỗi. Hệ thống kết hợp **lưu trữ dữ liệu ngoài chuỗi (PostgreSQL + Private Object Storage)** với **neo bằng chứng mật mã theo lô trên Smart Contract EVM (`CertChainRegistry.sol`)** thông qua chuẩn chuẩn hóa JSON **JCS (RFC 8785)**, hàm băm **Keccak-256**, cây **OpenZeppelin StandardMerkleTree**, và mã băm tệp PDF **SHA-256**.

Kết quả thực nghiệm định lượng trên mạng cục bộ Anvil (`chainId: 31337`, `Solc 0.8.28`):
- **Tiết kiệm chi phí Gas:** Phương án gom lô Merkle (`Option C`) chỉ tiêu tốn **`1` giao dịch duy nhất** khi phát hành cả lô (`146,285` gas ở $N=1{,}000$; `146,297` gas ở $N=10{,}000$), tương đương **`14.63` gas/chứng chỉ** tại $N=10{,}000$ — giảm **`7,819.16×`** so với cách ghi từng chứng chỉ on-chain (`Option B`: `1,143,920,000` gas ngoại suy từ `114,392` gas/chứng chỉ đo trực tiếp ở $N=1{,}000$).
- **Độ chính xác xác thực 100%:** Vượt qua **`17/17`** kịch bản kiểm thử đúng/sai (`falseAccepts = 0`, `falsePassOnUnavailable = 0`), phát hiện chính xác cả sửa đổi trường JSON lẫn **sửa 1 byte tệp PDF**, giữ nguyên trạng thái `REVOKED` / `VALID` độc lập cho từng chứng chỉ trong cùng lô, và trả `INCOMPLETE` (CLI exit code `2`) khi RPC ngắt kết nối.
- **Xác minh không cần Backend API & Phục hồi sự cố:** Bên kiểm định dùng `@certchain/verifier-sdk`, `@certchain/verifier-cli` hoặc `apps/verifier-web` xác minh trực tiếp qua EVM RPC khi Backend API tắt hoàn toàn (`p50 = 7.35 ms`, `p95 = 9.78 ms` ở $N=10{,}000$). Worker độc lập `@certchain/chain-worker` (Redis/BullMQ + `indexer_checkpoints`) phục hồi đọc bù event sau restart với **`0` sự kiện trùng lặp**.

---

## 1. Đặt vấn đề, Mục tiêu & Giới hạn Hệ thống

### 1.1. Bối cảnh và Bài toán Lõi

Chứng chỉ đào tạo dạng PDF thông thường đối mặt ba vấn đề cốt lõi:
1. **Dễ bị chỉnh sửa / làm giả:** Thay đổi họ tên, điểm số hoặc con dấu hình ảnh trên tệp PDF khó bị phát hiện bằng mắt thường.
2. **Phụ thuộc máy chủ tập trung (Single Point of Trust / Failure):** Khi chỉ kiểm tra qua Cổng tra cứu của đơn vị phát hành, nếu API hoặc CSDL gặp sự cố/ngừng hoạt động, nhà tuyển dụng không thể xác thực độc lập.
3. **Mâu thuẫn riêng tư và chi phí nếu lưu toàn phần lên Blockchain:** Lưu họ tên học viên, điểm chi tiết hay bytes PDF trực tiếp lên blockchain công khai vừa vi phạm bảo vệ dữ liệu cá nhân (bất biến công khai vĩnh viễn), vừa gây bùng nổ chi phí gas $O(N)$ giao dịch.

### 1.2. Phạm vi & Ranh giới Ngoài Blockchain

| Dữ liệu / Thành phần | Nơi lưu trữ | Ghi chú thiết kế |
|---|---|---|
| Hồ sơ học viên (`learners`), khóa học (`courses`), tài khoản (`users`) | PostgreSQL 16 (off-chain) | Áp dụng RBAC & cô lập theo `organizationId` / `learnerId`. |
| Bản in PDF chứng chỉ & gói JSON (`package.json`) | Private Object Storage (`LocalPrivateObjectStore` / `S3ObjectStore`) | Kiểm soát truy cập chặt; không chứa `txHash` trong payload băm. |
| Thông tin neo lô (`merkleRoot`, `issuerId`, `batchId`), địa chỉ ví `AUTHORIZED`, trạng thái `revokedAt` theo `leaf` | Smart Contract `CertChainRegistry.sol` (on-chain) | **Zero PII / Zero PDF bytes / Zero secret** trên chuỗi. |

### 1.3. Giới hạn Nghiệp vụ & Kỹ thuật (Cần nêu rõ khi đánh giá)

1. **Không chứng minh danh tính sinh trắc học người cầm chứng chỉ hay chất lượng đào tạo:** Hệ thống chỉ chứng minh bằng toán học rằng tổ chức phát hành có ví EVM hợp lệ đã ký cam kết dữ liệu đó tại thời điểm neo lô và chưa thu hồi chứng chỉ đó. CertChain không thay thế KYC trực tiếp người cầm file hay kiểm định chất lượng giảng dạy.
2. **Ngoài phạm vi MVP (`T-001`):** Chia sẻ liên kết có thời hạn (`UC-11`), ví đa chữ ký (multi-sig), xác thực qua W3C Verifiable Credentials JWT/LD-Proof đầy đủ, và đa chuỗi cùng lúc chưa nằm trong phiên bản hiện tại.
3. **Môi trường đo kiểm blockchain:** Các benchmark và E2E live được thực thi trên Anvil (`31337`) để đạt tính tái lập $100\%$; địa chỉ và manifest mạng testnet `Base Sepolia (84532)` đã chuẩn bị sẵn tại [`networks.json`](../contracts/deployments/networks.json) nhưng không broadcast tự động để tránh lưu private key thật trong repository.

---

## 2. Kiến trúc Tổng thể & Phân chia On-chain / Off-chain

```mermaid
flowchart LR
  subgraph Users["Người dùng & Tác nhân"]
    ADMIN["System Admin / Issuer<br/>(apps/web :8080)"]
    WALLET["EIP-1193 Wallet<br/>(window.ethereum)"]
    HOLDER["Học viên (HOLDER)<br/>(/console/my-credentials)"]
    VERIFIER["Nhà tuyển dụng / Công khai<br/>(verifier-web :8081 / CLI)"]
  end

  subgraph Core["Thư viện Lõi & Xác minh"]
    CC["@certchain/credential-core<br/>(NFC + JCS + Keccak-256 + Merkle + SHA-256)"]
    PDF["@certchain/pdf<br/>(fontkit CIDFont UTF-8 + Vector QR)"]
    VSDK["@certchain/verifier-sdk<br/>(11-step verifier)"]
    BG["@certchain/blockchain<br/>(EvmBlockchainGateway / Calldata)"]
  end

  subgraph OffChain["Hạ tầng Off-chain"]
    API["NestJS API (/v1, /v1/metrics)"]
    PG[("PostgreSQL 16<br/>(App Data + Checkpoints)")]
    OBJ[("Private Object Storage<br/>(.pdf / .json)")]
    REDIS[("Redis 7<br/>(BullMQ Queues)")]
    WORKER["Chain Worker / Indexer<br/>(:3001 /health & /metrics)"]
  end

  subgraph EVM["Blockchain EVM (Anvil 31337 / Base Sepolia)"]
    RPC["EVM JSON-RPC"]
    SC["CertChainRegistry.sol"]
  end

  ADMIN --> WALLET
  ADMIN --> API
  HOLDER --> API
  API --> CC
  API --> PDF
  API --> PG
  API --> OBJ
  API --> REDIS
  REDIS --> WORKER
  WORKER --> PG
  WORKER --> BG
  BG --> RPC
  WALLET -->|Sign Tx| RPC
  RPC --> SC
  VERIFIER --> VSDK
  VSDK --> CC
  VSDK --> BG
```

### Nguyên tắc Thiết kế Cốt lõi

- **Modular Monolith + Tách Worker Độc lập:** API nghiệp vụ đặt trong `project/apps/api/` (SOLID, Dependency Inversion qua các port `IssuancePort`, `ObjectStoragePort`, `ChainJobQueue`, `Clock`, `IdGenerator`), tách tiến trình đồng bộ blockchain nặng/retry sang `project/workers/chain-worker/`.
- **Non-custodial Signing:** Máy chủ tuyệt đối không giữ private key của đơn vị đào tạo. API chuẩn bị transaction intent (`calldata`, `chainId`, `registryAddress`), trình duyệt gọi ví EIP-1193 ký giao dịch và gửi lại `txHash` qua `POST /v1/chain-submissions`.
- **Never Trust Raw `txHash`:** Backend chỉ chuyển `SUBMITTED` thành `CONFIRMED` sau khi đọc được receipt thành công (`status = 1`), khớp đúng địa chỉ contract/chainId và giải mã thành công event `BatchPublished` hoặc `CredentialRevoked`.

---

## 3. Đặc tả Mật mã: JCS, Keccak-256, Leaf & Merkle Proof

1. **Chuẩn hóa văn bản & Payload (`normalizePayload`):** Mọi chuỗi ký tự đều chuẩn hóa Unicode **NFC**, cắt khoảng trắng thừa và định dạng thời gian chuẩn RFC 3339 UTC (`YYYY-MM-DDTHH:mm:ssZ`), lưu vào 10 trường cố định của `CredentialPayload`: `(credentialId, issuerId, holder, courseId, courseName, result, issuedAt, expiresAt, nonce, pdfSha256)`.
2. **Mã băm tệp PDF (`computePdfSha256`):** Trước khi khóa cây Merkle tại `validate()` / `freeze()`, PDF được dựng tất định (chứa QR tới URL công khai không PII, không chứa `txHash`) và tính:
   $$d_{\text{pdf}} = \operatorname{SHA256}(\text{pdfBytes})$$
3. **Chuẩn hóa JSON RFC 8785 & Băm Payload (`computePayloadDigest`):** Sắp xếp khóa đệ quy theo chuẩn JSON Canonicalization Scheme (JCS) và băm Keccak-256 UTF-8 ([`digest.ts`](../packages/credential-core/src/digest.ts#L11-L14)):
   $$d_{\text{payload}} = \operatorname{Keccak256}\bigl(\operatorname{JCS}(\operatorname{NFC}(P))\bigr)$$
4. **Khóa Snapshot Lô (`computeInputDigest`):** Chống sai lệch dữ liệu giữa lúc duyệt (`approve`) và lúc đóng băng (`freeze`):
   $$d_{\text{input}} = \operatorname{Keccak256}\Bigl(\operatorname{JCS}\bigl(\operatorname{sort}(\{d_{\text{payload}}^{(1)}, \dots, d_{\text{payload}}^{(N)}\})\bigr)\Bigr)$$
5. **Tạo Leaf Double-Hash & Parity TypeScript ↔ Solidity:** Khớp 100% giữa `@openzeppelin/merkle-tree` (`["uint256", "address", "string", "string", "bytes32"]` tại [`merkle.ts`](../packages/credential-core/src/merkle.ts#L9-L37)) và hàm on-chain `computeLeaf` ([`CertChainRegistry.sol`](../contracts/src/CertChainRegistry.sol#L242-L253)):
   $$\text{leaf} = \operatorname{Keccak256}\Bigl(\operatorname{Keccak256}\bigl(\operatorname{abi.encode}(\text{chainId}, \text{registryAddress}, \text{issuerId}, \text{batchId}, d_{\text{payload}})\bigr)\Bigr)$$
6. **Cây Merkle Nhị phân Giao hoán (`StandardMerkleTree`):** Các nút cha kết hợp hai nút con bằng cách sắp xếp cặp hash tăng dần trước khi băm Keccak-256:
   $$H(a, b) = \operatorname{Keccak256}\bigl(\min(a, b) \,\|\, \max(a, b)\bigr)$$

---

## 4. Smart Contract `CertChainRegistry.sol` & Quyền Issuer

- **Kế thừa & Bảo mật:** Kế thừa `Ownable2Step` của OpenZeppelin tại [`CertChainRegistry.sol`](../contracts/src/CertChainRegistry.sol), tránh mất quyền sở hữu khi chuyển admin.
- **Quản trị Issuer & Bijection 1 Ví:**
  - `registerIssuer(issuerId, name)`: Tạo hồ sơ tổ chức ở trạng thái `ACTIVE`.
  - `authorizeIssuerWallet(issuerId, wallet)` & `revokeIssuerWallet(issuerId)`: Đảm bảo tại mỗi thời điểm, **1 tổ chức `ACTIVE` chỉ có tối đa 1 ví `AUTHORIZED`** và 1 địa chỉ ví không thể đồng thời thuộc 2 tổ chức (`_walletToIssuer`).
  - `setIssuerStatus(issuerId, newStatus)`: Khi chuyển `SUSPENDED` hay `REVOKED` (trạng thái cuối, bất khả đảo ngược), ví đang gắn tự động bị gỡ quyền phát hành/thu hồi mới.
- **Neo Lô & Thu hồi On-chain:**
  - `publishBatch(issuerId, batchId, merkleRoot)`: Yêu cầu tổ chức `ACTIVE` và caller là ví `AUTHORIZED`; `batchKey` chỉ được ghi **một lần duy nhất** (bất biến hoàn toàn, `BatchAlreadyExists`).
  - `revokeCredential(batchId, leaf, proof)`: Kiểm tra `MerkleProof.verifyCalldata(proof, batch.merkleRoot, leaf)` on-chain để đảm bảo chỉ chính chủ tổ chức đã phát hành lô mới thu hồi được đúng lá thuộc cây đó; lưu timestamp thu hồi `_revokedAt[batchKey][leaf] > 0` đơn điệu (không cho phép thu hồi lặp hoặc hủy thu hồi).

---

## 5. Vòng đời Lô, Xác thực Receipt/Event & Worker/Indexer Recovery

```mermaid
stateDiagram-v2
    [*] --> DRAFT
    DRAFT --> VALIDATED: validate() (Cấp code + Dựng PDF + Merkle Root)
    VALIDATED --> DRAFT: Sửa/Import/Upload PDF mới
    VALIDATED --> APPROVED: approve() (ISSUER_APPROVER)
    APPROVED --> FROZEN: freeze() (Kiểm tra inputDigest + Tạo Credential PREPARED)
    FROZEN --> PENDING_CHAIN: publish-intent (Tạo Tx AWAITING_SIGNATURE)
    PENDING_CHAIN --> CONFIRMED: Tx receipt = 1 & BatchPublished khớp root
    PENDING_CHAIN --> FAILED: Từ chối ký (4001) / Tx revert
    FAILED --> PENDING_CHAIN: Thử ký lại (Idempotency-Key mới)
```

### Cơ chế Chịu lỗi & Phục hồi Worker/Indexer (`workers/chain-worker`)

1. **Hàng đợi BullMQ + Redis:** Khi `POST /v1/chain-submissions` nhận tx ở trạng thái chưa hoàn tất (`SUBMITTED` hoặc `UNKNOWN` khi RPC nghẽn), API đẩy job idempotent `tx_<id>` (mang theo `correlationId`) vào hàng đợi `certchain-publish-tx` hoặc `certchain-revoke-tx`.
2. **Retry Backoff an toàn:** Nếu EVM RPC timeout hoặc trả lỗi, `ChainReconciler` tăng `retryCount`, giữ giao dịch ở `UNKNOWN` và nén vào cơ chế exponential backoff — **tuyệt đối không** đánh dấu nhầm `CONFIRMED`.
3. **Checkpoint Backfill & Chống trùng (`indexer_checkpoints`):** Khi worker khởi động lại hoặc nối lại mạng sau sự cố, vòng lặp `syncChainEvents` đọc mốc `(lastProcessedBlock, lastProcessedLogIndex)` từ `indexer_checkpoints`, quét bù log `BatchPublished` / `CredentialRevoked` theo từng chunk block, chèn vào `chain_events` với ràng buộc duy nhất **`UNIQUE(chainId, contractAddress, txHash, logIndex)`**, cập nhật trạng thái DB (`CONFIRMED` / `REVOKED`) và loại bỏ $100\%$ sự kiện trùng lặp khi replay.

---

## 6. Verifier Độc lập & Trạng thái Fail-Closed (`INCOMPLETE`)

Bên cạnh Cổng Xác thực công khai trên `apps/web` (`/verify/:code`), hệ thống cung cấp 3 công cụ **xác minh độc lập hoàn toàn** (không gửi request nào tới Backend API hay PostgreSQL):
- **Thư viện lõi:** `@certchain/verifier-sdk` ([`verify.ts`](../packages/verifier-sdk/src/verify.ts)) thực thi **11 bước tuần tự** (`json_structure`, `schema_limits`, `trusted_config`, `canonical_digest`, `leaf_recomputation`, `merkle_proof`, `on_chain_root`, `issuer_batch_match`, `expiry`, `revocation`, `pdf_sha256`).
- **Công cụ CLI:** `@certchain/verifier-cli` (`certchain-verify --package ... --pdf ... --rpc ... --chain-id ... --registry ...`) với mã thoát chuẩn tự động hóa CI/CD: `0` (`VALID`), `1` (`INVALID` / `REVOKED` / `EXPIRED`), `2` (`INCOMPLETE`), `3` (lỗi tham số/đọc file).
- **Web tĩnh độc lập:** `apps/verifier-web` (đóng gói Nginx Static SPA tại cổng `:8081`), kiểm tra trực tiếp trên trình duyệt người dùng kết hợp tính SHA-256 PDF cục bộ bằng Web Crypto API (`crypto.subtle.digest`).
- **Nguyên tắc Fail-closed:** Khi EVM RPC không phản hồi hoặc quá hạn, SDK/CLI chuyển các bước on-chain sang `UNAVAILABLE` và kết luận **`INCOMPLETE` (exit `2`)**; Backend API tương ứng trả **`VERIFICATION_INDETERMINATE`** — đảm bảo không bao giờ hợp thức hóa chứng chỉ khi thiếu dữ liệu trên chuỗi.

---

## 7. Sinh PDF Tất định, Private Storage & Cổng Học viên (`Role.HOLDER`)

- **Gói `@certchain/pdf`:** Thay vì parse lại font TTF lớn trên từng chứng chỉ, renderer cache bộ subset CIDFont Type0/CIDFontType2 + bảng `/ToUnicode` UTF-16BE của font `DejaVuSans` (Regular/Bold/Mono) và dựng QR bằng path vector nguyên thủy (`QRCode.create`). Kết quả: dựng **`1,000` tệp PDF tiếng Việt đầy đủ (~43 KB/tệp) trong ~4 giây** (đo trực tiếp `4.03s` trong unit test), byte-deterministic, chứa URL `/verify/CERT-...` không mang PII và không nhúng `txHash`.
- **Khóa bất biến trước `freeze()`:** `validate()` cấp phát `credentialCode` duy nhất và dựng PDF + `pdfSha256` trước khi hash payload vào cây Merkle; mọi nỗ lực upload/thay đổi PDF sau `FROZEN` bị chặn với HTTP `409 BATCH_NOT_MUTABLE`.
- **Private Object Storage & Phân quyền `Role.HOLDER`:** Lưu tệp trong `LocalPrivateObjectStore` (hoặc `S3ObjectStore` SigV4). Tài khoản `HOLDER` gắn chặt `learnerId`, chỉ truy cập `GET /v1/holder/credentials` và tải PDF/JSON của chính mình sau khi lô `CONFIRMED`; mọi truy cập chéo sang học viên khác hoặc route nhân sự bị chặn HTTP `403 FORBIDDEN`. Response PDF gắn header `Cache-Control: private, no-store` và `X-Content-Type-Options: nosniff`.

---

## 8. Tổng hợp Kết quả Kiểm thử & Benchmark Thực nghiệm (A / B / C)

Chi tiết đầy đủ nằm tại [`TEST_REPORT.md`](TEST_REPORT.md) và [`BENCHMARK_REPORT.md`](BENCHMARK_REPORT.md).

- **Kiểm thử toàn diện:** Foundry `4` suites / `16` tests (`256`-run fuzz + `2,048`-call invariant/suite); API `10` suites / `47` unit tests + `4` suites / `23` E2E tests; PDF `2/2`; Verifier SDK `14/14` & CLI `4/4`; Chain Worker `3/3` unit + live recovery E2E; Web Playwright `2/2` E2E; và **Ma trận 17 ca âm/dương đạt `17/17` (`falseAccepts = 0`)**.
- **So sánh Ba Phương án (`1 → 10,000` chứng chỉ trên Anvil `31337`, `Solc 0.8.28`):**

| Quy mô ($N$) | Opt B Gas Total (`PerCredentialRegistry`) | Opt C Gas Total (`CertChainRegistry`) | Opt C Gas / Cert | Mức giảm Gas (B/C) | Opt C Verify SDK+RPC (p50 / p95) | Opt C Package JSON |
|---:|---:|---:|---:|---:|---:|---:|
| **1** | `114,383` | `146,249` | `146,249.00` | `0.78×` | `7.75 / 9.67 ms` | `685 B` (`proof=0`) |
| **10** | `1,143,914` | `146,261` | `14,626.10` | `7.82×` | `6.84 / 9.63 ms` | `894 B` (`proof=3`) |
| **100** | `11,439,176` | `146,273` | `1,462.73` | `78.20×` | `7.33 / 11.17 ms` | `1,173 B` (`proof=7`) |
| **1,000** | `114,392,000` | `146,285` | `146.29` | `781.98×` | `7.62 / 16.28 ms` | `1,383 B` (`proof=10`) |
| **10,000** | `1,143,920,000` *(ngoại suy từ $N=1{,}000$)* | **`146,297`** | **`14.63`** | **`7,819.16×`** | `7.35 / 9.78 ms` | `1,593 B` (`proof=13`) |

---

## 9. Kịch bản Demo 13 Bước & Đóng gói Sản phẩm

Kịch bản [`project/scripts/run-demo-13-steps.mjs`](../scripts/run-demo-13-steps.mjs) đã thực thi tự động `13/13` bước liên hoàn trên tiến trình sống (`Anvil 31337` + `PostgreSQL` + `Redis` + `API` + `Chain Worker` + `Verifier CLI`, log tại [`demo-13-steps-report.json`](../benchmarks/results/demo-13-steps-report.json)):
1. Đăng ký đơn vị A & ủy quyền ví on-chain → 2. Tạo khóa học → 3. Nhập CSV **1.000 học viên** → 4. `validate` sinh 1.000 PDF thật + `merkleRoot` (`10,516 ms`), `approve`, `freeze` → 5. Issuer ký `publishBatch` → 6. Xác nhận `CONFIRMED` → 7. Học viên `HOLDER` đăng nhập tải JSON + PDF → 8. Verifier xác nhận `VALID` / `pdf_sha256: PASS` → 9. Giả mạo tên trong JSON & sửa 1 byte PDF đều bị bắt `INVALID` → 10. Thu hồi `cred_1` on-chain → 11. `cred_1` thành `REVOKED`, `cred_2` vẫn `VALID` → 12. **Tắt API**, chạy `certchain-verify` trực tiếp qua Anvil RPC (exit `0`, `1`, `1`) → 13. Dừng & khởi động lại Worker hai lần để xác nhận đọc bù `cred_3 = REVOKED` với **`5` event duy nhất và `0` trùng lặp**.

Toàn bộ stack đóng gói production (`postgres`, `redis`, `anvil`, `contract-deployer`, `api`, `worker`, `web`, `verifier-web`) được cấu hình trong [`docker-compose.prod.yml`](../infra/docker-compose.prod.yml).

---

## 10. Hướng Phát triển Ngoài Phạm vi MVP

1. **Chia sẻ liên kết có thời hạn (`UC-11`):** Sinh token chia sẻ phạm vi chỉ đọc, thu hồi chủ động hoặc tự hết hạn trước khi cho bên ngoài tra cứu.
2. **Triển khai L2 Public / Base Sepolia & EIP-4337 / Multi-sig:** Hỗ trợ ví tổ chức đa chữ ký (Safe) cho vai trò `ISSUER_APPROVER` khi vận hành thực tế trên Ethereum L2 chi phí thấp.
3. **Tương thích chuẩn mở W3C Verifiable Credentials & OpenID4VC:** Ánh xạ `CredentialPayload` sang VC Data Model 2.0 / SD-JWT cho phép tích hợp ví định danh số di động.
4. **Cung cấp Dashboard Grafana & Alerting:** Mở rộng cấu hình [`prometheus.yml`](../infra/prometheus.yml) kết hợp cảnh báo tỷ lệ lỗi RPC hoặc tồn đọng hàng đợi BullMQ.
