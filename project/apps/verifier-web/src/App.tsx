import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  computePdfSha256,
  parseTrustConfig,
  verifyCredentialPackage,
  type TrustConfig,
  type VerificationResult,
  type VerifierStatus,
} from "@certchain/verifier-sdk";

const STATUS_DISPLAY: Record<
  VerifierStatus,
  { badge: string; title: string; tone: "valid" | "warn" | "danger" }
> = {
  VALID: {
    badge: "HỢP LỆ (VALID)",
    title: "Chứng chỉ hợp lệ (Đã xác minh trực tiếp qua EVM RPC)",
    tone: "valid",
  },
  INVALID: {
    badge: "KHÔNG HỢP LỆ (INVALID)",
    title: "Bằng chứng mật mã, cấu hình tin cậy, gốc Merkle hoặc PDF không khớp",
    tone: "danger",
  },
  REVOKED: {
    badge: "ĐÃ THU HỒI (REVOKED)",
    title: "Chứng chỉ đã bị thu hồi trên Smart Contract",
    tone: "danger",
  },
  EXPIRED: {
    badge: "ĐÃ HẾT HẠN (EXPIRED)",
    title: "Chứng chỉ đã vượt quá thời hạn hiệu lực",
    tone: "warn",
  },
  INCOMPLETE: {
    badge: "CHƯA HOÀN TẤT (INCOMPLETE)",
    title: "Không đọc được trạng thái bắt buộc từ EVM RPC (không thể kết luận VALID)",
    tone: "warn",
  },
};

