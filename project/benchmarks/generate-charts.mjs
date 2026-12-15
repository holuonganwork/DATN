import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, "..");

function escapeXml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function buildGroupedBarChart({ title, subtitle, categories, series, yLabel, logScale = false }) {
  const width = 880;
  const height = 460;
  const pad = { top: 76, right: 36, bottom: 72, left: 96 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const allValues = series.flatMap((s) => s.values).filter((v) => Number.isFinite(v) && v > 0);
  const maxVal = Math.max(...allValues, 1);

  const scaleY = (val) => {
    if (val <= 0) return plotH;
    if (logScale) {
      const maxLog = Math.log10(Math.max(maxVal, 10));
      const vLog = Math.log10(Math.max(val, 1));
      return plotH - (vLog / maxLog) * plotH;
    }
    return plotH - (val / (maxVal * 1.12)) * plotH;
  };

  const gridLines = [];
  const ticks = 5;
  for (let i = 0; i <= ticks; i++) {
    const ratio = i / ticks;
    const y = pad.top + plotH - ratio * plotH;
    let tickVal;
    if (logScale) {
      const maxLog = Math.log10(Math.max(maxVal, 10));
      tickVal = Math.round(Math.pow(10, ratio * maxLog));
    } else {
      tickVal = Math.round(ratio * maxVal * 1.12 * 10) / 10;
    }
    gridLines.push(
      `<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${width - pad.right}" y2="${y.toFixed(1)}" stroke="#E2E8F0" stroke-width="1" />`,
      `<text x="${pad.left - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="#64748B" font-family="monospace">${escapeXml(tickVal.toLocaleString("en-US"))}</text>`,
    );
  }

  const groupW = plotW / categories.length;
  const barGap = 8;
  const innerW = Math.min(groupW * 0.72, series.length * 46);
  const barW = (innerW - (series.length - 1) * barGap) / series.length;

  const bars = [];
  categories.forEach((cat, catIdx) => {
    const groupCenterX = pad.left + (catIdx + 0.5) * groupW;
    const startX = groupCenterX - innerW / 2;

    series.forEach((s, sIdx) => {
      const val = s.values[catIdx] ?? 0;
      const topOffset = scaleY(val);
      const y = pad.top + topOffset;
      const barH = Math.max(2, plotH - topOffset);
      const x = startX + sIdx * (barW + barGap);
      bars.push(
        `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="4" fill="${s.color}" />`,
        `<text x="${(x + barW / 2).toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle" font-size="10" font-weight="600" fill="#0F172A" font-family="monospace">${escapeXml(val.toLocaleString("en-US"))}</text>`,
      );
    });

    bars.push(
      `<text x="${groupCenterX.toFixed(1)}" y="${pad.top + plotH + 22}" text-anchor="middle" font-size="12" font-weight="600" fill="#0F172A" font-family="sans-serif">${escapeXml(cat)}</text>`,
    );
  });

  const legend = series.map((s, idx) => {
    const lx = pad.left + idx * 250;
    const ly = height - 22;
    return `<rect x="${lx}" y="${ly - 10}" width="14" height="14" rx="3" fill="${s.color}" />` +
      `<text x="${lx + 20}" y="${ly + 1}" font-size="12" fill="#334155" font-family="sans-serif">${escapeXml(s.name)}</text>`;
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="${width}" height="${height}" fill="#FFFFFF" rx="12" />
  <rect x="1" y="1" width="${width - 2}" height="${height - 2}" fill="none" stroke="#CBD5E1" rx="12" />
  <text x="${pad.left}" y="34" font-size="18" font-weight="700" fill="#0F172A" font-family="sans-serif">${escapeXml(title)}</text>
  <text x="${pad.left}" y="54" font-size="12" fill="#475569" font-family="sans-serif">${escapeXml(subtitle)}</text>
  <text x="18" y="${pad.top + plotH / 2}" transform="rotate(-90 18 ${pad.top + plotH / 2})" text-anchor="middle" font-size="12" fill="#475569" font-family="sans-serif">${escapeXml(yLabel)}</text>
  ${gridLines.join("\n  ")}
  <line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${pad.top + plotH}" stroke="#94A3B8" stroke-width="1.2" />
  <line x1="${pad.left}" y1="${pad.top + plotH}" x2="${width - pad.right}" y2="${pad.top + plotH}" stroke="#94A3B8" stroke-width="1.2" />
  ${bars.join("\n  ")}
  ${legend.join("\n  ")}
</svg>
`;
}

function main() {
  const inputPath = path.join(PROJECT_ROOT, "benchmarks/results/benchmark-results.json");
  if (!fs.existsSync(inputPath)) {
    throw new Error(`Missing benchmark input at ${inputPath}. Run benchmarks first.`);
  }
  const data = JSON.parse(fs.readFileSync(inputPath, "utf8"));
  const rows = data.batchComparisons;
  const chartsDir = path.join(PROJECT_ROOT, "benchmarks/results/charts");
  fs.mkdirSync(chartsDir, { recursive: true });

  const categories = rows.map((r) => `N=${r.batchSize.toLocaleString("en-US")}`);

  const totalGasSvg = buildGroupedBarChart({
    title: "Tong chi phi Gas phat hanh theo kich thuoc lo (Log10 Scale)",
    subtitle: "So sanh Option B (1 tx/chung chi) vs Option C (CertChain Batch Merkle O(1) tx)",
    categories,
    yLabel: "Tong Gas (Log10 scale)",
    logScale: true,
    series: [
      { name: "Option B (Per-Credential On-chain)", color: "#DC2626", values: rows.map((r) => r.optionB.totalGas) },
      { name: "Option C (CertChain Batch Merkle)", color: "#0284C7", values: rows.map((r) => r.optionC.totalGas) },
    ],
  });

  const perCredGasSvg = buildGroupedBarChart({
    title: "Gas trung binh moi chung chi (Amortized Gas per Credential)",
    subtitle: "Option B giu nguyen ~111k gas/chung chi; Option C giam theo 1/N nho gop lo Merkle",
    categories,
    yLabel: "Gas / chung chi (Log10)",
    logScale: true,
    series: [
      { name: "Option B (Gas/chung chi)", color: "#D97706", values: rows.map((r) => Math.round(r.optionB.gasPerCredential)) },
      { name: "Option C (Gas/chung chi)", color: "#075985", values: rows.map((r) => Math.max(1, Math.round(r.optionC.gasPerCredential))) },
    ],
  });

  const latencySvg = buildGroupedBarChart({
    title: "Do tre xac minh p95 (ms) giua 3 phuong an",
    subtitle: "Do qua Anvil local RPC (Option B & C) va canonical HMAC cuc bo (Option A)",
    categories,
    yLabel: "p95 Latency (ms)",
    logScale: false,
    series: [
      { name: "Option A (Off-chain HMAC)", color: "#64748B", values: rows.map((r) => r.optionA.verifyP95Ms) },
      { name: "Option B (On-chain Per-Cred)", color: "#D97706", values: rows.map((r) => r.optionB.verifyP95Ms) },
      { name: "Option C (SDK + Merkle + RPC)", color: "#0284C7", values: rows.map((r) => r.optionC.verifyP95Ms) },
    ],
  });

  const pkgSizeSvg = buildGroupedBarChart({
    title: "Kich thuoc goi JSON & Merkle Proof (Option C)",
    subtitle: "So sanh payload size (bytes) va chieu dai nhanh Merkle theo quy mo lo 1..10.000",
    categories,
    yLabel: "Bytes (Credential Package JSON)",
    logScale: false,
    series: [
      { name: "Option A (JSON + HMAC)", color: "#64748B", values: rows.map((r) => r.optionA.jsonBytes) },
      { name: "Option C (JSON + Anchor + Proof)", color: "#0284C7", values: rows.map((r) => r.optionC.jsonBytes) },
    ],
  });

  fs.writeFileSync(path.join(chartsDir, "gas-total-comparison.svg"), totalGasSvg, "utf8");
  fs.writeFileSync(path.join(chartsDir, "gas-per-credential.svg"), perCredGasSvg, "utf8");
  fs.writeFileSync(path.join(chartsDir, "verify-latency-p95.svg"), latencySvg, "utf8");
  fs.writeFileSync(path.join(chartsDir, "proof-and-package-size.svg"), pkgSizeSvg, "utf8");

  process.stdout.write(`Generated 4 SVG charts in ${chartsDir}\n`);
}

main();
