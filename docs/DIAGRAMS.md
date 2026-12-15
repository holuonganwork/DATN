# Bộ Sơ đồ Hệ thống CertChain (Mermaid)

> **Phạm vi tài liệu:** Tài liệu trực quan hóa kiến trúc, phân tách module SOLID, mô hình dữ liệu quan hệ (13 bảng), ma trận Use Case / RBAC, các luồng nghiệp vụ đầu-cuối (E2E), pipeline mật mã — cây Merkle, quy trình xác minh độc lập 11 bước, máy trạng thái vòng đời, kiến trúc triển khai Docker Compose và cơ chế phục hồi Worker/Indexer của hệ thống **CertChain** (phản ánh 100% mã nguồn thực tế trong `project/`).

---

## Mục lục

1. [Kiến trúc Hệ thống Tổng thể & Ranh giới Tin cậy](#1-kiến-trúc-hệ-thống-tổng-thể--ranh-giới-tin-cậy)
2. [Bản đồ Phụ thuộc Monorepo & Phân tách SOLID](#2-bản-đồ-phụ-thuộc-monorepo--phân-tách-solid)
3. [Mô hình Dữ liệu Quan hệ Chi tiết (ERD — 13 Bảng)](#3-mô-hình-dữ-liệu-quan-hệ-chi-tiết-erd--13-bảng)
4. [Biểu đồ Use Case & Ma trận Phân quyền RBAC](#4-biểu-đồ-use-case--ma-trận-phân-quyền-rbac)
5. [Luồng Phát hành Chứng chỉ theo Lô E2E](#5-luồng-phát-hành-chứng-chỉ-theo-lô-e2e)
6. [Luồng Thu hồi 1 chiều & Cấp lại Chứng chỉ](#6-luồng-thu-hồi-1-chiều--cấp-lại-chứng-chỉ)
7. [Pipeline Mật mã, Cây Merkle & Parity TypeScript ↔ Solidity](#7-pipeline-mật-mã-cây-merkle--parity-typescript--solidity)
8. [Quy trình Xác minh Độc lập 11 Bước & Cơ chế Fail-Closed](#8-quy-trình-xác-minh-độc-lập-11-bước--cơ-chế-fail-closed)
9. [Các Máy Trạng thái Vòng đời (State Machines)](#9-các-máy-trạng-thái-vòng-đời-state-machines)
10. [Kiến trúc Triển khai Docker Compose & Phục hồi Worker/Indexer](#10-kiến-trúc-triển-khai-docker-compose--phục-hồi-workerindexer)

---

## 1. Kiến trúc Hệ thống Tổng thể & Ranh giới Tin cậy

Hệ thống áp dụng kiến trúc **Modular Monolith** cho Backend API (`apps/api`), kết hợp **Worker/Indexer** chạy tiến trình riêng (`workers/chain-worker`) qua Redis/BullMQ, **lưu trữ dữ liệu cá nhân & PDF ngoài chuỗi** (PostgreSQL + Private Object Storage), và **neo bằng chứng Merkle tối giản trên EVM**. Bộ xác minh độc lập (`apps/verifier-cli`, `apps/verifier-web`) đọc thẳng từ EVM JSON-RPC mà không cần Backend API hay PostgreSQL.

```mermaid
flowchart LR
  subgraph Client["Kênh Người dùng & Ví (Non-custodial)"]
    WEB["Cổng Web Chính\n(apps/web: Public + Console + Holder)"]
    WALLET["Ví Trình duyệt EIP-1193\n(window.ethereum)"]
    VWEB["Verifier Web Độc lập\n(apps/verifier-web Static SPA)"]
    VCLI["Verifier CLI Độc lập\n(apps/verifier-cli)"]
  end

  subgraph Backend["Backend Modular Monolith (apps/api :3000)"]
    API["NestJS REST /v1\nAuth, RBAC, Idempotency, Swagger"]
    MODS["Domain Modules\nOrg, Course, Learner, Batch,\nCredential, Issuance, Verification, Audit"]
    METRICS["Observability\nGET /v1/metrics (Prometheus)"]
  end

  subgraph DataInfra["Lưu trữ Off-chain & Hàng đợi"]
    PG[("PostgreSQL 16\n13 bảng nghiệp vụ & indexer")]
    OBJ[("Private Object Storage\nLocal / S3-compatible (PDF & JSON)")]
    REDIS[("Redis 7 / BullMQ\ncertchain-publish-tx\ncertchain-revoke-tx")]
    PROM["Prometheus\n(infra/prometheus.yml)"]
  end

  subgraph AsyncWorker["Worker / Indexer (workers/chain-worker :3001)"]
    WKR["ChainReconciler\nĐối chiếu receipt, backfill checkpoint\nGET /health, GET /metrics"]
  end

  subgraph Blockchain["Mạng Blockchain EVM"]
    RPC["EVM JSON-RPC\n(Anvil 31337 / Base Sepolia 84532)"]
    SC["Smart Contract\nCertChainRegistry.sol (Ownable2Step)"]
  end

  WEB -->|"REST JSON + HttpOnly JWT Cookie"| API
  WEB <-->|"Yêu cầu ký eth_sendTransaction"| WALLET
  WALLET -->|"Giao dịch đã ký (Signed Tx)"| RPC

  API --> MODS
  API --> METRICS
  MODS --> PG
  MODS --> OBJ
  MODS -->|"Đẩy job idempotent (tx_id)"| REDIS
  MODS -->|"Đọc trạng thái / verify tx đồng bộ"| RPC

  REDIS -->|"Consumer BullMQ + backoff"| WKR
  WKR -->|"Cập nhật chain_events & checkpoint"| PG
  WKR -->|"Đọc receipt & getLogs theo block"| RPC

  VWEB -->|"Zero-API: đọc thẳng qua @certchain/verifier-sdk"| RPC
  VCLI -->|"Zero-API: đọc thẳng qua @certchain/verifier-sdk"| RPC

  PROM -->|"Scrape /v1/metrics & :3001/metrics"| METRICS
  PROM --> WKR
  RPC <--> SC
```

**Nguồn triển khai chính:** [`apps/api/src/app.module.ts`](../apps/api/src/app.module.ts), [`workers/chain-worker/src/main.ts`](../workers/chain-worker/src/main.ts), [`contracts/src/CertChainRegistry.sol`](../contracts/src/CertChainRegistry.sol).

---

## 2. Bản đồ Phụ thuộc Monorepo & Phân tách SOLID

Các package lõi được tách rạch ròi để tái sử dụng đồng bộ giữa API, Worker, Web Portal và Verifier độc lập. Sau đợt tái cấu trúc SOLID (`T-041`), `@certchain/blockchain` tách `BlockchainGateway` thành 4 interface chuyên biệt (ISP), `BatchesService` đóng vai trò facade điều phối các service nhỏ (SRP), và `apps/web` tách toàn bộ state/side-effect ra các custom hooks.

```mermaid
flowchart TB
  subgraph Apps["Ứng dụng & Tiến trình chạy"]
    WEB["apps/web\n(React + Vite + hooks/)"]
    API["apps/api\n(NestJS Modular Monolith)"]
    WKR["workers/chain-worker\n(BullMQ + ChainReconciler)"]
    VCLI["apps/verifier-cli\n(certchain-verify CLI)"]
    VWEB["apps/verifier-web\n(Static SPA độc lập)"]
  end

  subgraph ApiSolid["Tách SRP trong apps/api (batches & ports)"]
    BFAC["BatchesService (Facade)"]
    BENT["BatchEntriesService"]
    BLIF["BatchLifecycleService"]
    BPUB["BatchPublishService"]
    PORTS["Ports (DIP)\nID_GENERATOR_PORT, CLOCK_PORT,\nISSUANCE_PORT, OBJECT_STORAGE_PORT"]
    BFAC --> BENT
    BFAC --> BLIF
    BFAC --> BPUB
  end

  subgraph Packages["Thư viện dùng chung (packages/)"]
    CC["@certchain/credential-core\nNFC, JCS RFC 8785, Keccak-256,\nStandardMerkleTree, SHA-256 PDF"]
    PDF["@certchain/pdf\nfontkit + dejavu-fonts-ttf + QR vector"]
    VSDK["@certchain/verifier-sdk\nĐộng cơ xác minh 11 bước"]
    SHD["@certchain/shared\nHằng số & kiểu dùng chung"]
  end

  subgraph IspBlockchain["@certchain/blockchain (ISP — 4 Interface)"]
    BWR["BlockchainWalletReader\n(isAuthorizedWallet, getAuthorizedWallet)"]
    BSR["BlockchainStateReader\n(getOnChainBatch, isLeafRevoked)"]
    BTV["BlockchainTxVerifier\n(verifyTransactionSubmission)"]
    BER["BlockchainEventReader\n(getLatestBlockNumber, getRegistryEvents)"]
    BGW["EvmBlockchainGateway (viem)\n& MockBlockchainGateway"]
    BGW -.->|implements| BWR
    BGW -.->|implements| BSR
    BGW -.->|implements| BTV
    BGW -.->|implements| BER
  end

  subgraph Contracts["Smart Contracts (contracts/)"]
    SOL["CertChainRegistry.sol\n& ICertChainRegistry.sol"]
    ABI["abi/CertChainRegistry.abi.json"]
    SOL --> ABI
  end

  API --> ApiSolid
  API --> CC
  API --> PDF
  API --> IspBlockchain
  API --> SHD

  WKR --> IspBlockchain
  WKR --> SHD

  VCLI --> VSDK
  VWEB --> VSDK
  VWEB --> CC

  VSDK --> CC
  VSDK --> BSR
  PDF --> CC
  IspBlockchain --> ABI
  WEB -->|"EIP-1193 + REST /v1"| API
```

**Nguồn triển khai chính:** [`packages/blockchain/src/types.ts`](../packages/blockchain/src/types.ts), [`apps/api/src/modules/batches/batches.service.ts`](../apps/api/src/modules/batches/batches.service.ts), [`apps/web/src/hooks/index.ts`](../apps/web/src/hooks/index.ts).

---

## 3. Mô hình Dữ liệu Quan hệ Chi tiết (ERD — 13 Bảng)

Toàn bộ dữ liệu nghiệp vụ off-chain nằm trong PostgreSQL 16 theo [`schema.prisma`](../apps/api/prisma/schema.prisma) với 13 model. Smart contract chỉ giữ định danh tối thiểu (`issuerId`, `batchId`, `merkleRoot`, `leaf`, `activeWallet`, `revokedAt`).

```mermaid
erDiagram
  ORGANIZATION {
    string id PK
    string code UK
    string legal_name
    string display_name
    string verification_ref
    enum status
    datetime created_at
  }

  USER {
    string id PK
    string organization_id FK
    string learner_id UK
    string email UK
    string password_hash
    enum role
    enum status
  }

  ISSUER_WALLET {
    string id PK
    string organization_id FK
    int chain_id
    string address
    enum status
    datetime authorized_at
    datetime revoked_at
  }

  COURSE {
    string id PK
    string organization_id FK
    string code
    string name
    string version
    int duration_hours
    enum status
  }

  LEARNER {
    string id PK
    string organization_id FK
    string subject_ref
    string display_name
    string cohort
    string contact_ref
  }

  BATCH {
    string id PK
    string code UK
    string organization_id FK
    string course_id FK
    string title
    enum status
    int entry_count
    string merkle_root
    string input_digest
    int anchor_chain_id
    string anchor_registry_address
    string created_by_id FK
    string approved_by_id FK
    string reissue_of_credential_id
  }

  BATCH_ENTRY {
    string id PK
    string batch_id FK
    string learner_id FK
    string credential_id UK
    string credential_code UK
    string pdf_object_key
    string pdf_sha256
    enum validation_status
    json payload_json
    string payload_digest
    string leaf
    json proof_json
  }

  CREDENTIAL {
    string id PK
    string code UK
    string organization_id FK
    string batch_id FK
    string batch_entry_id UK
    string learner_id FK
    enum status
    string payload_digest
    string leaf
    string pdf_sha256
    string pdf_object_key
    string package_object_key
    string reissued_from_id UK
    datetime revoked_at
  }

  BLOCKCHAIN_TRANSACTION {
    string id PK
    enum operation
    int chain_id
    string registry_address
    string organization_id FK
    string batch_id FK
    string credential_id FK
    string wallet_address
    string idempotency_key
    string tx_hash
    enum status
    int block_number
    int retry_count
    string correlation_id
  }

  CHAIN_EVENT {
    string id PK
    int chain_id
    string contract_address
    int block_number
    string tx_hash
    int log_index
    string event_name
    json payload_json
    datetime processed_at
  }

  INDEXER_CHECKPOINT {
    string id PK
    int chain_id
    string contract_address
    int last_processed_block
    int last_processed_log_index
    datetime last_synced_at
  }

  IDEMPOTENCY_RECORD {
    string id PK
    string scope
    string key
    string request_hash
    int status_code
    json response_json
  }

  AUDIT_LOG {
    string id PK
    string actor_user_id FK
    string organization_id FK
    string action
    string aggregate_type
    string aggregate_id
    string correlation_id
    json metadata_redacted
  }

  ORGANIZATION ||--o{ USER : "quản lý nhân sự / học viên"
  ORGANIZATION ||--o{ ISSUER_WALLET : "ủy quyền ví"
  ORGANIZATION ||--o{ COURSE : "sở hữu khóa học"
  ORGANIZATION ||--o{ LEARNER : "quản lý học viên"
  ORGANIZATION ||--o{ BATCH : "tạo lô"
  ORGANIZATION ||--o{ CREDENTIAL : "phát hành"
  ORGANIZATION ||--o{ BLOCKCHAIN_TRANSACTION : "gửi giao dịch"
  ORGANIZATION ||--o{ AUDIT_LOG : "phạm vi truy vết"

  LEARNER ||--o| USER : "liên kết tài khoản HOLDER"
  USER ||--o{ BATCH : "tạo (created_by)"
  USER ||--o{ BATCH : "duyệt (approved_by)"
  USER ||--o{ AUDIT_LOG : "thực hiện"

  COURSE ||--o{ BATCH : "nhóm theo khóa học"
  BATCH ||--o{ BATCH_ENTRY : "chứa dòng nhập"
  LEARNER ||--o{ BATCH_ENTRY : "có mặt trong"
  BATCH ||--o{ CREDENTIAL : "sinh chứng chỉ"
  LEARNER ||--o{ CREDENTIAL : "nhận chứng chỉ"
  BATCH_ENTRY ||--o| CREDENTIAL : "đóng băng tạo 1-1"
  CREDENTIAL ||--o| CREDENTIAL : "cấp lại (reissued_from)"
  BATCH ||--o{ BLOCKCHAIN_TRANSACTION : "PUBLISH_BATCH"
  CREDENTIAL ||--o{ BLOCKCHAIN_TRANSACTION : "REVOKE_CREDENTIAL"
```

### Tóm tắt Ranh giới Dữ liệu On-chain vs Off-chain

| Nhóm dữ liệu | Lưu Off-chain (`PostgreSQL` / `Object Storage`) | Lưu On-chain (`CertChainRegistry.sol`) |
| --- | --- | --- |
| Tổ chức & Ví | `organizations`, `issuer_wallets`, `users` (`passwordHash`, `role`) | `_issuers[issuerKey]` (`issuerId`, `activeWallet`, `status`), `_walletToIssuer[wallet]` |
| Khóa học & Học viên | `courses`, `learners` (`subjectRef`, `displayName`, `contactRef`) | **Không lưu** (Zero PII on-chain) |
| Lô & Chứng chỉ | `batches`, `batch_entries` (`payloadJson`, `proofJson`), `credentials`, PDF bytes | `_batches[batchKey]` (`batchId`, `issuerId`, `merkleRoot`, `publishedBy`, `publishedAt`) |
| Thu hồi & Sự kiện | `revocationReason`, `blockchain_transactions`, `chain_events`, `indexer_checkpoints`, `audit_logs` | `_revokedAt[batchKey][leaf]` (`uint64`) và Events (`BatchPublished`, `CredentialRevoked`) |

---

## 4. Biểu đồ Use Case & Ma trận Phân quyền RBAC

Hệ thống định nghĩa 5 vai trò người dùng (`Role` enum trong [`schema.prisma`](../apps/api/prisma/schema.prisma#L10-L16)) cùng các tác nhân công khai và hạ tầng cho 10 Use Case đã triển khai (`UC-01` → `UC-10`, xem [`use-cases.md`](use-cases.md)).

```mermaid
flowchart LR
  subgraph Actors["Tác nhân hệ thống"]
    ADMIN["SYSTEM_ADMIN\n(Quản trị viên hệ thống)"]
    OP["ISSUER_OPERATOR\n(Vận hành đơn vị đào tạo)"]
    APP["ISSUER_APPROVER\n(Người phê duyệt & đóng băng)"]
    AUD["AUDITOR\n(Kiểm toán viên nội bộ)"]
    HLD["HOLDER\n(Học viên sở hữu)"]
    VER["Public Verifier\n(Nhà tuyển dụng / Bên thứ 3)"]
    WAL["Ví EIP-1193\n(Ký non-custodial)"]
    WKR["Chain Worker\n(BullMQ Indexer)"]
  end

  subgraph UseCases["Phạm vi Use Cases (UC-01 đến UC-10)"]
    UC01["UC-01: Đăng ký tổ chức\n& ủy quyền ví on-chain"]
    UC02["UC-02: Quản lý khóa học\n& nhập hồ sơ học viên"]
    UC03["UC-03: Tạo lô & nhập\ndanh sách chứng chỉ"]
    UC04["UC-04: Validate, Approve\n& Freeze snapshot lô"]
    UC05["UC-05: Publish intent,\nký ví & phát hành lô"]
    UC06["UC-06: Xem/tải gói JSON,\nPDF & QR chứng chỉ"]
    UC07["UC-07: Xác minh độc lập\n(Web / CLI / Public API)"]
    UC08["UC-08: Thu hồi 1 chứng chỉ\non-chain (1 chiều)"]
    UC09["UC-09: Cấp lại chứng chỉ\n(SUPERSEDED + BATCH-R)"]
    UC10["UC-10: Đồng bộ receipt,\nevent & backfill checkpoint"]
  end

  ADMIN --> UC01
  ADMIN --> UC07
  OP --> UC02
  OP --> UC03
  OP --> UC04
  OP --> UC05
  OP --> UC08
  OP --> UC09
  APP --> UC04
  APP --> UC05
  APP --> UC08
  APP --> UC09
  AUD --> UC06
  HLD --> UC06
  VER --> UC07
  WAL --> UC01
  WAL --> UC05
  WAL --> UC08
  WKR --> UC10
```

| Vai trò (`Role`) | Phạm vi dữ liệu | Quyền hạn cốt lõi theo mã nguồn |
| --- | --- | --- |
| `SYSTEM_ADMIN` | Toàn hệ thống | Tạo/cập nhật trạng thái tổ chức (`PENDING`/`ACTIVE`/`SUSPENDED`/`REVOKED`), gán/thu hồi `IssuerWallet`, quản trị tài khoản nhân sự & xem danh sách lô/chứng chỉ/audit. |
| `ISSUER_OPERATOR` | Theo `organizationId` | Quản lý `Course`, `Learner`, import CSV/JSON, tạo `Batch`, sửa `BatchEntry`, gọi `validate`, `publish-intent`, `revoke-intent`, `reissue` và `chain-submissions`. |
| `ISSUER_APPROVER` | Theo `organizationId` | Toàn bộ quyền thao tác lô của Operator, cộng quyền độc quyền thực hiện `POST /batches/:id/approve` và `POST /batches/:id/freeze`. |
| `AUDITOR` | Theo `organizationId` | Chỉ đọc (`GET`): xem lô, chứng chỉ, trạng thái giao dịch chuỗi, tải gói/PDF và tra cứu `AuditLog`. |
| `HOLDER` | Theo `learnerId` sở hữu | Truy cập Cổng Học viên (`GET /v1/holder/credentials`), tải chi tiết/gói JSON/PDF của chính mình (`403` nếu truy cập chéo học viên khác). |

---

## 5. Luồng Phát hành Chứng chỉ theo Lô E2E

Luồng phát hành tách biệt rõ pha chuẩn bị off-chain (`DRAFT → VALIDATED → APPROVED → FROZEN`), pha ký giao dịch non-custodial trên ví trình duyệt (`publishBatch`), và pha xác nhận/đối chiếu receipt & event `BatchPublished` trước khi chuyển chứng chỉ sang `ISSUED`.

```mermaid
sequenceDiagram
  autonumber
  actor OP as "Operator / Approver\n(apps/web)"
  participant WAL as "Ví EIP-1193\n(window.ethereum)"
  participant API as "NestJS API\n(apps/api)"
  participant DB as "PostgreSQL 16"
  participant OBJ as "Object Storage\n(PDF & JSON)"
  participant Q as "Redis / BullMQ"
  participant WKR as "Chain Worker"
  participant SC as "CertChainRegistry.sol"

  OP->>API: "POST /v1/batches + import entries (CSV/JSON)"
  API->>DB: "Lưu Batch (DRAFT) + BatchEntry (PENDING)"

  OP->>API: "POST /v1/batches/:id/validate"
  API->>API: "NFC + JCS + Keccak-256 + MerkleTree + render PDF + pdfSha256"
  API->>DB: "Bulk UNNEST cập nhật payloadDigest, leaf, proofJson (VALIDATED)"

  OP->>API: "POST /v1/batches/:id/approve (chỉ ISSUER_APPROVER)"
  API->>DB: "Khóa điều kiện trạng thái -> APPROVED"

  OP->>API: "POST /v1/batches/:id/freeze (chỉ ISSUER_APPROVER)"
  API->>API: "Xác minh lại leaf/proof/inputDigest khớp snapshot đã duyệt"
  API->>OBJ: "Lưu file PDF tất định (pdfObjectKey)"
  API->>DB: "Tạo Credential (PREPARED) + Batch -> FROZEN"

  OP->>API: "POST /v1/batches/:id/publish-intent (Idempotency-Key)"
  API->>DB: "Lưu BlockchainTransaction (AWAITING_SIGNATURE)"
  API-->>OP: "Trả calldata publishBatch(issuerId, batchId, merkleRoot)"

  OP->>WAL: "Gửi yêu cầu ký giao dịch publishBatch"
  WAL->>SC: "publishBatch(issuerId, batchId, merkleRoot)"
  SC-->>WAL: "txHash + emit BatchPublished"
  WAL-->>OP: "Trả txHash"

  OP->>API: "POST /v1/chain-submissions (txId, txHash)"
  API->>DB: "Batch -> PENDING_CHAIN, Tx -> SUBMITTED"
  API->>SC: "Kiểm tra receipt & event BatchPublished đồng bộ"

  alt "Receipt đã confirmed ngay"
    SC-->>API: "Receipt OK + Event khớp"
    API->>DB: "Tx -> CONFIRMED, Batch -> CONFIRMED, Credential -> ISSUED"
    API-->>OP: "200 OK (CONFIRMED)"
  else "Giao dịch đang chờ / RPC tạm gián đoạn"
    API->>Q: "Đẩy job idempotent (jobId = tx_<id>) vào certchain-publish-tx"
    API-->>OP: "202 Accepted (SUBMITTED / UNKNOWN)"
    Q->>WKR: "Nhận job & kiểm tra receipt/event"
    WKR->>SC: "Đọc receipt & giải mã BatchPublished"
    SC-->>WKR: "Khớp chainId, registry, issuerId, batchId, merkleRoot"
    WKR->>DB: "Tx -> CONFIRMED, Batch -> CONFIRMED, Credential -> ISSUED"
  end
```

**Nguồn triển khai chính:** [`batch-lifecycle.service.ts`](../apps/api/src/modules/batches/batch-lifecycle.service.ts), [`batch-publish.service.ts`](../apps/api/src/modules/batches/batch-publish.service.ts), [`chain-submissions.service.ts`](../apps/api/src/modules/blockchain/chain-submissions.service.ts).

---

## 6. Luồng Thu hồi 1 chiều & Cấp lại Chứng chỉ

Thu hồi chứng chỉ là thao tác **một chiều** on-chain theo `batchId + leaf + Merkle proof` để đảm bảo chứng chỉ đã thu hồi không thể bị ẩn trạng thái. Khi cần chỉnh sửa thông tin hoặc gia hạn, Issuer thực hiện **cấp lại (`reissue`)** để sinh một lô mới (`BATCH-R-*`) và đánh dấu chứng chỉ cũ thành `SUPERSEDED`.

```mermaid
sequenceDiagram
  autonumber
  actor ISS as "Issuer Operator / Approver"
  participant WAL as "Ví EIP-1193"
  participant API as "NestJS API"
  participant DB as "PostgreSQL 16"
  participant Q as "Redis / BullMQ"
  participant WKR as "Chain Worker"
  participant SC as "CertChainRegistry.sol"

  rect rgb(240, 249, 255)
    Note over ISS,SC: "Luồng A — Thu hồi chứng chỉ (UC-08, một chiều)"
    ISS->>API: "POST /v1/credentials/:id/revoke-intent (reason, Idempotency-Key)"
    API->>DB: "Kiểm tra orgScope, batch CONFIRMED, status = ISSUED"
    API-->>ISS: "Trả calldata revokeCredential(batchId, leaf, proof)"
    ISS->>WAL: "Ký giao dịch thu hồi"
    WAL->>SC: "revokeCredential(batchId, leaf, proof)"
    SC->>SC: "Kiểm tra activeWallet, MerkleProof.verifyCalldata & chưa revoke"
    SC-->>WAL: "txHash + emit CredentialRevoked"
    ISS->>API: "POST /v1/chain-submissions (txId, txHash)"
    alt "Cần theo dõi bất đồng bộ"
      API->>Q: "Enqueue certchain-revoke-tx"
      Q->>WKR: "Đối chiếu receipt & CredentialRevoked"
      WKR->>DB: "Credential -> REVOKED (revokedAt, revocationReason)"
    else "Xác nhận đồng bộ thành công"
      API->>DB: "Credential -> REVOKED (revokedAt, revocationReason)"
    end
  end

  rect rgb(248, 250, 252)
    Note over ISS,SC: "Luồng B — Cấp lại chứng chỉ (UC-09, tạo BATCH-R-*)"
    ISS->>API: "POST /v1/credentials/:id/reissue (Idempotency-Key)"
    API->>DB: "Tạo Batch mới BATCH-R-* gắn reissueOfCredentialId + BatchEntry mới"
    API-->>ISS: "Trả Batch DRAFT mới"
    Note over ISS,SC: "Batch mới đi qua validate -> approve -> freeze -> publishBatch"
    SC-->>API: "Batch mới CONFIRMED"
    API->>DB: "Chứng chỉ mới -> ISSUED (reissuedFromId), chứng chỉ cũ -> SUPERSEDED"
  end
```

**Nguồn triển khai chính:** [`credentials.controller.ts`](../apps/api/src/modules/credentials/credentials.controller.ts), [`credentials.service.ts`](../apps/api/src/modules/credentials/credentials.service.ts), [`CertChainRegistry.sol`](../contracts/src/CertChainRegistry.sol#L164-L193).

---

## 7. Pipeline Mật mã, Cây Merkle & Parity TypeScript ↔ Solidity

Mọi phép chuẩn hóa, băm JCS RFC 8785, gắn ngữ cảnh domain vào Merkle leaf và đối chiếu nhánh chứng minh giữa `@certchain/credential-core` (TypeScript) và `CertChainRegistry.sol` (Solidity) cho ra kết quả khớp đến từng byte, được kiểm chứng tự động qua fixture [`merkle-v1.json`](../packages/credential-core/fixtures/merkle-v1.json).

```mermaid
flowchart TB
  RAW["Dữ liệu thô chứng chỉ\n(holder, courseName, result, issuedAt, expiresAt, nonce)"]
  PDFBYTES["File PDF A4 tất định\n(@certchain/pdf: fontkit + QR vector)"]

  NORM["1. Chuẩn hóa đầu vào\ntrim() + Unicode NFC + UTC RFC 3339 (giây)"]
  PDFHASH["pdfSha256 = SHA256(pdfBytes)"]

  PAYLOAD["2. CredentialPayload\n(Không chứa proof và txHash)"]
  JCS["3. Sắp xếp khóa tất định\nJCS RFC 8785"]
  PDIGEST["4. payloadDigest =\nKeccak256(UTF8(JCS(payload)))"]
  IDIGEST["4b. inputDigest theo lô =\nKeccak256(JCS(sort(payloadDigests)))"]

  LEAF["5. Domain-Separated Double-Hashed Leaf\nKeccak256(Keccak256(abi.encode(\nchainId, registryAddress, issuerId, batchId, payloadDigest)))"]

  TREE["6. OpenZeppelin StandardMerkleTree\nCặp node sắp xếp tăng dần theo byte32"]
  ROOT["merkleRoot\n(Neo on-chain qua publishBatch)"]
  SOL["CertChainRegistry.sol\ncomputeLeaf() & MerkleProof.verifyCalldata()"]

  RAW --> NORM
  PDFBYTES --> PDFHASH
  NORM --> PAYLOAD
  PDFHASH --> PAYLOAD
  PAYLOAD --> JCS
  JCS --> PDIGEST
  PDIGEST --> IDIGEST
  PDIGEST --> LEAF
  LEAF --> TREE
  TREE --> ROOT
  ROOT <-->|"Parity 100% (MerkleParityTest)"| SOL
```

### Các công thức chuẩn hóa lõi

$$\text{payloadDigest} = \mathrm{Keccak256}\Big(\mathrm{UTF8}\Big(\mathrm{JCS}_{\mathrm{RFC8785}}\big(\mathrm{NFC}(\text{normalizePayload}(P))\big)\Big)\Big)$$

$$\text{leaf} = \mathrm{Keccak256}\Big(\mathrm{Keccak256}\big(\mathrm{abi.encode}(\text{chainId},\ \text{registryAddress},\ \text{issuerId},\ \text{batchId},\ \text{payloadDigest})\big)\Big)$$

$$\text{pdfSha256} = \mathrm{SHA256}(\text{pdfBytes})$$

**Nguồn triển khai chính:** [`packages/credential-core/src/canonical.ts`](../packages/credential-core/src/canonical.ts), [`packages/credential-core/src/digest.ts`](../packages/credential-core/src/digest.ts), [`packages/credential-core/src/merkle.ts`](../packages/credential-core/src/merkle.ts), [`CertChainRegistry.sol`](../contracts/src/CertChainRegistry.sol#L239-L262).

---

## 8. Quy trình Xác minh Độc lập 11 Bước & Cơ chế Fail-Closed

Động cơ `@certchain/verifier-sdk` thực thi tuần tự 11 bước kiểm tra trên gói chứng chỉ JSON (và file PDF tùy chọn) với nguyên tắc **Fail-Closed**: bất kỳ sự cố RPC nào không đọc được trạng thái bắt buộc đều trả về `INCOMPLETE` (CLI mã thoát `2`; Backend API trả `INDETERMINATE`), **tuyệt đối không** trả `VALID`.

```mermaid
flowchart TD
  IN["Đầu vào: Gói JSON (payload + anchor + proof)\n+ Trust Config + PDF tùy chọn"]
  S1["Bước 1: json_structure\nKiểm tra cấu trúc JSON hợp lệ"]
  S2["Bước 2: schema_limits\nKiểm tra trường bắt buộc & kích thước <= 64 KB"]
  S3["Bước 3: trusted_config\nĐối chiếu chainId & registryAddress trong allowlist"]
  S4["Bước 4: canonical_digest\nNFC + JCS RFC 8785 -> tính lại payloadDigest"]
  S5["Bước 5: leaf_recomputation\nTính lại leaf từ chainId, registry, issuerId, batchId, digest"]
  S6["Bước 6: merkle_proof\nXác minh proof khớp root khai báo"]
  S7["Bước 7: on_chain_root\nGọi EVM RPC getBatch(batchId)"]
  S8["Bước 8: issuer_batch_match\nSo sánh merkleRoot & issuerId on-chain"]
  S9["Bước 9: expiry\nKiểm tra thời hạn hiệu lực (expiresAt)"]
  S10["Bước 10: revocation\nGọi EVM RPC isRevoked(batchId, leaf)"]
  S11["Bước 11: pdf_sha256\nNếu có file PDF, đối chiếu SHA-256"]

  R_VAL["VALID\n(CLI exit 0)"]
  R_INV["INVALID\n(CLI exit 1 — Dữ liệu/Proof/Root/PDF sai)"]
  R_EXP["EXPIRED\n(CLI exit 1 — Quá hạn)"]
  R_REV["REVOKED\n(CLI exit 1 — Đã thu hồi on-chain)"]
  R_INC["INCOMPLETE\n(CLI exit 2 / API INDETERMINATE — Lỗi RPC)"]

  IN --> S1
  S1 -->|PASS| S2
  S1 -->|FAIL| R_INV
  S2 -->|PASS| S3
  S2 -->|FAIL| R_INV
  S3 -->|PASS| S4
  S3 -->|FAIL| R_INV
  S4 -->|PASS| S5
  S4 -->|FAIL| R_INV
  S5 -->|PASS| S6
  S5 -->|FAIL| R_INV
  S6 -->|PASS| S7
  S6 -->|FAIL| R_INV

  S7 -->|PASS| S8
  S7 -->|FAIL / Batch không tồn tại| R_INV
  S7 -->|UNAVAILABLE / Timeout| R_INC

  S8 -->|PASS| S9
  S8 -->|FAIL| R_INV

  S9 -->|PASS| S10
  S9 -->|FAIL / Hết hạn| R_EXP

  S10 -->|PASS / Chưa thu hồi| S11
  S10 -->|FAIL / Đã thu hồi| R_REV
  S10 -->|UNAVAILABLE / Timeout| R_INC

  S11 -->|PASS hoặc bỏ qua| R_VAL
  S11 -->|FAIL / Sai 1 byte PDF| R_INV
```

**Nguồn triển khai chính:** [`packages/verifier-sdk/src/verify.ts`](../packages/verifier-sdk/src/verify.ts), [`apps/verifier-cli/src/cli.ts`](../apps/verifier-cli/src/cli.ts), [`apps/api/src/modules/verification/verification.service.ts`](../apps/api/src/modules/verification/verification.service.ts).

---

## 9. Các Máy Trạng thái Vòng đời (State Machines)

Bốn thực thể lõi của CertChain được bảo vệ bằng khóa cập nhật có điều kiện (`updateMany` / `SELECT ... FOR UPDATE`) và chuyển trạng thái tường minh theo [`schema.prisma`](../apps/api/prisma/schema.prisma).

### 9.1 Trạng thái Lô chứng chỉ (`BatchStatus`)

```mermaid
stateDiagram-v2
  [*] --> DRAFT : "Tạo lô hoặc import CSV/JSON"
  DRAFT --> VALIDATED : "POST /validate (tất cả dòng hợp lệ)"
  VALIDATED --> DRAFT : "validate phát hiện lỗi dòng"
  VALIDATED --> VALIDATED : "Sửa/import dòng rồi validate lại"
  VALIDATED --> APPROVED : "POST /approve (chỉ ISSUER_APPROVER)"
  APPROVED --> FROZEN : "POST /freeze (xác minh snapshot & khóa bất biến)"
  FROZEN --> PENDING_CHAIN : "Gửi txHash qua /publish hoặc /chain-submissions"
  PENDING_CHAIN --> CONFIRMED : "Receipt OK + Event BatchPublished khớp"
  PENDING_CHAIN --> FAILED : "Tx revert / mismatch / ví từ chối"
  FAILED --> PENDING_CHAIN : "Retry cùng merkleRoot & Idempotency-Key mới"
  CONFIRMED --> [*]
```

### 9.2 Trạng thái Chứng chỉ (`CredentialStatus`)

```mermaid
stateDiagram-v2
  [*] --> PREPARED : "Tạo khi Batch đạt FROZEN"
  PREPARED --> ISSUED : "Batch đạt CONFIRMED"
  ISSUED --> REVOKED : "Thu hồi 1 chiều (revoke / revoke-intent CONFIRMED)"
  ISSUED --> SUPERSEDED : "Cấp lại (Batch reissue BATCH-R-* đạt CONFIRMED)"
  REVOKED --> [*]
  SUPERSEDED --> [*]
```

### 9.3 Trạng thái Tổ chức (`OrganizationStatus`)

```mermaid
stateDiagram-v2
  [*] --> PENDING : "SYSTEM_ADMIN đăng ký tổ chức"
  PENDING --> ACTIVE : "Xác minh hợp lệ"
  PENDING --> SUSPENDED : "Tạm đình chỉ"
  PENDING --> REVOKED : "Thu hồi vĩnh viễn"
  ACTIVE --> SUSPENDED : "Tạm khóa phát hành"
  SUSPENDED --> ACTIVE : "Mở khóa lại"
  ACTIVE --> REVOKED : "Thu hồi vĩnh viễn + gỡ activeWallet"
  SUSPENDED --> REVOKED : "Thu hồi vĩnh viễn + gỡ activeWallet"
  REVOKED --> [*]
```

### 9.4 Trạng thái Giao dịch Blockchain (`BlockchainTxStatus`)

```mermaid
stateDiagram-v2
  [*] --> CREATED : "Khởi tạo bản ghi giao dịch"
  CREATED --> AWAITING_SIGNATURE : "publish-intent / revoke-intent"
  AWAITING_SIGNATURE --> SUBMITTED : "Nhận txHash từ ví qua /chain-submissions"
  AWAITING_SIGNATURE --> FAILED : "Người dùng từ chối ký trên ví"
  SUBMITTED --> CONFIRMED : "Receipt thành công + Event khớp"
  SUBMITTED --> UNKNOWN : "RPC timeout / tạm không truy cập được"
  SUBMITTED --> FAILED : "Tx revert hoặc sai tham số event"
  UNKNOWN --> CONFIRMED : "Worker / Poll kiểm tra lại thành công"
  UNKNOWN --> FAILED : "Worker / Poll phát hiện revert hoặc mismatch"
  CONFIRMED --> [*]
  FAILED --> [*]
```

**Nguồn triển khai chính:** [`batch-lifecycle.service.ts`](../apps/api/src/modules/batches/batch-lifecycle.service.ts), [`organizations.service.ts`](../apps/api/src/modules/organizations/organizations.service.ts), [`chain-submissions.service.ts`](../apps/api/src/modules/blockchain/chain-submissions.service.ts).

---

## 10. Kiến trúc Triển khai Docker Compose & Phục hồi Worker/Indexer

### 10.1 Topology Triển khai Production & Demo Local EVM

Cấu hình [`docker-compose.prod.yml`](../infra/docker-compose.prod.yml) đóng gói toàn bộ 8 dịch vụ trên mạng nội bộ `certchain-net` cùng 3 volume bền vững (`certchain_prod_pgdata`, `certchain_prod_redis`, `certchain_prod_storage`), tách biệt hoàn toàn cổng Web chính (`:8080`) và Verifier Web tĩnh độc lập (`:8081`).

```mermaid
flowchart LR
  USER["Trình duyệt & Ví EIP-1193"]

  subgraph DockerNet["Docker Network (certchain-net)"]
    WEB["web (Nginx + React SPA)\nPort host :8080"]
    VWEB["verifier-web (Nginx Static SPA)\nPort host :8081"]
    API["api (NestJS :3000)\nprisma migrate deploy on boot"]
    WKR["worker (@certchain/chain-worker)\nHealth/Metrics :3001"]
    PG[("postgres (PostgreSQL 16)\nVol: certchain_prod_pgdata")]
    RDS[("redis (Redis 7)\nVol: certchain_prod_redis")]
    STR[("Vol: certchain_prod_storage\nPrivate PDFs")]

    subgraph LocalEvm["Profile: local-evm"]
      ANV["anvil (Local EVM :8545)\nChain ID 31337"]
      DEP["contract-deployer (one-shot)\nDeploy CertChainRegistry.sol"]
    end
  end

  EXTRPC["Testnet / EVM RPC ngoài\n(vd: Base Sepolia 84532)"]

  USER -->|"HTTP :8080"| WEB
  USER -->|"HTTP :8081"| VWEB
  WEB -->|"/v1/* reverse proxy"| API
  API --> PG
  API --> RDS
  API --> STR
  WKR --> PG
  WKR --> RDS
  API -->|"JSON-RPC"| ANV
  API -->|"JSON-RPC"| EXTRPC
  WKR -->|"JSON-RPC"| ANV
  WKR -->|"JSON-RPC"| EXTRPC
  DEP -->|"Deploy & Exited (0)"| ANV
  VWEB -->|"Direct JSON-RPC (Zero API)"| ANV
  VWEB -->|"Direct JSON-RPC (Zero API)"| EXTRPC
```

### 10.2 Cơ chế Phục hồi Worker, Retry Backoff & Checkpoint Backfill

Khi RPC gián đoạn hoặc Worker khởi động lại, `ChainReconciler` đảm bảo không bao giờ xác nhận nhầm (`CONFIRMED`) giao dịch chưa đọc được receipt, đồng thời quét bù theo `indexer_checkpoints` và chống ghi trùng sự kiện bằng khóa duy nhất `(chain_id, contract_address, tx_hash, log_index)`.

```mermaid
sequenceDiagram
  autonumber
  participant API as "Backend API"
  participant RDS as "Redis / BullMQ"
  participant WKR as "ChainReconciler\n(chain-worker)"
  participant DB as "PostgreSQL 16"
  participant RPC as "EVM JSON-RPC"

  Note over API,RPC: "Pha 1: Xử lý job với Retry Backoff khi RPC lỗi"
  API->>RDS: "Enqueue jobId = tx_<id>"
  RDS->>WKR: "Dispatch job"
  WKR->>RPC: "verifyTransactionSubmission(txHash)"
  RPC--xWKR: "Timeout / Mất kết nối (UNAVAILABLE)"
  WKR->>DB: "Tăng retry_count, giữ status = UNKNOWN/SUBMITTED"
  WKR-->>RDS: "Ném RetryableChainError -> BullMQ exponential backoff"

  Note over WKR,RPC: "Pha 2: Khởi động lại & Checkpoint Backfill chống trùng"
  WKR->>DB: "Đọc indexer_checkpoints (last_processed_block, last_processed_log_index)"
  WKR->>RPC: "getLatestBlockNumber()"
  loop "Từng chunk INDEXER_BLOCK_CHUNK_SIZE"
    WKR->>RPC: "getRegistryEvents(fromBlock..toBlock)"
    RPC-->>WKR: "DecodedChainEvent[] (BatchPublished, CredentialRevoked)"
    WKR->>DB: "createMany chain_events (skipDuplicates trên chain_id+contract+txHash+logIndex)"
    WKR->>DB: "Chỉ xử lý bản ghi processed_at IS NULL -> cập nhật Batch/Credential + set processed_at"
    WKR->>DB: "Cập nhật indexer_checkpoints tới block & logIndex mới nhất"
  end
```

**Nguồn triển khai chính:** [`infra/docker-compose.prod.yml`](../infra/docker-compose.prod.yml), [`workers/chain-worker/src/reconciler.ts`](../workers/chain-worker/src/reconciler.ts), [`docs/worker-indexer.md`](worker-indexer.md).