export function App() {
  const [chainIdInput, setChainIdInput] = useState<string>("31337");
  const [registryInput, setRegistryInput] = useState<string>(
    "0x5fbdb2315678afecb367f032d93f642f64180aa3",
  );
  const [rpcUrlInput, setRpcUrlInput] = useState<string>("http://127.0.0.1:8545");
  const [timeoutInput, setTimeoutInput] = useState<string>("8000");

  const [packageText, setPackageText] = useState<string>("");
  const [pdfName, setPdfName] = useState<string | null>(null);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | undefined>(undefined);
  const [pdfHash, setPdfHash] = useState<string | null>(null);

  const [isVerifying, setIsVerifying] = useState<boolean>(false);
  const [configError, setConfigError] = useState<string | null>(null);
  const [result, setResult] = useState<VerificationResult | null>(null);
  const seqRef = useRef<number>(0);

  function invalidatePreviousResult() {
    seqRef.current += 1;
    setResult(null);
    setConfigError(null);
  }

  async function handleTrustFileUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    invalidatePreviousResult();
    try {
      const parsed = parseTrustConfig(JSON.parse(await file.text()));
      const primary = parsed.trustedChains[0];
      setChainIdInput(String(primary.chainId));
      setRegistryInput(primary.registryAddress);
      setRpcUrlInput(primary.rpcUrl);
      if (primary.timeoutMs) {
        setTimeoutInput(String(primary.timeoutMs));
      }
    } catch (error) {
      setConfigError(
        error instanceof Error ? error.message : "Tệp trust-config không đúng định dạng JSON.",
      );
    } finally {
      event.target.value = "";
    }
  }

  async function handlePackageFileUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    invalidatePreviousResult();
    const content = await file.text();
    setPackageText(content);
    event.target.value = "";
  }

  async function handlePdfFileUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    invalidatePreviousResult();
    const bytes = new Uint8Array(await file.arrayBuffer());
    setPdfName(file.name);
    setPdfBytes(bytes);
    setPdfHash(computePdfSha256(bytes));
    event.target.value = "";
  }

  function clearPdf() {
    invalidatePreviousResult();
    setPdfName(null);
    setPdfBytes(undefined);
    setPdfHash(null);
  }

  async function handleVerify(event: FormEvent) {
    event.preventDefault();
    const seq = ++seqRef.current;
    setConfigError(null);
    setResult(null);

    let trustConfig: TrustConfig;
    try {
      trustConfig = parseTrustConfig({
        trustedChains: [
          {
            chainId: Number(chainIdInput),
            registryAddress: registryInput.trim(),
            rpcUrl: rpcUrlInput.trim(),
            timeoutMs: Number(timeoutInput) || 8000,
          },
        ],
      });
    } catch (error) {
      setConfigError(error instanceof Error ? error.message : "Cấu hình tin cậy không hợp lệ.");
      return;
    }

    setIsVerifying(true);
    try {
      const report = await verifyCredentialPackage({
        packageInput: packageText,
        trustConfig,
        pdfBytes,
      });
      if (seq !== seqRef.current) return;
      setResult(report);
    } catch (error) {
      if (seq !== seqRef.current) return;
      setConfigError(
        error instanceof Error ? error.message : "Lỗi không xác định khi kiểm định gói.",
      );
    } finally {
      if (seq === seqRef.current) {
        setIsVerifying(false);
      }
    }
  }

  const verdict = result ? STATUS_DISPLAY[result.status] : null;

  return (
    <div className="verifier-root">
      <header className="verifier-header">
        <div className="verifier-header-inner">
          <div>
            <span className="eyebrow">CERTCHAIN · T-007 INDEPENDENT VERIFIER</span>
            <h1 className="brand-title">
              Cổng Xác thực Độc lập Trực tiếp EVM RPC (Standalone Web)
            </h1>
          </div>
          <span className="offline-badge">Không kết nối Backend API · Direct JSON-RPC</span>
        </div>
      </header>

      <main className="verifier-container">
        <form className="card" onSubmit={(ev) => void handleVerify(ev)}>
          <div>
            <div className="upload-row">
              <div>
                <span className="eyebrow">BƯỚC 1: CẤU HÌNH TIN CẬY (TRUST CONFIG)</span>
                <h2 className="section-title">Mạng EVM &amp; Smart Contract Registry</h2>
              </div>
              <label className="file-label">
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={(ev) => void handleTrustFileUpload(ev)}
                />
                <span>Nạp trust-config.json</span>
              </label>
            </div>
          </div>

          <div className="grid-2">
            <label className="field">
              <span>Chain ID tin cậy</span>
              <input
                aria-label="Chain ID tin cậy"
                type="number"
                min={1}
                value={chainIdInput}
                onChange={(ev) => {
                  invalidatePreviousResult();
                  setChainIdInput(ev.target.value);
                }}
                required
              />
            </label>
            <label className="field">
              <span>RPC Timeout (ms)</span>
              <input
                aria-label="RPC Timeout"
                type="number"
                min={500}
                value={timeoutInput}
                onChange={(ev) => {
                  invalidatePreviousResult();
                  setTimeoutInput(ev.target.value);
                }}
              />
            </label>
          </div>

          <label className="field">
            <span>Địa chỉ CertChainRegistry (0x...)</span>
            <input
              aria-label="Địa chỉ CertChainRegistry"
              value={registryInput}
              onChange={(ev) => {
                invalidatePreviousResult();
                setRegistryInput(ev.target.value);
              }}
              required
            />
          </label>

          <label className="field">
            <span>EVM JSON-RPC Endpoint URL</span>
            <input
              aria-label="EVM RPC URL"
              value={rpcUrlInput}
              onChange={(ev) => {
                invalidatePreviousResult();
                setRpcUrlInput(ev.target.value);
              }}
              required
            />
          </label>

          <div>
            <div className="upload-row">
              <div>
                <span className="eyebrow">BƯỚC 2: GÓI CHỨNG CHỈ (.JSON)</span>
                <h2 className="section-title">Nạp hoặc dán Credential Package</h2>
              </div>
              <label className="file-label">
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={(ev) => void handlePackageFileUpload(ev)}
                />
                <span>Chọn file .json</span>
              </label>
            </div>
          </div>

          <label className="field">
            <span>Nội dung JSON gói chứng chỉ</span>
            <textarea
              aria-label="Nội dung JSON gói chứng chỉ"
              rows={9}
              value={packageText}
              onChange={(ev) => {
                invalidatePreviousResult();
                setPackageText(ev.target.value);
              }}
              placeholder='{"payload": {...}, "anchor": {...}, "proof": {...}}'
              spellCheck={false}
              required
            />
          </label>

          <div>
            <div className="upload-row">
              <div>
                <span className="eyebrow">BƯỚC 3: ĐỐI CHIẾU TỆP PDF (TÙY CHỌN)</span>
                <h2 className="section-title">Tính SHA-256 cục bộ trên trình duyệt</h2>
              </div>
              <div className="upload-row">
                <label className="file-label">
                  <input
                    type="file"
                    accept=".pdf,application/pdf"
                    onChange={(ev) => void handlePdfFileUpload(ev)}
                  />
                  <span>Chọn file PDF</span>
                </label>
                {pdfName && (
                  <button type="button" className="btn-secondary" onClick={clearPdf}>
                    Gỡ PDF
                  </button>
                )}
              </div>
            </div>
          </div>

          {pdfName && pdfHash && (
            <div className="inline-meta">
              <strong>{pdfName}</strong> — SHA-256: <code>{pdfHash}</code>
            </div>
          )}

          {configError && (
            <div className="inline-error" role="alert">
              {configError}
            </div>
          )}

          <button type="submit" className="btn-primary" disabled={isVerifying || !packageText.trim()}>
            {isVerifying ? "Đang truy vấn EVM RPC..." : "Xác minh trực tiếp qua RPC"}
          </button>
        </form>

        <section className="card" aria-label="Kết quả kiểm định độc lập">
          <div>
            <span className="eyebrow">BÁO CÁO ĐỐI CHIẾU 11 BƯỚC</span>
            <h2 className="section-title">Kết quả Xác minh Mật mã &amp; On-chain</h2>
          </div>

          {!result || !verdict ? (
            <div className="inline-meta">
              {isVerifying
                ? "Đang chuẩn hóa JCS, xác minh nhánh Merkle và đọc trạng thái batch/revocation trực tiếp từ Smart Contract..."
                : "Nhập cấu hình mạng tin cậy và nạp gói chứng chỉ JSON ở bên trái rồi nhấn \"Xác minh trực tiếp qua RPC\"."}
            </div>
          ) : (
            <>
              <div className={`verdict-box tone-${verdict.tone}`} role="status">
                <span className="verdict-pill">{verdict.badge}</span>
                <h2>{verdict.title}</h2>
                <p>{result.summary}</p>
              </div>

              {result.credential && (
                <div className="kv-grid">
                  <div className="kv-item">
                    <span>Học viên</span>
                    <strong>{result.credential.holder}</strong>
                  </div>
                  <div className="kv-item">
                    <span>Khóa đào tạo</span>
                    <strong>{result.credential.courseName}</strong>
                  </div>
                  <div className="kv-item">
                    <span>Kết quả</span>
                    <strong>{result.credential.result}</strong>
                  </div>
                  <div className="kv-item">
                    <span>Issuer / Batch</span>
                    <code>
                      {result.credential.issuerId} / {result.credential.batchId}
                    </code>
                  </div>
                  {result.anchor && (
                    <>
                      <div className="kv-item">
                        <span>Merkle Root</span>
                        <code>{result.anchor.merkleRoot}</code>
                      </div>
                      <div className="kv-item">
                        <span>Leaf Hash</span>
                        <code>{result.anchor.leaf}</code>
                      </div>
                    </>
                  )}
                </div>
              )}

              <div className="check-list">
                {result.checks.map((check) => (
                  <div key={check.key} className="check-row">
                    <div className="check-body">
                      <strong>{check.label}</strong>
                      <p>{check.detail}</p>
                    </div>
                    <span className={`check-tag ${check.status}`}>{check.status}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      </main>
    </div>
  );
}

export default App;
