# Worker & EVM Event Indexer (`@certchain/chain-worker`)

Worker độc lập (`project/workers/chain-worker`) chịu trách nhiệm theo dõi bất đồng bộ các giao dịch blockchain (`publishBatch`, `revokeCredential`), đối chiếu receipt/event, đồng bộ ngược các sự kiện bỏ sót theo checkpoint và tự động phục hồi sau sự cố RPC hoặc khởi động lại tiến trình.

## 1. Kiến trúc & Hàng đợi

- **BullMQ + Redis:** Sử dụng 2 hàng đợi tách biệt:
  - `certchain-publish-tx` (`PUBLISH_BATCH`)
  - `certchain-revoke-tx` (`REVOKE_CREDENTIAL`)
- Khi Backend API (`ChainSubmissionsService`) nhận `txHash` mà `verifyTransactionSubmission` trả về `PENDING` hoặc `UNAVAILABLE`, API lưu bản ghi `SUBMITTED`/`UNKNOWN` kèm `correlationId` và đẩy job idempotent (`jobId = tx_<transactionId>`) vào hàng đợi tương ứng để worker theo dõi bằng exponential backoff.
- **Tài khoản & Khóa:** Worker chỉ dùng RPC đọc công khai (`EvmBlockchainGateway` / `MockBlockchainGateway`), không giữ private key.

## 2. Checkpoint, Idempotency & Phục hồi

1. **Chống trùng sự kiện:** Bảng `chain_events` áp dụng khóa duy nhất `(chain_id, contract_address, tx_hash, log_index)`. Mọi lần quét lại hoặc đọc bù sự kiện đều dùng `createMany(..., skipDuplicates: true)` và chỉ cập nhật trạng thái nghiệp vụ một lần khi bản ghi sự kiện chưa được xử lý (`processed_at IS NULL`).
2. **Checkpoint theo block:** Bảng `indexer_checkpoints` lưu `(chain_id, contract_address, last_processed_block, last_processed_log_index, last_synced_at)`. Khi worker dừng và khởi động lại, `ChainReconciler` đọc bù từ `last_processed_block` đến block mới nhất theo từng lô `INDEXER_BLOCK_CHUNK_SIZE`.
3. **An toàn khi lỗi RPC:** Nếu RPC timeout hoặc mất kết nối, `ChainReconciler` tăng `retry_count`, giữ giao dịch ở `UNKNOWN`/`SUBMITTED` (tuyệt đối không chuyển `Batch` sang `CONFIRMED`) và ném `RetryableChainError` để BullMQ thử lại theo lịch backoff.
4. **Endpoints quan sát:** HTTP server trên `WORKER_HEALTH_PORT` (mặc định `3001`) cung cấp:
   - `GET /health`: Trạng thái kết nối PostgreSQL, Redis, checkpoint hiện tại và snapshot metrics.
   - `GET /metrics`: Số liệu định dạng Prometheus (`certchain_worker_jobs_processed_total`, `certchain_worker_retries_total`, `certchain_worker_events_indexed_total`, `certchain_worker_events_deduplicated_total`, `certchain_worker_last_indexed_block`, `certchain_worker_last_recovery_duration_ms`).

## 3. Lệnh chạy & Kiểm thử

```powershell
# 1. Chạy PostgreSQL & Redis dev
docker compose -f project/infra/docker-compose.yml up -d --wait

# 2. Chạy unit tests reconciler (trên certchain_test)
npm.cmd test --workspace @certchain/chain-worker

# 3. Chạy live recovery E2E với Anvil + Postgres + Redis
cd f:\DATN\project\workers\chain-worker
node scripts/verify-worker-recovery.mjs
```
