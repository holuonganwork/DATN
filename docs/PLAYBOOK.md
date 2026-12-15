# CertChain — Engineering & Operations Playbook

> **Phạm vi tài liệu:** Tài liệu kỹ thuật và vận hành chuẩn cho sản phẩm **CertChain** (Hệ thống phát hành, quản lý, thu hồi và xác thực chứng chỉ đào tạo tích hợp Blockchain EVM) trong thư mục `project/`. Toàn bộ kiến trúc, công thức mật mã, biến môi trường, API, lệnh chạy và quy trình xử lý sự cố dưới đây phản ánh **100% mã nguồn thực tế hiện có** (tính đến sau đợt tái cấu trúc SOLID `T-041`), kèm một mục tách biệt ở cuối cho các hạng mục lộ trình chưa triển khai.

---

## Mục lục

1. [Tổng quan, Bài toán lõi & Triết lý thiết kế](#1-tổng-quan-bài-toán-lõi--triết-lý-thiết-kế)
2. [Kiến trúc tổng thể & Ranh giới dữ liệu (On-chain vs Off-chain)](#2-kiến-trúc-tổng-thể--ranh-giới-dữ-liệu-on-chain-vs-off-chain)
3. [Đặc tả Mật mã & Tính toàn vẹn (Parity TypeScript ↔ Solidity)](#3-đặc-tả-mật-mã--tính-toàn-vẹn-parity-typescript--solidity)
4. [Vòng đời Nghiệp vụ & State Machines](#4-vòng-đời-nghiệp-vụ--state-machines)
5. [Phân quyền (RBAC), Xác thực phiên & Ma trận API / Routes](#5-phân-quyền-rbac-xác-thực-phiên--ma-trận-api--routes)
6. [Tham chiếu Smart Contract `CertChainRegistry.sol`](#6-tham-chiếu-smart-contract-certchainregistrysol)
7. [Hướng dẫn Cài đặt & Vận hành 3 Chế độ (`offchain` / `mock` / `evm`)](#7-hướng-dẫn-cài-đặt--vận-hành-3-chế-độ-offchain--mock--evm)
8. [Runbook Xác minh Độc lập & Ma trận Kết quả](#8-runbook-xác-minh-độc-lập--ma-trận-kết-quả)
9. [Runbook Demo End-to-End Thực chiến](#9-runbook-demo-end-to-end-thực-chiến)
10. [Troubleshooting & Incident Response Playbooks](#10-troubleshooting--incident-response-playbooks)
11. [Ma trận Kiểm thử, Quality Gates & Lộ trình còn lại](#11-ma-trận-kiểm-thử-quality-gates--lộ-trình-còn-lại)

> [!TIP]
> Để đóng gói và chạy toàn bộ hệ thống bằng Docker Compose (`postgres` + `api` + `web` Nginx proxy + `verifier-web` + profile `local-evm`), xem hướng dẫn chi tiết tại [`DEPLOYMENT.md`](DEPLOYMENT.md).

---

## 1. Tổng quan, Bài toán lõi & Triết lý thiết kế

### 1.1 Bài toán cốt lõi

Chứng chỉ đào tạo dạng PDF truyền thống dễ bị chỉnh sửa nội dung, làm giả con dấu hoặc tiếp tục sử dụng sau khi đơn vị đào tạo đã thu hồi. Nếu chỉ xác thực qua cơ sở dữ liệu tập trung của đơn vị phát hành, bên tuyển dụng phải tin cậy hoàn toàn vào một máy chủ đơn lẻ và không thể kiểm chứng nếu máy chủ đó ngừng hoạt động hoặc bị can thiệp. Ngược lại, nếu đưa toàn bộ thông tin cá nhân (PII) và file PDF lên blockchain công khai sẽ vi phạm quyền riêng tư và tốn chi phí gas lớn.

**CertChain** giải quyết bài toán trên bằng mô hình **Neo bằng chứng Merkle theo lô (Batch Merkle Anchor) kết hợp lưu trữ dữ liệu ngoài chuỗi (Off-chain Data + On-chain Proof)**:

- Dữ liệu cá nhân của học viên và nội dung chi tiết nằm ngoài blockchain (PostgreSQL).
- Blockchain EVM chỉ lưu dấu vết tối giản bất biến (`issuerId`, `batchId`, `merkleRoot`, `leaf`, timestamp thu hồi).
- Bất kỳ bên thứ ba nào giữ gói chứng chỉ JSON (`payload + anchor + proof`) đều có thể tự tính lại digest, kiểm tra Merkle proof và đối chiếu trạng thái on-chain trực tiếp qua EVM RPC mà **không cần gọi Backend API**.

### 1.2 Năm bất biến thiết kế (System Invariants)

| # | Bất biến | Cơ chế thực thi trong mã nguồn |
| --- | --- | --- |
| 1 | **Zero PII / Zero PDF on-chain** | `CertChainRegistry.sol` chỉ lưu/phát event chứa `issuerId`, `batchId`, `merkleRoot`, `leaf`, địa chỉ ví và timestamp ([`ICertChainRegistry.sol`](../contracts/src/ICertChainRegistry.sol#L17-L95)). |
| 2 | **Non-custodial signing** | Backend không giữ private key của issuer; Admin/Issuer ký giao dịch trực tiếp từ ví trình duyệt qua chuẩn EIP-1193 ([`wallet.ts`](../apps/web/src/services/wallet.ts#L96-L141)). |
| 3 | **Never trust raw `txHash`** | `ChainSubmissionsService` luôn lưu `SUBMITTED` trước, sau đó kiểm tra receipt thành công, `chainId`, `registryAddress` và event giải mã (`BatchPublished` / `CredentialRevoked`) trước khi chuyển `CONFIRMED` ([`chain-submissions.service.ts`](../apps/api/src/modules/blockchain/chain-submissions.service.ts#L161-L250)). |
| 4 | **Fail-closed verification** | Khi RPC lỗi hoặc timeout không đọc được trạng thái bắt buộc, verifier **tuyệt đối không** trả `VALID`: Backend trả `INDETERMINATE` ([`verification.service.ts`](../apps/api/src/modules/verification/verification.service.ts#L592-L636)); Independent SDK trả `INCOMPLETE` và CLI thoát mã `2` ([`verify.ts`](../packages/verifier-sdk/src/verify.ts#L633-L679), [`cli.ts`](../apps/verifier-cli/src/cli.ts#L29-L33)). |
| 5 | **Independent zero-API verifiability** | `@certchain/verifier-sdk`, `@certchain/verifier-cli` và `apps/verifier-web` xác minh độc lập bằng JSON package + `trust-config` + EVM RPC khi Backend API và PostgreSQL tắt hoàn toàn ([`independent-verifier.md`](independent-verifier.md)). |

### 1.3 Bản đồ Monorepo (`project/`)

| Thành phần | Đường dẫn | Vai trò chính |
| --- | --- | --- |
| Smart Contracts | `project/contracts/` | Hợp đồng Solidity `CertChainRegistry`, script Foundry deploy/seed Anvil, test parity/fuzz/invariant, ABI artifact |
| Credential Core | `project/packages/credential-core/` | Thư viện TypeScript thuần (chạy cả Node & trình duyệt): chuẩn hóa NFC, JCS RFC 8785, `keccak256`, `StandardMerkleTree`, SHA-256 PDF, mã `CERT-XXXX-XXXX` |
| Blockchain Adapter | `project/packages/blockchain/` | Interface gateway tách theo ISP (`BlockchainWalletReader`, `BlockchainStateReader`, `BlockchainTxVerifier`, `BlockchainEventReader`), calldata encoders/decoders, `EvmBlockchainGateway` (`viem`) và `MockBlockchainGateway` |
| PDF Renderer | `project/packages/pdf/` | Sinh PDF A4 Academic Azure tiếng Việt UTF-8 tất định bằng `fontkit` + `dejavu-fonts-ttf` + vector QR (`qrcode`), tính `pdfSha256` trước `freeze` |
| Verifier SDK | `project/packages/verifier-sdk/` | Động cơ xác minh độc lập 11 bước, schema kết quả chuẩn hóa, parser `trust-config` |
| Backend API | `project/apps/api/` | Modular Monolith NestJS + Prisma + PostgreSQL 16 (REST `/v1`, Swagger `/docs`, Prometheus `/v1/metrics`, Storage local/S3, Role `HOLDER`), hỗ trợ 3 chế độ `offchain` / `mock` / `evm` |
| Chain Worker | `project/workers/chain-worker/` | Process worker/indexer độc lập (BullMQ + Redis + checkpoint backfill `blockNumber + logIndex`), xuất `/health` và `/metrics` (`:3001`) |
| Web Portal | `project/apps/web/` | Ứng dụng React + Vite (Public Website + Console RBAC + Cổng Học viên `/console/my-credentials` + EIP-1193 Wallet Integration) |
| Verifier CLI | `project/apps/verifier-cli/` | Công cụ dòng lệnh `certchain-verify` không phụ thuộc Backend API |
| Standalone Verifier Web | `project/apps/verifier-web/` | Ứng dụng Vite + React tĩnh (tách ngoài root workspaces) xác minh trực tiếp qua EVM RPC trên trình duyệt |
| Benchmark & Scripts | `project/tests/`, `project/benchmarks/`, `project/scripts/` | Ma trận 17 ca (`tests/verification-matrix.mjs`), Benchmark A/B/C (`benchmarks/run-benchmarks.mjs`, biểu đồ SVG) và Demo 13 bước (`scripts/run-demo-13-steps.mjs`) |
| Infrastructure | `project/infra/` | `docker-compose.yml` (dev Postgres `5433` + Redis `6379`), `docker-compose.prod.yml` (full-stack + `--profile local-evm`), `prometheus.yml` |

---

## 2. Kiến trúc tổng thể & Ranh giới dữ liệu (On-chain vs Off-chain)

### 2.1 Sơ đồ kiến trúc hệ thống

```mermaid
flowchart LR
  subgraph Client["Kênh người dùng & Ví"]
    WEB["Issuer/Admin Web Portal<br/>(apps/web :5173)"]
    WALLET["EIP-1193 Browser Wallet<br/>(window.ethereum)"]
    CLI["Independent Verifier CLI<br/>(apps/verifier-cli)"]
    VWEB["Standalone Verifier Web<br/>(apps/verifier-web :5174)"]
  end

  subgraph Core["Thư viện dùng chung"]
    CC["@certchain/credential-core<br/>(NFC + JCS + Keccak-256 + Merkle)"]
    VSDK["@certchain/verifier-sdk<br/>(11-step verifier)"]
    BG["@certchain/blockchain<br/>(EVM / Mock Gateway + Calldata)"]
  end

  subgraph Backend["Backend Modular Monolith"]
    API["NestJS API :3000 (/v1, /docs)"]
    DB[("PostgreSQL 16 :5433<br/>certchain_dev / certchain_test")]
  end

  subgraph Chain["Mạng EVM"]
    RPC["EVM JSON-RPC<br/>(Anvil :8545 / Base Sepolia)"]
    SC["CertChainRegistry.sol"]
  end

  WEB -->|"HttpOnly Cookie / REST JSON"| API
  WEB <-->|"eth_sendTransaction"| WALLET
  WALLET -->|"Signed Tx"| RPC
  API --> DB
  API --> CC
  API --> BG
  BG -->|"Read State & Verify Receipt/Event"| RPC
  CLI --> VSDK
  VWEB --> VSDK
  VSDK --> CC
  VSDK --> BG
  RPC <--> SC
```

### 2.2 Phân tách trách nhiệm theo SOLID (cập nhật sau `T-041`)

1. **Interface Segregation (`@certchain/blockchain` — [`types.ts`](../packages/blockchain/src/types.ts#L50-L87)):**
   `BlockchainGateway` được chia nhỏ thành 3 interface chuyên biệt để consumer chỉ phụ thuộc đúng tập phương thức cần dùng:
   - `BlockchainWalletReader`: `isAuthorizedWallet(...)`, `getAuthorizedWallet(...)` — dùng bởi `OrganizationsService`, `BatchPublishService`, `CredentialsService`.
   - `BlockchainStateReader`: `getOnChainBatch(...)`, `isLeafRevoked(...)` — dùng bởi `VerificationService` và `@certchain/verifier-sdk`.
   - `BlockchainTxVerifier`: `verifyTransactionSubmission(...)` — dùng bởi `ChainSubmissionsService`.
2. **Single Responsibility ở Backend (`apps/api/src/modules/batches/`):**
   `BatchesService` đóng vai trò facade mỏng, ủy quyền sang `BatchEntriesService` (thêm/sửa/xóa/import dòng), `BatchLifecycleService` (`validate`, `approve`, `freeze`), `BatchPublishService` (`publish`, `publishIntent`), `batch.mapper.ts` và `batch.policy.ts`.
3. **Single Responsibility ở Frontend (`apps/web/src/hooks/`):**
   State và side-effects được tách khỏi `App.tsx` sang các custom hooks chuyên biệt (`useAuthSession`, `useWalletConnection`, `useChainActions`, v.v.).
4. **Dependency Inversion (`ID_GENERATOR_PORT` & `ISSUANCE_PORT`):**
   - Sinh ID qua `ID_GENERATOR_PORT` ([`credentials.service.ts`](../apps/api/src/modules/credentials/credentials.service.ts#L26)) và đồng hồ qua `CLOCK_PORT` giúp test quyết định.
   - Phát hành off-chain tách qua `IssuancePort` ([`offchain-issuance.adapter.ts`](../apps/api/src/modules/issuance/offchain-issuance.adapter.ts#L12-L35)), còn chế độ `mock`/`evm` đi qua factory `BLOCKCHAIN_GATEWAY` ([`blockchain.module.ts`](../apps/api/src/modules/blockchain/blockchain.module.ts#L17-L32)).

### 2.3 Ranh giới dữ liệu On-chain vs Off-chain

| Dữ liệu | Lưu ở PostgreSQL (`prisma/schema.prisma`) | Lưu ở Smart Contract (`CertChainRegistry.sol`) | Ghi chú bảo mật |
| --- | --- | --- | --- |
| Tổ chức phát hành | `organizations` (`code`, `name`, `status`, `verificationRef`) | `_issuers[issuerKey]` (`issuerId`, `activeWallet`, `status`, timestamps) | Không lưu email/tài khoản nhân sự on-chain |
| Ví ủy quyền | `issuer_wallets` (`chainId`, `address`, `status`, `txHash`) | `_walletToIssuer[wallet]` + `_issuers[issuerKey].activeWallet` | 1 ví tối đa 1 issuer; 1 issuer tối đa 1 ví active |
| Nhân sự & Phân quyền | `users` (`email`, `passwordHash`, `role`, `organizationId`) | Không lưu | Xác thực JWT + HttpOnly cookie tại API |
| Khóa học & Học viên | `courses`, `learners` (`subjectRef`, `fullName`, `cohort`) | Không lưu | Chỉ đưa `courseName`, `holder`, `result` đã chuẩn hóa vào digest |
| Lô & Dòng chứng chỉ | `batches`, `batch_entries` (snapshot + `payloadJson` + `proofJson`) | `_batches[batchKey]` (`batchId`, `issuerId`, `merkleRoot`, `publishedBy`, `publishedAt`) | `batches.merkleRoot` đối chiếu 1:1 với on-chain |
| Chứng chỉ & Thu hồi | `credentials` (`code`, `leaf`, `status`, `revocationReason`, `reissuedFromId`) | `_revokedAt[batchKey][leaf]` (`uint64`) | `revocationReason` nội bộ bị ẩn khỏi cổng xác thực công khai |
| Giao dịch & Event | `blockchain_transactions`, `chain_events`, `idempotency_records`, `audit_logs` | Logs (`BatchPublished`, `CredentialRevoked`, v.v.) | `ChainEvent` chặn trùng theo `[chainId, contractAddress, txHash, logIndex]` |

---

## 3. Đặc tả Mật mã & Tính toàn vẹn (Parity TypeScript ↔ Solidity)

Toàn bộ logic chuẩn hóa, tính digest và xác minh Merkle phải cho ra **cùng một kết quả đến từng byte** giữa `@certchain/credential-core` (TypeScript) và `CertChainRegistry.sol` (Solidity), được kiểm chứng tự động qua vector dùng chung [`merkle-v1.json`](../packages/credential-core/fixtures/merkle-v1.json) trong `MerkleParityTest`.

### 3.1 Chuẩn hóa đầu vào

Theo [`payload.ts`](../packages/credential-core/src/payload.ts#L33-L69) và [`canonical.ts`](../packages/credential-core/src/canonical.ts#L3-L27):

1. **Văn bản (`normalizeText`):** cắt khoảng trắng hai đầu (`trim()`) và chuẩn hóa Unicode **NFC** đệ quy trên mọi trường chuỗi.
2. **Địa chỉ EVM & Hash (`normalizeAddress`):** cắt khoảng trắng và ép chữ thường (`toLowerCase()`).
3. **Mốc thời gian (`toRfc3339UtcSeconds`):** chuyển sang chuẩn ISO-8601 UTC bỏ phần mili-giây (`YYYY-MM-DDTHH:mm:ssZ`).
4. **Cấu trúc `CredentialPayload`:** gồm `credentialId`, `issuerId`, `holder`, `courseId`, `courseName`, `result`, `issuedAt`, `expiresAt` (`string | null`), `nonce`, `pdfSha256` (`string | null`). Trường `proof` và `txHash` **tuyệt đối không** nằm trong `payload`.

### 3.2 Canonical JSON & Payload Digest

Từ [`digest.ts`](../packages/credential-core/src/digest.ts#L6-L19), chuỗi JSON của `CredentialPayload` được sắp xếp khóa tất định theo chuẩn **RFC 8785 (JCS)** sau khi chuẩn hóa NFC, rồi băm bằng **Keccak-256**:

$$\text{payloadDigest} = \mathrm{Keccak256}\Big(\mathrm{UTF8}\Big(\mathrm{JCS}_{\mathrm{RFC8785}}\big(\mathrm{NFC}(\text{normalizePayload}(P))\big)\Big)\Big)$$

Với tập nhiều chứng chỉ trong cùng một lô (để phát hiện sai lệch giữa lần duyệt và lần đóng băng), `inputDigest` được tính bằng cách sắp xếp tăng dần mảng `payloadDigest` chữ thường theo thứ tự từ điển, canonicalize JSON rồi băm:

$$\text{inputDigest} = \mathrm{Keccak256}\Big(\mathrm{JCS}_{\mathrm{RFC8785}}\big(\mathrm{sort}(\{d_1, d_2, \dots, d_n\})\big)\Big)$$

### 3.3 Domain-Separated Double-Hashed Merkle Leaf

Để chống second-preimage attack và tương thích 100% với OpenZeppelin `StandardMerkleTree`, mỗi leaf sử dụng bộ 5 tham số `["uint256", "address", "string", "string", "bytes32"]` gắn chặt vào mạng, contract, tổ chức và lô ([`merkle.ts`](../packages/credential-core/src/merkle.ts#L9-L37), [`CertChainRegistry.sol`](../contracts/src/CertChainRegistry.sol#L239-L253)):

$$\text{leaf} = \mathrm{Keccak256}\Big(\mathrm{Keccak256}\big(\mathrm{abi.encode}(\text{chainId},\ \text{registryAddress},\ \text{issuerId},\ \text{batchId},\ \text{payloadDigest})\big)\Big)$$

> [!IMPORTANT]
> Cột `pdfSha256` nằm **bên trong** `CredentialPayload` (tức đã được bảo vệ bởi `payloadDigest`), **không** phải một tham số rời trong tuple của `leaf`. Nhờ `chainId`, `registryAddress`, `issuerId` và `batchId` được nhúng trực tiếp vào leaf, bằng chứng của một lô trên mạng này không thể tái sử dụng sang mạng, contract, tổ chức hoặc lô khác.

### 3.4 Xác minh Merkle Proof & Tập tin PDF

Với dãy sibling proof $S = [s_0, s_1, \dots, s_{k-1}]$ (bằng chứng cặp sắp xếp tăng dần theo giá trị byte32, [`merkle.ts`](../packages/credential-core/src/merkle.ts#L67-L100) và `MerkleProof.verifyCalldata` tại [`CertChainRegistry.sol`](../contracts/src/CertChainRegistry.sol#L179)):

$$h_0 = \text{leaf}, \qquad h_{i+1} = \mathrm{Keccak256}\big(\min(h_i, s_i) \parallel \max(h_i, s_i)\big), \qquad h_k \stackrel{?}{=} \text{merkleRoot}$$

Kiểm tra toàn vẹn tệp PDF đính kèm (nếu được cung cấp) dùng **SHA-256** ([`pdf.ts`](../packages/credential-core/src/pdf.ts#L4-L9)):

$$\text{pdfSha256} = \mathrm{SHA256}(\text{pdfBytes})$$

Mã tra cứu chứng chỉ thân thiện với người dùng được sinh ngẫu nhiên từ Web Crypto theo bảng chữ cái **Crockford Base32** (`0123456789ABCDEFGHJKMNPQRSTVWXYZ`) dạng `CERT-XXXX-XXXX` ([`credential-code.ts`](../packages/credential-core/src/credential-code.ts#L13-L20)).

---

## 4. Vòng đời Nghiệp vụ & State Machines

### 4.1 Trạng thái Lô chứng chỉ (`BatchStatus`)

```mermaid
stateDiagram-v2
  [*] --> DRAFT: "POST /v1/batches (Operator / Approver)"
  DRAFT --> VALIDATED: "POST /validate (tính JCS, Keccak-256, Merkle root & proofJson)"
  VALIDATED --> VALIDATED: "Sửa/import dòng rồi gọi lại /validate"
  VALIDATED --> APPROVED: "POST /approve (chỉ ISSUER_APPROVER)"
  APPROVED --> FROZEN: "POST /freeze (chỉ ISSUER_APPROVER, khóa snapshot & tạo PREPARED)"
  FROZEN --> PENDING_CHAIN: "POST /publish hoặc /chain-submissions (gửi txHash)"
  PENDING_CHAIN --> CONFIRMED: "Receipt thành công + khớp BatchPublished"
  PENDING_CHAIN --> FAILED: "Tx revert / sai event / user từ chối ký"
  FAILED --> PENDING_CHAIN: "Retry publish / publish-intent với Idempotency-Key mới"
  CONFIRMED --> [*]
```

**Guards & Bất biến bảo vệ vòng đời Lô:**

- **Quyền tách bạch:** `validate` cho phép `ISSUER_OPERATOR` hoặc `ISSUER_APPROVER`, nhưng `approve` và `freeze` **chỉ `ISSUER_APPROVER`** được thực thi ([`batches.controller.ts`](../apps/api/src/modules/batches/batches.controller.ts#L106-L130)).
- **Khóa bất biến Snapshot (`approve → freeze`):** `validate()` lưu cứng `payloadJson`, `payloadDigest`, `leaf`, `proofJson` theo lô (bulk `UNNEST` mỗi 500 dòng). `freeze()` kiểm tra lại từng dòng bằng `computePayloadDigest`, `verifyMerkleLeafProof` và `computeInputDigest`; nếu dữ liệu không khớp snapshot đã duyệt sẽ từ chối với HTTP `409` ([`batch-lifecycle.service.ts`](../apps/api/src/modules/batches/batch-lifecycle.service.ts#L315-L483)).
- **Chống Race Condition:** Mọi chuyển trạng thái lô dùng khóa hàng nguyên tử `updateMany` có điều kiện trạng thái hoặc `SELECT ... FOR UPDATE` trong transaction ([`batch-publish.service.ts`](../apps/api/src/modules/batches/batch-publish.service.ts#L221)).

### 4.2 Trạng thái Tổ chức (`OrganizationStatus`), Chứng chỉ (`CredentialStatus`) & Giao dịch (`BlockchainTxStatus`)

```mermaid
stateDiagram-v2
  state "OrganizationStatus" as ORG {
    [*] --> PENDING
    PENDING --> ACTIVE
    PENDING --> SUSPENDED
    PENDING --> REVOKED
    ACTIVE --> SUSPENDED
    ACTIVE --> REVOKED
    SUSPENDED --> ACTIVE
    SUSPENDED --> REVOKED: "Khóa vĩnh viễn + thu hồi ví"
  }

  state "CredentialStatus" as CRED {
    [*] --> PREPARED: "Tạo khi freeze batch"
    PREPARED --> ISSUED: "Batch đạt CONFIRMED"
    ISSUED --> REVOKED: "revoke / revoke-intent CONFIRMED"
    ISSUED --> SUPERSEDED: "reissue tạo BATCH-R-*"
  }

  state "BlockchainTxStatus" as BTX {
    [*] --> CREATED
    CREATED --> AWAITING_SIGNATURE: "publish-intent / revoke-intent"
    AWAITING_SIGNATURE --> SUBMITTED: "Gửi txHash lên /chain-submissions"
    AWAITING_SIGNATURE --> FAILED: "User rejected (4001)"
    SUBMITTED --> CONFIRMED: "Receipt OK + Event khớp"
    SUBMITTED --> UNKNOWN: "RPC timeout / Unavailable (HTTP 202)"
    UNKNOWN --> CONFIRMED: "Poll lại GET /chain-submissions/:id"
    SUBMITTED --> FAILED: "Revert / Mismatch"
  }
```

**Nguồn triển khai thực tế:**
- `OrganizationStatus`: [`organizations.service.ts`](../apps/api/src/modules/organizations/organizations.service.ts#L68-L77).
- `CredentialStatus` & Reissue (`BATCH-R-*`): [`credentials.service.ts`](../apps/api/src/modules/credentials/credentials.service.ts).
- `BlockchainTxStatus`: [`chain-submissions.service.ts`](../apps/api/src/modules/blockchain/chain-submissions.service.ts#L96-L517).

### 4.3 Cơ chế Idempotency (`IdempotencyService`)

Mọi thao tác phát hành (`publish`, `publish-intent`), thu hồi (`revoke`, `revoke-intent`) và cấp lại (`reissue`) đều bắt buộc gửi header `Idempotency-Key` (`1..128` ký tự) ([`idempotency.service.ts`](../apps/api/src/common/idempotency/idempotency.service.ts#L19-L120)):

1. Kiểm tra quyền tổ chức (`assertOrgScope`) **trước khi** đọc/trả bản ghi idempotency cache.
2. Phân vùng scope theo tổ chức: `org:<organizationId>:<scope>`.
3. Khóa tuần tự hóa trong transaction bằng `SELECT pg_advisory_xact_lock(...)`.
4. Băm SHA-256 trên `JCS(requestBody)`: nếu trùng key + trùng hash → trả lại nguyên vẹn `responseJson` đã lưu; nếu trùng key + **khác** payload → trả lỗi `409 IDEMPOTENCY_CONFLICT`.

---

## 5. Phân quyền (RBAC), Xác thực phiên & Ma trận API / Routes

### 5.1 Cơ chế Xác thực & Phiên Web

- **Dual JWT Extraction ([`jwt.strategy.ts`](../apps/api/src/modules/auth/jwt.strategy.ts#L21-L70)):** Chấp nhận token từ `Authorization: Bearer <token>` (Swagger/CLI) hoặc HttpOnly cookie `certchain_access_token` (`httpOnly: true`, `sameSite: "lax"`, `secure: NODE_ENV === "production"`, `path: "/"`, `maxAge` khớp `JWT_EXPIRES_IN` dạng `[1-9]\d*[smhd]` — [`auth-cookie.ts`](../apps/api/src/modules/auth/auth-cookie.ts#L3-L66)).
- **Kiểm tra trạng thái động:** Mỗi request xác thực kiểm tra lại DB: tài khoản phải `ACTIVE` và tổ chức (nếu có) không được `SUSPENDED` hoặc `REVOKED`.
- **Chính sách trình duyệt (`apps/web`):** Sử dụng `credentials: "include"`, **không lưu token hoặc dữ liệu nghiệp vụ** trong `localStorage`/`sessionStorage`; khôi phục phiên khi F5 qua `GET /v1/auth/me` và đăng ký global `401` handler tự điều hướng về `/login?redirect=...` ([`apiClient.ts`](../apps/web/src/services/apiClient.ts#L85-L109), [`useAuthSession.ts`](../apps/web/src/hooks/useAuthSession.ts#L45-L56)).

### 5.2 Ma trận Vai trò RBAC & Tuyến đường Web

| Vai trò (`Role`) | Phạm vi dữ liệu (`org-scope.ts`) | Quyền API chính | Console Routes được phép (`ROLE_ALLOWED_CONSOLE_PAGES`) | Route mặc định |
| --- | --- | --- | --- | --- |
| `SYSTEM_ADMIN` | Toàn hệ thống (đọc tất cả tổ chức; ghi scoped cần `organizationId`) | Quản lý tổ chức, trạng thái org, ủy quyền/thu hồi ví, tạo user, xem audit & chain submissions | `/console/admin`, `/console/audit`, `/console/overview` | `/console/admin` |
| `ISSUER_OPERATOR` | Chỉ tổ chức của mình | Quản lý khóa học, học viên (+import), tạo/nhập lô, `validate`, `publish`/`publish-intent`, `revoke`/`revoke-intent`, `reissue`, gửi `chain-submissions` | `/console/overview`, `/console/batches`, `/console/credentials`, `/console/catalog` | `/console/overview` |
| `ISSUER_APPROVER` | Chỉ tổ chức của mình | Toàn quyền như Operator **cộng thêm** quyền độc quyền `approve` và `freeze` lô | `/console/overview`, `/console/batches`, `/console/credentials`, `/console/catalog` | `/console/overview` |
| `AUDITOR` | Tổ chức của mình (hoặc global nếu `organizationId = null`) | Chỉ đọc nhật ký kiểm toán `/v1/audit` và tổng quan | `/console/audit`, `/console/overview` | `/console/audit` |

- **Public Website Routes (`apps/web`):** `/` (`PublicHomeView`), `/verify` & `/verify/:code` (`PublicVerifierView`), `/directory` (`PublicDirectoryView`), `/standards` (`PublicStandardsView`), `/login` (`LoginPage`) ([`routes.ts`](../apps/web/src/domain/routes.ts#L3-L79)).

### 5.3 Danh mục REST API (`/v1`) & Mã lỗi chuẩn

- **Swagger UI:** `http://localhost:3000/docs` ([`main.ts`](../apps/api/src/main.ts#L26)).
- **Response Envelope:** Thành công trả `{ data, meta: { correlationId, page?, pageSize?, total? } }`; lỗi trả `{ error: { code, message, details }, meta: { correlationId } }`, luôn gắn header `X-Correlation-Id` ([`app.module.ts`](../apps/api/src/app.module.ts#L26-L61)).
- **Rate Limiting:** Global `300 req / 60s`; riêng `POST /v1/auth/login` giới hạn `20 req / 60s`; public verification giới hạn `60 req / 60s`.

| Nhóm endpoint | Endpoints chính | Ghi chú quan trọng |
| --- | --- | --- |
| Health | `GET /v1/health` (`@Public`) | Trả `{ status: "ok", database: "up", mode: "OFF_CHAIN" \| "MOCK" \| "EVM" }` |
| Auth | `POST /v1/auth/login`, `POST /v1/auth/logout`, `GET /v1/auth/me` | Login cấp cả HttpOnly cookie và `{ accessToken, user }` |
| Issuers & Wallets | `POST/GET/PATCH /v1/issuers`, `PATCH /v1/issuers/:id/status`, `GET/POST /v1/issuers/:id/wallets`, `POST /v1/issuers/:id/wallets/:walletId/revoke`, `GET /v1/public/issuers` | `POST .../wallets` tự thu hồi ví cũ cùng chain và trả kèm `onChainIntents` (`registerIssuerCalldata`, `authorizeWalletCalldata`) |
| Users | `POST/GET /v1/users`, `PATCH /v1/users/:id` | Chỉ `SYSTEM_ADMIN` |
| Courses & Learners | `POST/GET/PATCH /v1/courses`, `POST /v1/courses/:id/archive`, `POST/GET/PATCH /v1/learners`, `POST /v1/learners/import` | Import hỗ trợ CSV (`text/csv`) hoặc JSON, tối đa **5 MB / 2.000 dòng** |
| Batches | `POST/GET /v1/batches`, `GET /v1/batches/:id`, `POST/PATCH/DELETE .../entries`, `POST .../entries/import`, `POST .../validate`, `POST .../approve`, `POST .../freeze`, `POST .../publish`, `POST .../publish-intent` | `publish`/`publish-intent` yêu cầu `Idempotency-Key`; `publish-intent` trả HTTP `202` kèm calldata `publishBatch` |
| Credentials | `GET /v1/credentials`, `GET /v1/credentials/:id`, `GET /v1/credentials/:id/package`, `POST .../revoke`, `POST .../revoke-intent`, `POST .../reissue` | `:id` nhận ULID hoặc mã `CERT-...`; `/package` yêu cầu lô `CONFIRMED` |
| Chain Submissions | `POST /v1/chain-submissions`, `GET /v1/chain-submissions/:id` | Nhận `{ transactionId, txHash }` hoặc `{ transactionId, rejected: true }`; trả `200` (`CONFIRMED`/`FAILED`) hoặc `202` (`SUBMITTED`/`UNKNOWN`) |
| Public Verification | `GET /v1/public/credentials/:code`, `POST /v1/verifications` | Giới hạn gói JSON tối đa **64 KB** (`65536` bytes); không lộ `revocationReason` nội bộ |
| Audit | `GET /v1/audit` | Chỉ `SYSTEM_ADMIN` và `AUDITOR` |

**13 Mã lỗi miền chuẩn ([`error-codes.ts`](../apps/api/src/common/errors/error-codes.ts#L1-L15)):**
`UNAUTHORIZED`, `FORBIDDEN`, `VALIDATION_ERROR`, `NOT_FOUND`, `CONFLICT`, `IDEMPOTENCY_CONFLICT`, `BATCH_NOT_MUTABLE`, `INVALID_STATE_TRANSITION`, `ORGANIZATION_NOT_ACTIVE`, `WALLET_NOT_AUTHORIZED`, `CHAIN_MISMATCH`, `RECEIPT_NOT_CONFIRMED`, `VERIFICATION_INDETERMINATE`.

---

## 6. Tham chiếu Smart Contract `CertChainRegistry.sol`

- **Toolchain:** `solc = "0.8.28"`, `evm_version = "cancun"`, `optimizer = true (200)`, kế thừa OpenZeppelin `Ownable2Step` `^5.6.1` ([`foundry.toml`](../contracts/foundry.toml#L7-L25), [`CertChainRegistry.sol`](../contracts/src/CertChainRegistry.sol#L14)).
- **ABI Artifacts:** [`contracts/abi/CertChainRegistry.abi.json`](../contracts/abi/CertChainRegistry.abi.json) và bản TypeScript [`certchain-registry.abi.ts`](../packages/blockchain/src/abi/certchain-registry.abi.ts).
- **Manifest mạng đã triển khai:**
  - Local Anvil (`31337`): [`deployments/31337.json`](../contracts/deployments/31337.json) — địa chỉ mặc định `0x5fbdb2315678afecb367f032d93f642f64180aa3`.
  - Danh mục mạng: [`deployments/networks.json`](../contracts/deployments/networks.json) — `31337` (`deployed`) và `84532` Base Sepolia (`pending_deployment`).

| Nhóm | Thành phần | Ghi chú kỹ thuật |
| --- | --- | --- |
| **State-mutating (`onlyOwner`)** | `registerIssuer(issuerId)`, `setIssuerStatus(issuerId, newStatus)`, `authorizeIssuerWallet(issuerId, wallet)`, `revokeIssuerWallet(issuerId)` | `setIssuerStatus(..., REVOKED)` tự xóa `activeWallet` và phát `IssuerWalletRevoked`; `authorizeIssuerWallet` xoay vòng ví cũ nguyên tử |
| **State-mutating (Issuer Wallet)** | `publishBatch(issuerId, batchId, merkleRoot)`, `revokeCredential(batchId, leaf, proof)` | Kiểm tra `status == ACTIVE` và `activeWallet == msg.sender`; `publishBatch` bất biến; `revokeCredential` xác minh `MerkleProof.verifyCalldata` và khóa đơn điệu (`_revokedAt > 0`) |
| **View / Pure (11 hàm)** | `getIssuer`, `getAuthorizedWallet`, `getIssuerKeyByWallet`, `isAuthorizedWallet`, `getBatch`, `isRevoked`, `getRevokedAt`, `computeLeaf`, `computeLocalLeaf`, `verifyCredentialProof`, `verifyCredentialPayload` | `computeLeaf` dùng đúng công thức 5-tuple khớp với `@certchain/credential-core` |
| **Events (6, zero PII)** | `IssuerRegistered`, `IssuerStatusUpdated`, `IssuerWalletAuthorized`, `IssuerWalletRevoked`, `BatchPublished`, `CredentialRevoked` | Không phát thông tin cá nhân học viên |
| **Custom Errors (17)** | `EmptyIssuerId`, `EmptyBatchId`, `InvalidWalletAddress`, `InvalidMerkleRoot`, `InvalidLeaf`, `IssuerAlreadyExists`, `IssuerNotFound`, `IssuerNotActive`, `IssuerPermanentlyRevoked`, `InvalidIssuerStatus`, `WalletAlreadyAssigned`, `WalletNotAssigned`, `UnauthorizedIssuerWallet`, `BatchAlreadyExists`, `BatchNotFound`, `InvalidMerkleProof`, `CredentialAlreadyRevoked` | Định nghĩa tại [`ICertChainRegistry.sol`](../contracts/src/ICertChainRegistry.sol#L34-L50) |

---

## 7. Hướng dẫn Cài đặt & Vận hành 3 Chế độ (`offchain` / `mock` / `evm`)

### 7.1 Yêu cầu tiên quyết & Biến môi trường

- **Công cụ:** Node.js 20+, Docker Desktop (chạy PostgreSQL 16), Foundry (`forge`, `anvil`, `cast`).
- **Tệp mẫu:** [`project/.env.example`](../.env.example). Không commit tệp `.env` thật vào Git.

| Biến môi trường | Mặc định (Dev) | Ràng buộc Production / EVM (`env.schema.ts`) |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development` \| `test` \| `production` |
| `PORT` | `3000` | Cổng HTTP Backend API |
| `DATABASE_URL` | `postgresql://certuser:certdb@localhost:5433/certchain_dev?schema=public` | Khi `NODE_ENV=production`: **cấm** dùng mặc định dev |
| `JWT_SIGNING_KEY` | Khóa dev cục bộ | Khi `NODE_ENV=production`: bắt buộc `>= 32` ký tự và **khác** giá trị dev |
| `JWT_EXPIRES_IN` | `8h` | Bắt buộc khớp regex `^[1-9]\d*[smhd]$` (đồng bộ JWT & cookie `maxAge`) |
| `ANCHOR_CHAIN_ID` | `31337` | Chain ID của mạng neo (ví dụ `31337` Anvil, `84532` Base Sepolia) |
| `ANCHOR_REGISTRY_ADDRESS` | `0x0000000000000000000000000000000000000000` | Khi `ISSUANCE_MODE=evm`: **cấm** địa chỉ zero |
| `WEB_ORIGIN` | `http://localhost:5173` | Danh sách origin cho phép CORS, phân tách dấu phẩy |
| `ISSUANCE_MODE` | `offchain` | `offchain` \| `mock` \| `evm` |
| `EVM_RPC_URL` | *(trống)* | Bắt buộc là URL hợp lệ khi `ISSUANCE_MODE=evm` |
| `EVM_RPC_TIMEOUT_MS` | `10000` | `1..60000` ms |
| `SEED_ADMIN_PASS` / `SEED_DEMO_PASS` | Khóa seed cục bộ | Tùy chọn override mật khẩu khi chạy `db:seed` |
| `VITE_API_BASE_URL` | `http://localhost:3000/v1` | Endpoint API cho `apps/web` |
| `VITE_BLOCK_EXPLORER_URL` | *(tự suy ra cho 11155111 / 84532)* | Override URL block explorer trong `apps/web` |
| `VITE_DEMO_PASS` / `VITE_DEMO_ADMIN_PASS` | Khớp seed dev mặc định | Dùng cho khối điền nhanh khi `import.meta.env.DEV` |

### 7.2 Dữ liệu Seed & Tài khoản Demo ([`seed.ts`](../apps/api/prisma/seed.ts#L27-L199))

| Lệnh seed | Dữ liệu được tạo | Chi tiết |
| --- | --- | --- |
| `npm run db:seed` | Admin hệ thống | `admin@certchain.local` (`Role.SYSTEM_ADMIN`, `organizationId: null`) |
| `npm run db:seed -- --demo` | Admin + Tổ chức + Nhân sự + Khóa học + Học viên + Ví | Tổ chức `BKHN-ACADEMY` (`ACTIVE`), `operator@bkhn.edu.vn` (`ISSUER_OPERATOR`), `approver@bkhn.edu.vn` (`ISSUER_APPROVER`), `auditor@bkhn.edu.vn` (`AUDITOR`), khóa học `BC-SEC-101` v`2026.1`, 3 học viên (`HV-DEMO-001`..`003`), ví `0x70997970c51812dc3a010c7d01b50e0d17dc79c8` (`AUTHORIZED`, Anvil Account #1) |

### 7.3 So sánh 3 chế độ `ISSUANCE_MODE`

| Tiêu chí | `offchain` | `mock` | `evm` |
| --- | --- | --- | --- |
| Adapter sử dụng | `OffChainIssuanceAdapter` (`IssuancePort`) | `MockBlockchainGateway` (in-memory) | `EvmBlockchainGateway` (`viem` HTTP RPC) |
| Ký ví EIP-1193 trên Web | Không (gọi thẳng `/publish`, `/revoke`) | Có (`publish-intent` → ký ví → `/chain-submissions`) | Có (ký thật trên Anvil / Base Sepolia) |
| Kiểm tra chéo `isAuthorizedWallet` on-chain | Bỏ qua | Kiểm tra trên mock state | Gọi trực tiếp `CertChainRegistry.isAuthorizedWallet` |
| Kiểm tra neo on-chain khi xác thực | `on_chain_anchor: SKIPPED` | Đọc state trong mock gateway | Đọc trực tiếp `getBatch` & `isRevoked` từ RPC |
| Mục đích sử dụng | Phát triển nhanh UI/API không cần node EVM | Test kịch bản thành công/revert/timeout/wrong-root | Demo đồ án, tích hợp thật với Anvil / Base Sepolia |

### 7.4 Quy trình khởi chạy chuẩn Windows PowerShell

> [!TIP]
> Với **Linux/macOS bash**, thay `$env:VAR="val"` bằng `export VAR="val"` và thay `npm.cmd` bằng `npm`. Trong PowerShell 5.1, dùng dấu `;` thay vì `&&` khi nối lệnh.

#### Bước 1: Khởi động PostgreSQL 16 & Cài đặt / Build Monorepo đúng thứ tự

```powershell
# 1. Khởi chạy PostgreSQL 16 trên port 5433 (tạo sẵn certchain_dev & certchain_test)
docker compose -f project/infra/docker-compose.yml up -d --wait

# 2. Cài dependencies và build các package nền tảng theo đúng thứ tự phụ thuộc
cd f:\DATN\project
npm ci
npm run build --workspace @certchain/credential-core
npm run build --workspace @certchain/blockchain
npm run build --workspace @certchain/verifier-sdk
npm run build --workspace @certchain/verifier-cli
```

#### Bước 2: Khởi tạo Schema & Seed Database

```powershell
cd f:\DATN\project\apps\api
npm run db:generate
npm run db:migrate
npm run db:seed -- --demo
```

#### Bước 3: Chạy Backend API theo 1 trong 3 chế độ

- **Chế độ A — `offchain` (mặc định):**

```powershell
cd f:\DATN\project\apps\api
$env:ISSUANCE_MODE = "offchain"
npm run start:dev
```

- **Chế độ B — `mock`:**

```powershell
cd f:\DATN\project\apps\api
$env:ISSUANCE_MODE = "mock"
npm run start:dev
```

- **Chế độ C — `evm` với Anvil Local (`31337`):**

Mở **Terminal 1** (Anvil node):

```powershell
cd f:\DATN\project\contracts
anvil --host 127.0.0.1 --port 8545 --chain-id 31337
```

Mở **Terminal 2** (Deploy contract & seed tổ chức/ví lên Anvil):

```powershell
cd f:\DATN\project\contracts
$env:DEPLOYER_KEY = "<anvil-account-0-key>"
forge script script/DeployRegistry.s.sol:DeployRegistry --rpc-url http://127.0.0.1:8545 --broadcast --private-key $env:DEPLOYER_KEY

# Gắn địa chỉ vừa deploy vào REGISTRY_ADDRESS (mặc định Anvil sạch là 0x5fbdb2315678afecb367f032d93f642f64180aa3)
$env:REGISTRY_ADDRESS = "0x5fbdb2315678afecb367f032d93f642f64180aa3"
$env:DEMO_ISSUER_ID = "org_seed_bkhn_001"
$env:DEMO_ISSUER_WALLET = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8"
forge script script/SeedAnvil.s.sol:SeedAnvil --rpc-url http://127.0.0.1:8545 --broadcast --private-key $env:DEPLOYER_KEY
```

Mở **Terminal 3** (Chạy API ở chế độ `evm`):

```powershell
cd f:\DATN\project\apps\api
$env:ISSUANCE_MODE = "evm"
$env:ANCHOR_CHAIN_ID = "31337"
$env:ANCHOR_REGISTRY_ADDRESS = "0x5fbdb2315678afecb367f032d93f642f64180aa3"
$env:EVM_RPC_URL = "http://127.0.0.1:8545"
npm run start:dev
```

*(Triển khai lên Base Sepolia `84532` — tham khảo [`contracts/README.md`](../contracts/README.md#L53):)*

```powershell
cd f:\DATN\project\contracts
forge script script/DeployRegistry.s.sol:DeployRegistry --rpc-url $env:BASE_SEPOLIA_RPC_URL --broadcast --private-key $env:DEPLOYER_PRIVATE_KEY
```

#### Bước 4: Khởi chạy Web Portal (`5173`) & Standalone Verifier Web (`5174`)

```powershell
# Terminal 4: Web Portal chính (http://localhost:5173)
cd f:\DATN\project\apps\web
npm run dev

# Terminal 5 (tùy chọn): Standalone Verifier Web không cần API (http://localhost:5174)
cd f:\DATN\project\apps\verifier-web
npm ci
npm run dev
```

---

## 8. Runbook Xác minh Độc lập & Ma trận Kết quả

### 8.1 So sánh Backend Verification vs Independent Verifier SDK

| Thuộc tính | Backend `VerificationService` (`apps/api`) | Independent `@certchain/verifier-sdk` (`CLI` / `verifier-web`) |
| --- | --- | --- |
| Nguồn dữ liệu | PostgreSQL + (nếu không phải `offchain`) EVM RPC | **100% không dùng API / DB** — chỉ dùng JSON package + PDF (tùy chọn) + `trust-config` + EVM RPC |
| Số bước kiểm tra | 9 bước (`schema`, `trusted_anchor`, `payload_digest`, `merkle_proof`, `issuer_record`, `revocation`, `expiry`, `on_chain_anchor`, `pdf_sha256`) | **11 bước** chi tiết (tách riêng `json_structure`, `schema_limits`, `leaf_recomputation`, `on_chain_root`, `issuer_batch_match`, v.v.) |
| Trạng thái trả về | `VALID`, `INVALID`, `REVOKED`, `SUPERSEDED`, `EXPIRED`, `NOT_FOUND`, `INDETERMINATE` | `VALID`, `INVALID`, `REVOKED`, `EXPIRED`, **`INCOMPLETE`** (`verdictGroup`: `VALID \| INVALID \| INCOMPLETE`) |
| Khi RPC lỗi / timeout | `on_chain_anchor: UNAVAILABLE` → **`INDETERMINATE`** | `on_chain_root` / `revocation: UNAVAILABLE` → **`INCOMPLETE`** (CLI exit code `2`) |

### 8.2 Chi tiết 11 bước kiểm định của `@certchain/verifier-sdk` ([`verify.ts`](../packages/verifier-sdk/src/verify.ts#L31-L679))

1. `json_structure`: Kiểm tra JSON hợp lệ, là object chứa đủ 3 khóa `payload`, `anchor`, `proof`.
2. `schema_limits`: Dung lượng UTF-8 `<= 64 KB` (`65536` bytes), đủ trường hợp lệ, định dạng ngày/hex chuẩn, `normalizeText(payload.issuerId) === normalizeText(anchor.issuerId)`.
3. `trusted_config`: `(anchor.chainId, normalizeAddress(anchor.registryAddress))` nằm trong allowlist `trustedChains`.
4. `canonical_digest`: Tính lại `payloadDigest = Keccak256(JCS(NFC(normalizePayload(payload))))`.
5. `leaf_recomputation`: Tính lại `leaf` 5-tuple và đối chiếu `proof.leaf`.
6. `merkle_proof`: Gọi `verifyMerkleProof` kiểm chứng đường dẫn chứng minh khớp `proof.root`.
7. `on_chain_root`: Đọc `CertChainRegistry.getBatch(batchId)`, yêu cầu `exists == true` và khớp `merkleRoot` (`CHAIN_MISMATCH` → `FAIL`; lỗi RPC → `UNAVAILABLE`).
8. `issuer_batch_match`: Khớp `onChainBatch.issuerId` và `onChainBatch.batchId` với `anchor`.
9. `expiry`: Nếu `expiresAt != null`, yêu cầu `expiresAt > now` (hết hạn → `FAIL`).
10. `revocation`: Đọc `CertChainRegistry.isRevoked(batchId, leaf)` / `getRevokedAt`; nếu đã thu hồi → `FAIL` (`REVOKED`); lỗi RPC → `UNAVAILABLE`.
11. `pdf_sha256`: Nếu người dùng nạp PDF, đối chiếu `SHA256(pdfBytes)` với `payload.pdfSha256`; nếu không nạp PDF, trạng thái là `SKIPPED`.

**Thứ tự ưu tiên kết luận (`verify.ts#L633-L679`):**
Bất kỳ bước toàn vẹn nào `FAIL` → **`INVALID`** → Nếu bước RPC bắt buộc `UNAVAILABLE` → **`INCOMPLETE`** → Nếu `revocation` là `FAIL` → **`REVOKED`** → Nếu `expiry` là `FAIL` → **`EXPIRED`** → Còn lại → **`VALID`**.

### 8.3 Sử dụng Verifier CLI (`certchain-verify`) & Trust Config

Mẫu cấu hình [`trust-config.example.json`](../packages/verifier-sdk/fixtures/trust-config.example.json):

```json
{
  "trustedChains": [
    {
      "chainId": 31337,
      "registryAddress": "0x5fbdb2315678afecb367f032d93f642f64180aa3",
      "rpcUrl": "http://127.0.0.1:8545",
      "label": "Anvil Local EVM",
      "timeoutMs": 10000
    }
  ]
}
```

**Chạy xác minh qua file `trust-config.json` hoặc tham số inline (PowerShell):**

```powershell
cd f:\DATN\project

# Cách 1: Dùng trust-config.json (kèm file PDF tùy chọn)
node apps/verifier-cli/dist/cli.js `
  --package .\credential.json `
  --pdf .\certificate.pdf `
  --trust-config .\packages\verifier-sdk\fixtures\trust-config.example.json `
  --json

# Cách 2: Truyền trực tiếp thông số mạng
node apps/verifier-cli/dist/cli.js `
  --package .\credential.json `
  --rpc http://127.0.0.1:8545 `
  --chain-id 31337 `
  --registry 0x5fbdb2315678afecb367f032d93f642f64180aa3 `
  --timeout-ms 10000
```

**Bảng Exit Codes của CLI ([`cli.ts`](../apps/verifier-cli/src/cli.ts#L29-L33)):**

| Exit Code | Ý nghĩa |
| --- | --- |
| `0` | `VALID` (hoặc `--help`) |
| `1` | `INVALID`, `REVOKED`, hoặc `EXPIRED` |
| `2` | `INCOMPLETE` (RPC lỗi/timeout, không đọc được trạng thái bắt buộc) |
| `3` | Sai cú pháp tham số, hỏng file đầu vào hoặc lỗi đọc `trust-config` |

---

## 9. Runbook Demo End-to-End Thực chiến

### 9.1 Kịch bản Demo tự động toàn hệ thống (không cần thao tác tay)

1. **Full-stack Web + API (`ISSUANCE_MODE=evm`) + Anvil + Playwright:**
   ```powershell
   npm --prefix f:\DATN\project\apps\web run test:e2e
   ```
   Script `scripts/run-e2e.mjs` tự khởi chạy Anvil, deploy `CertChainRegistry.sol`, reset/seed `certchain_test`, chạy API chế độ `evm`, khởi chạy Vite và kiểm thử trọn luồng Admin → Operator/Approver → ký ví EIP-1193 → Verifier trên Chromium.
2. **Backend API + Anvil Live E2E:**
   ```powershell
   cd f:\DATN\project\apps\api
   node scripts/verify-evm-anvil.mjs
   ```
3. **Independent Verifier khi tắt hoàn toàn Backend API:**
   ```powershell
   cd f:\DATN\project\apps\verifier-cli
   node scripts/verify-independent-anvil.mjs
   ```
   Kịch bản neo batch 2 chứng chỉ lên Anvil, thu hồi leaf 2, kiểm chứng cả `verifier-cli` và `verifier-web` (Playwright) khi **Backend API tắt hoàn toàn**, bao gồm ca `VALID`, chuẩn hóa NFD/JCS đảo thứ tự khóa, sửa PDF bị bắt lỗi, `REVOKED`, sai mạng và tắt RPC trả `INCOMPLETE` (exit `2`).

### 9.2 Kịch bản Demo thao tác tay trên UI (khi hệ thống đã chạy ở chế độ `evm`)

1. **Luồng System Admin (`/login` → `/console/admin`):**
   - Đăng nhập tài khoản `admin@certchain.local` (trên môi trường `DEV` có thể dùng nút điền nhanh demo, tự bấm Đăng nhập).
   - Tạo tổ chức mới (hoặc kiểm tra `BKHN-ACADEMY`) và duyệt sang trạng thái `ACTIVE`.
   - Gắn địa chỉ ví issuer (`POST /v1/issuers/:id/wallets`) → nhận `onChainIntents` → kết nối ví Admin (`Account #0` của Anvil) ký tuần tự `registerIssuer` và `authorizeIssuerWallet` qua MetaMask/EIP-1193.
2. **Luồng Phát hành Lô lớn (`ISSUER_OPERATOR` & `ISSUER_APPROVER`):**
   - Đăng nhập `operator@bkhn.edu.vn` → vào `/console/catalog` tạo khóa học hoặc import học viên hàng loạt qua CSV/JSON (tối đa 5 MB / 2.000 dòng).
   - Vào `/console/batches` tạo lô `DRAFT`, import file 1.000 học viên vào lô → bấm **Validate** (sinh `merkleRoot` và `proofJson` bằng bulk `UNNEST`).
   - Đăng xuất, đăng nhập `approver@bkhn.edu.vn` → mở lô → bấm **Approve** rồi **Freeze** (tạo chứng chỉ `PREPARED` với mã `CERT-XXXX-XXXX`).
   - Kết nối ví Issuer (`0x70997970c51812dc3a010c7d01b50e0d17dc79c8`) → bấm **Publish** (`publish-intent`) → ký `publishBatch` trên ví → chờ polling `202 SUBMITTED` chuyển `CONFIRMED`.
3. **Luồng Xác thực, Phát hiện Giả mạo, Thu hồi & Cấp lại:**
   - Vào `/console/credentials`, mở chi tiết một chứng chỉ `ISSUED`, tải file `.json` package và sao chép link `/verify/CERT-...`.
   - Mở tab ẩn danh truy cập `/verify/CERT-...` → nhận kết quả `VALID`. Thử tải file `.json` lên khung Payload Inspector và sửa 1 ký tự tên học viên/điểm → hệ thống báo **`INVALID`** ngay lập tức.
   - Quay lại `/console/credentials`, bấm **Thu hồi** (`revoke-intent`) → ký `revokeCredential` trên ví → xác thực lại trên `/verify/:code` hiện **`REVOKED`** (lý do thu hồi nội bộ bị ẩn). Thử **Cấp lại** (`reissue`) để thấy chứng chỉ cũ thành `SUPERSEDED` và sinh lô mới `BATCH-R-*`.
   - **Tắt Backend API** (`Ctrl+C` ở Terminal API), mở `http://localhost:5174` (`apps/verifier-web`) hoặc chạy `verifier-cli` với file `.json` đã tải → chứng minh xác thực độc lập trực tiếp với Anvil RPC vẫn hoạt động bình thường.

---

## 10. Troubleshooting & Incident Response Playbooks

| # | Triệu chứng / Mã lỗi | Nguyên nhân gốc | Cách kiểm tra & Khắc phục |
| --- | --- | --- | --- |
| 1 | API trả `VERIFICATION_INDETERMINATE`; CLI trả `INCOMPLETE` (exit `2`) | EVM RPC (`EVM_RPC_URL` hoặc `rpcUrl` trong `trust-config`) không phản hồi, timeout (`EVM_RPC_TIMEOUT_MS`), hoặc Anvil/node đã tắt | Kiểm tra node Anvil/RPC còn chạy (`curl`/`Invoke-RestMethod` tới RPC), tăng `timeoutMs`, xác nhận `chainId` đúng mạng. |
| 2 | `CHAIN_MISMATCH` hoặc `CONTRACT_MISMATCH` khi ký / xác nhận | Ví trình duyệt đang ở sai chainId (vd: Mainnet `1` thay vì `31337`), hoặc `ANCHOR_REGISTRY_ADDRESS` trong API khác với địa chỉ contract vừa deploy lên Anvil mới reset | Kiểm tra `deployments/31337.json` và output deploy; cập nhật `$env:ANCHOR_REGISTRY_ADDRESS` đúng với contract đang chạy; chuyển mạng trên ví về `31337` / `84532`. |
| 3 | `WALLET_NOT_AUTHORIZED` khi gọi `publish-intent` / `revoke-intent` | Ví đã lưu trong bảng `issuer_wallets` của PostgreSQL nhưng Admin chưa ký `registerIssuer` / `authorizeIssuerWallet` on-chain, hoặc tổ chức chưa ở trạng thái `ACTIVE` | Mở `/console/admin` kiểm tra trạng thái tổ chức (`ACTIVE`) và bấm ký hoàn tất các giao dịch `onChainIntents` bằng ví Admin chủ sở hữu contract (`onlyOwner`). |
| 4 | Kẹt ở `AWAITING_SIGNATURE` hoặc báo `USER_REJECTED_SIGNATURE` | Người dùng bấm Từ chối (`4001`) trên popup ví, hoặc đóng trình duyệt giữa chừng | Frontend tự gửi `{ rejected: true }` về `/v1/chain-submissions` đưa giao dịch về `FAILED`; chỉ cần thao tác ký lại với `Idempotency-Key` mới (lô vẫn ở `FROZEN`/`FAILED`). |
| 5 | Giao dịch `POST /v1/chain-submissions` trả `HTTP 202` (`SUBMITTED` / `UNKNOWN`) | Giao dịch vừa gửi lên mempool chưa có receipt hoặc RPC trả lời chậm | Chờ cơ chế polling tự động (`500ms × 12` lần tại [`useChainActions.ts`](../apps/web/src/hooks/useChainActions.ts#L25-L26)) hoặc gọi lại `GET /v1/chain-submissions/:id` khi RPC ổn định. |
| 6 | HTTP `409 IDEMPOTENCY_CONFLICT` hoặc `INVALID_STATE_TRANSITION` | Gửi lại cùng `Idempotency-Key` với body khác lần đầu; hoặc sửa khóa học/học viên rồi cố `freeze` lô đã `approve`; hoặc hai request cập nhật lô đồng thời | Tạo `Idempotency-Key` mới cho mỗi thao tác khác payload; nếu cần sửa dữ liệu lô đã `approve`, tạo/validate lại ở lô mới hoặc trước khi duyệt. |
| 7 | API từ chối khởi động khi `NODE_ENV=production` hoặc `ISSUANCE_MODE=evm` | `env.schema.ts` chặn mặc định dev (`DATABASE_URL`, `JWT_SIGNING_KEY < 32` ký tự) ở production, hoặc thiếu `EVM_RPC_URL` / dùng zero address ở chế độ `evm` | Truyền đầy đủ biến môi trường thật qua secret manager / shell trước khi chạy `node dist/src/main.js` (xem bảng mục 7.1). |
| 8 | `db:reset:test` hoặc `test:e2e` bị từ chối thực thi | Cơ chế bảo vệ [`assert-test-db.mjs`](../apps/api/scripts/assert-test-db.mjs) chặn lệnh truncate nếu tên DB local không kết thúc bằng `_test` | Đảm bảo `TEST_DATABASE_URL` trỏ vào `certchain_test` (port `5433`), tuyệt đối không trỏ vào `certchain_dev` hay DB production. |

---

## 11. Ma trận Kiểm thử, Quality Gates & Lộ trình còn lại

### 11.1 Danh mục lệnh Kiểm thử toàn dự án (PowerShell)

| Phạm vi | Lệnh thực thi (`cwd`) | Mục đích |
| --- | --- | --- |
| Smart Contract | `cd project/contracts; npm run fmt:check; npm run build; npm run check:abi; npm test` | Format, biên dịch Solidity, khớp ABI, chạy toàn bộ unit + `MerkleParityTest` + fuzz (256 runs) + invariant (64×32 runs) |
| Smart Contract Live | `cd project/contracts; npm run verify:anvil` | Deploy & kiểm thử sống trên Anvil `31337` |
| Core & Blockchain | `cd project; npm run build --workspace @certchain/credential-core; npm run build --workspace @certchain/blockchain` | Build package lõi & gateway trước khi test các app phụ thuộc |
| Verifier SDK & CLI | `cd project/packages/verifier-sdk; npm run build; npm test` và `cd project/apps/verifier-cli; npm run build; npm test` | Kiểm thử 11 bước xác minh, schema và mã thoát CLI |
| Independent Verifier E2E | `cd project/apps/verifier-cli; node scripts/verify-independent-anvil.mjs` | Kiểm thử CLI + `verifier-web` (Playwright) qua Anvil RPC khi **API tắt** |
| Backend API Gates | `cd project/apps/api; npm run format:check; npm run lint; npm run typecheck; npm test; npm run build` | Prettier, ESLint, TypeScript strict, Jest unit tests, NestJS build |
| Backend API E2E | `cd project/apps/api; npm run test:e2e` (và `node scripts/verify-evm-anvil.mjs`) | Supertest trên `certchain_test` và tích hợp sống với Anvil |
| Frontend Web Gates | `cd project/apps/web; node --check scripts/validate-web.mjs; node scripts/validate-web.mjs; npm run build` | Kiểm tra cấu trúc modular, Academic Azure tokens, cấm `localStorage`/mock và build Vite |
| Chain Worker & Recovery | `cd project; npm run test --workspace @certchain/chain-worker; node workers/chain-worker/scripts/verify-worker-recovery.mjs` | Kiểm thử retry RPC, checkpoint backfill & chống trùng event trên Anvil + Postgres + Redis |
| PDF & QR Renderer | `cd project; npm run build --workspace @certchain/pdf; npm run test --workspace @certchain/pdf` | Sinh PDF tiếng Việt UTF-8 tất định, vector QR & benchmark `1,000` PDF `< 5s` |
| Full-Stack Playwright E2E | `cd project/apps/web; npm run test:e2e` | E2E toàn hệ thống (`evm` + Anvil + Postgres `certchain_test` + API + Holder Portal + Chromium EIP-1193) |
| Ma trận 17 ca & Benchmark A/B/C | `cd project; node tests/verification-matrix.mjs; node benchmarks/run-benchmarks.mjs; node benchmarks/generate-charts.mjs` | Chạy ma trận âm bản 17 kịch bản và so sánh 3 phương án A/B/C (`1..10.000`) |
| Demo 13 bước End-to-End | `cd project; node scripts/run-demo-13-steps.mjs` | Chạy khép kín 13 bước demo sống (1.000 CSV → PDF → EVM → Tamper → Revoke → CLI RPC → Worker Recovery) |

### 11.2 Tóm tắt Quality Gates bắt buộc ([`quality-gates.md`](quality-gates.md))

- Bật TypeScript `strict`; tách domain logic thuần khỏi HTTP, Prisma, filesystem và RPC adapter.
- Cấm tuyệt đối trong mã nguồn: `debugger`, `console.log`, `@ts-ignore`, `@ts-nocheck`, `as any`, `catch` rỗng.
- Không commit `.env`, private key hoặc dữ liệu cá nhân thật; mọi thao tác ghi on-chain/nhạy cảm đều kiểm tra quyền ở boundary và bao phủ test nhánh lỗi.

### 11.3 Trạng thái Hoàn thiện Lộ trình (`T-008` → `T-011`)

> [!NOTE]
> Toàn bộ các hạng mục `T-008` → `T-011` đã hoàn thành triển khai, kiểm thử và tích hợp trong `project/`. Phần liên kết chia sẻ có thời hạn (`UC-11`) giữ nguyên ngoài phạm vi MVP theo quyết định `T-001`.

| Mã hạng mục | Tên hạng mục | Thành phần đã triển khai & kiểm chứng |
| --- | --- | --- |
| `T-008` | **Worker / Indexer & Phục hồi** | `project/workers/chain-worker/` (`@certchain/chain-worker`), Redis/BullMQ queues, migration `indexer_checkpoints`, recovery & backfill `0` trùng lặp, `/health` & `/metrics`. |
| `T-009` | **Sinh PDF, Object Storage & Cổng học viên** | `project/packages/pdf/` (`@certchain/pdf`), `StorageModule` (local/S3), `pdfSha256` trước `freeze()`, `Role.HOLDER`, Cổng Học viên `/console/my-credentials`, đối chiếu `pdf_sha256` thực. |
| `T-010` | **Kiểm thử âm bản & Benchmark A/B/C** | `ObservabilityModule` (`/v1/metrics`), `tests/verification-matrix.mjs` (`17/17`), `PerCredentialRegistry.sol`, `benchmarks/run-benchmarks.mjs`, SVG charts, `TEST_REPORT.md` & `BENCHMARK_REPORT.md`. |
| `T-011` | **Đóng gói Demo 13 bước & Bàn giao** | `scripts/run-demo-13-steps.mjs` (`13/13`), Docker Compose production smoke test (`docker-compose.prod.yml --profile local-evm`), `THESIS_REPORT.md` & `SLIDE_DECK.md`. |
