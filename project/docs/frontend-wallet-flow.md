# Frontend Wallet Integration, Pagination & Verification Flow (T-006)

## 1. EIP-1193 Wallet Adapter (`src/services/wallet.ts`)
- Connects directly to `window.ethereum` via standard EIP-1193 RPC methods (`eth_accounts`, `eth_requestAccounts`, `eth_chainId`, `wallet_switchEthereumChain`, `eth_sendTransaction`).
- Subscribes to `accountsChanged` and `chainChanged` events and keeps connection state solely in React memory (`localStorage`/`sessionStorage` are never used).
- Enforces strict Chain ID and authorized issuer wallet address validation before broadcasting transactions.
- Handles EIP-1193 rejection (`4001` / user denied) by notifying backend `/v1/chain-submissions` with `{ rejected: true }` so the batch or credential can be retried idempotently.

## 2. Mode Awareness (`GET /v1/health`)
- On workspace load, the frontend queries `GET /v1/health` and stores `issuanceMode`: `OFF_CHAIN | MOCK | EVM`.
- **`OFF_CHAIN`**: retains direct `/batches/:id/publish` and `/credentials/:id/revoke` calls.
- **`MOCK` / `EVM`**: enables `publish-intent` → EIP-1193 signature → `chain-submissions` (with polling for HTTP `202 SUBMITTED` until `CONFIRMED`/`FAILED`) and `revoke-intent` → EIP-1193 signature → `chain-submissions`.
- **`PublicVerifierPage`**: verdict copy dynamically reflects actual check statuses (`on_chain_anchor`: `PASS` vs `SKIPPED` vs `UNAVAILABLE`) without claiming on-chain verification when skipped.

## 3. Server-Side Pagination & Removal of N+1 Fetching
- Removed N+1 `Promise.all(batches.map(getBatch))` fan-out from `loadWorkspace`.
- `getBatch(batchId)` is lazy-loaded only for the currently selected batch.
- Lists (`batches`, `credentials`, `learners`, `audit`) use server-side page parameters and render real totals from `meta` (`{ page, pageSize, total }`).

## 4. Playwright End-to-End Runner (`scripts/run-e2e.mjs` + `e2e/app.spec.ts`)
- Command: `npm --prefix project/apps/web run test:e2e`.
- Spawns local Foundry `anvil`, deploys `CertificateRegistry.sol`, resets and seeds `certchain_test` database, runs compiled `apps/api` in `ISSUANCE_MODE=evm` + Vite frontend, and injects a test EIP-1193 bridge in Playwright Chromium to verify the entire admin + issuer + verifier lifecycle end-to-end.
