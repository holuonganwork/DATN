import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import * as fontkit from "fontkit";
import QRCode from "qrcode";
import { computePdfSha256, normalizeText } from "@certchain/credential-core";

export interface CertificatePdfInput {
  credentialId: string;
  credentialCode: string;
  organizationName: string;
  organizationCode: string;
  holderName: string;
  subjectRef: string;
  courseName: string;
  courseCode: string;
  result: string;
  issuedAt: string;
  expiresAt: string | null;
  verifyBaseUrl: string;
}

export interface CertificatePdfResult {
  bytes: Buffer;
  sha256: string;
  fileName: string;
  verifyUrl: string;
}

interface PreparedFont {
  font: fontkit.Font;
  baseFontName: string;
  fontStreamCompressed: Buffer;
  fontStreamLength1: number;
  toUnicodeCompressed: Buffer;
  widthsArrayText: string;
  cidByCodePoint: Map<number, number>;
  width1000ByCodePoint: Map<number, number>;
  fallbackCid: number;
  fallbackWidth1000: number;
}

interface PreparedFontSet {
  regular: PreparedFont;
  bold: PreparedFont;
  mono: PreparedFont;
}

let cachedFontSet: PreparedFontSet | null = null;

function collectSupportedCodePoints(font: fontkit.Font): number[] {
  const ranges: Array<[number, number]> = [
    [0x0020, 0x007e], // Printable ASCII
    [0x00a0, 0x024f], // Latin-1 Supplement + Extended-A/B
    [0x1e00, 0x1eff], // Latin Extended Additional (Vietnamese precomposed)
  ];
  const extras = [0x00b7, 0x2013, 0x2014, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2026];
  const seen = new Set<number>();
  const cps: number[] = [];

  for (const [start, end] of ranges) {
    for (let cp = start; cp <= end; cp++) {
      if (!seen.has(cp) && font.hasGlyphForCodePoint(cp)) {
        seen.add(cp);
        cps.push(cp);
      }
    }
  }
  for (const cp of extras) {
    if (!seen.has(cp) && font.hasGlyphForCodePoint(cp)) {
      seen.add(cp);
      cps.push(cp);
    }
  }
  return cps;
}

function toUtf16BeHex(codePoint: number): string {
  if (codePoint <= 0xffff) {
    return codePoint.toString(16).toUpperCase().padStart(4, "0");
  }
  const adjusted = codePoint - 0x10000;
  const high = 0xd800 + (adjusted >> 10);
  const low = 0xdc00 + (adjusted & 0x3ff);
  return (
    high.toString(16).toUpperCase().padStart(4, "0") +
    low.toString(16).toUpperCase().padStart(4, "0")
  );
}

function buildToUnicodeCmap(cidToCodePoint: Map<number, number>): Buffer {
  const entries = Array.from(cidToCodePoint.entries()).sort((a, b) => a[0] - b[0]);
  const lines: string[] = [
    "/CIDInit /ProcSet findresource begin",
    "12 dict begin",
    "begincmap",
    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
    "/CMapName /Adobe-Identity-UCS def",
    "/CMapType 2 def",
    "1 begincodespacerange",
    "<0000> <FFFF>",
    "endcodespacerange",
  ];

  const chunkSize = 100;
  for (let i = 0; i < entries.length; i += chunkSize) {
    const chunk = entries.slice(i, i + chunkSize);
    lines.push(`${chunk.length} beginbfchar`);
    for (const [cid, cp] of chunk) {
      lines.push(`<${cid.toString(16).toUpperCase().padStart(4, "0")}> <${toUtf16BeHex(cp)}>`);
    }
    lines.push("endbfchar");
  }

  lines.push("endcmap", "CMapName currentdict /CMap defineresource pop", "end", "end");
  return Buffer.from(lines.join("\n"), "ascii");
}

function prepareFont(ttfBuffer: Buffer, subsetPrefix: string): PreparedFont {
  const font = fontkit.create(ttfBuffer);
  const subset = font.createSubset();
  const codePoints = collectSupportedCodePoints(font);

  const cidByCodePoint = new Map<number, number>();
  const width1000ByCodePoint = new Map<number, number>();
  const cidToCodePoint = new Map<number, number>();
  const widthByCid = new Map<number, number>();

  const notdef = font.glyphForCodePoint(0x003f); // '?' fallback metrics if needed
  const notdefWidth = Math.round((notdef.advanceWidth * 1000) / font.unitsPerEm);
  widthByCid.set(0, notdefWidth);

  let maxCid = 0;
  for (const cp of codePoints) {
    const glyph = font.glyphForCodePoint(cp);
    const cid = subset.includeGlyph(glyph);
    const width1000 = Math.round((glyph.advanceWidth * 1000) / font.unitsPerEm);
    cidByCodePoint.set(cp, cid);
    width1000ByCodePoint.set(cp, width1000);
    if (!cidToCodePoint.has(cid)) {
      cidToCodePoint.set(cid, cp);
    }
    widthByCid.set(cid, width1000);
    if (cid > maxCid) {
      maxCid = cid;
    }
  }

  const subsetRaw = Buffer.from(subset.encode());
  const fontStreamCompressed = zlib.deflateSync(subsetRaw);
  const toUnicodeCompressed = zlib.deflateSync(buildToUnicodeCmap(cidToCodePoint));

  const widths: number[] = [];
  for (let cid = 0; cid <= maxCid; cid++) {
    widths.push(widthByCid.get(cid) ?? notdefWidth);
  }
  const widthsArrayText = `[0 [${widths.join(" ")}]]`;

  const fallbackCid = cidByCodePoint.get(0x003f) ?? 0;
  const fallbackWidth1000 = width1000ByCodePoint.get(0x003f) ?? notdefWidth;
  const cleanName = (font.postscriptName || "DejaVuSans").replace(/[^A-Za-z0-9-]/g, "");

  return {
    font,
    baseFontName: `${subsetPrefix}+${cleanName}`,
    fontStreamCompressed,
    fontStreamLength1: subsetRaw.length,
    toUnicodeCompressed,
    widthsArrayText,
    cidByCodePoint,
    width1000ByCodePoint,
    fallbackCid,
    fallbackWidth1000,
  };
}

function getFontSet(): PreparedFontSet {
  if (cachedFontSet) {
    return cachedFontSet;
  }
  const fontPkgJson = require.resolve("dejavu-fonts-ttf/package.json");
  const ttfDir = path.join(path.dirname(fontPkgJson), "ttf");
  cachedFontSet = {
    regular: prepareFont(fs.readFileSync(path.join(ttfDir, "DejaVuSans.ttf")), "CRTREG"),
    bold: prepareFont(fs.readFileSync(path.join(ttfDir, "DejaVuSans-Bold.ttf")), "CRTBLD"),
    mono: prepareFont(fs.readFileSync(path.join(ttfDir, "DejaVuSansMono.ttf")), "CRTMON"),
  };
  return cachedFontSet;
}

export function buildCertificateVerifyUrl(verifyBaseUrl: string, credentialCode: string): string {
  const cleanBase = verifyBaseUrl.trim().replace(/\/+$/, "");
  const cleanCode = encodeURIComponent(credentialCode.trim().toUpperCase());
  return `${cleanBase}/verify/${cleanCode}`;
}

export async function generateQrSvg(url: string): Promise<string> {
  return QRCode.toString(url, {
    type: "svg",
    margin: 1,
    width: 180,
    color: { dark: "#075985", light: "#FFFFFF" },
  });
}

export async function generateQrPngBuffer(url: string): Promise<Buffer> {
  return QRCode.toBuffer(url, {
    type: "png",
    margin: 1,
    width: 240,
    color: { dark: "#075985", light: "#FFFFFF" },
  });
}

function measureTextWidth(prepared: PreparedFont, text: string, fontSize: number): number {
  let total1000 = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0x003f;
    total1000 += prepared.width1000ByCodePoint.get(cp) ?? prepared.fallbackWidth1000;
  }
  return (total1000 * fontSize) / 1000;
}

function encodeCidHex(prepared: PreparedFont, text: string): string {
  let hex = "";
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0x003f;
    const cid = prepared.cidByCodePoint.get(cp) ?? prepared.fallbackCid;
    hex += cid.toString(16).toUpperCase().padStart(4, "0");
  }
  return `<${hex}>`;
}

function wrapTextLines(
  prepared: PreparedFont,
  text: string,
  fontSize: number,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return [""];
  }
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (measureTextWidth(prepared, candidate, fontSize) <= maxWidth || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) {
        break;
      }
    }
  }
  if (current) {
    lines.push(current);
  }
  return lines.slice(0, maxLines);
}

function hexRgb(hex: string): string {
  const clean = hex.replace(/^#/, "");
  const r = (Number.parseInt(clean.slice(0, 2), 16) / 255).toFixed(3);
  const g = (Number.parseInt(clean.slice(2, 4), 16) / 255).toFixed(3);
  const b = (Number.parseInt(clean.slice(4, 6), 16) / 255).toFixed(3);
  return `${r} ${g} ${b}`;
}

function formatPdfDate(date: Date): string {
  const pad2 = (n: number) => String(n).padStart(2, "0");
  return (
    `D:${date.getUTCFullYear()}` +
    pad2(date.getUTCMonth() + 1) +
    pad2(date.getUTCDate()) +
    pad2(date.getUTCHours()) +
    pad2(date.getUTCMinutes()) +
    pad2(date.getUTCSeconds()) +
    "Z"
  );
}

function encodePdfLiteralAscii(text: string): string {
  const sanitized = text.replace(/[^\x20-\x7e]/g, "?");
  return `(${sanitized.replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)")})`;
}

function buildPageContentStream(
  fonts: PreparedFontSet,
  input: CertificatePdfInput,
  code: string,
  verifyUrl: string,
  qrSize: number,
  qrData: Uint8Array,
): Buffer {
  const pageW = 841.89;
  const pageH = 595.28;
  const ops: string[] = [];
  const toY = (topY: number, h = 0) => pageH - topY - h;

  const fillRect = (x: number, topY: number, w: number, h: number, color: string) => {
    ops.push(`${hexRgb(color)} rg ${x.toFixed(2)} ${toY(topY, h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  };

  const strokeRect = (x: number, topY: number, w: number, h: number, color: string, lineWidth: number) => {
    ops.push(
      `${lineWidth.toFixed(2)} w ${hexRgb(color)} RG ${x.toFixed(2)} ${toY(topY, h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S`,
    );
  };

  const drawText = (
    fontKey: "F1" | "F2" | "F3",
    prepared: PreparedFont,
    fontSize: number,
    color: string,
    text: string,
    x: number,
    topY: number,
    options?: { width?: number; align?: "left" | "center" | "right" },
  ) => {
    const clean = normalizeText(text);
    let drawX = x;
    if (options?.width && options.align && options.align !== "left") {
      const textW = measureTextWidth(prepared, clean, fontSize);
      if (options.align === "center") {
        drawX = x + Math.max(0, (options.width - textW) / 2);
      } else if (options.align === "right") {
        drawX = x + Math.max(0, options.width - textW);
      }
    }
    const baselineY = pageH - topY - fontSize * 0.85;
    ops.push(
      `BT /${fontKey} ${fontSize.toFixed(2)} Tf ${hexRgb(color)} rg 1 0 0 1 ${drawX.toFixed(2)} ${baselineY.toFixed(2)} Tm ${encodeCidHex(prepared, clean)} Tj ET`,
    );
  };

  const orgName = normalizeText(input.organizationName);
  const orgCode = normalizeText(input.organizationCode);
  const holderName = normalizeText(input.holderName);
  const subjectRef = normalizeText(input.subjectRef);
  const courseName = normalizeText(input.courseName);
  const courseCode = normalizeText(input.courseCode);
  const resultText = normalizeText(input.result);

  // Academic Azure background & double frame
  fillRect(0, 0, pageW, pageH, "#F8FAFC");
  fillRect(24, 24, pageW - 48, pageH - 48, "#FFFFFF");
  strokeRect(24, 24, pageW - 48, pageH - 48, "#0284C7", 2);
  strokeRect(32, 32, pageW - 64, pageH - 64, "#BAE6FD", 0.75);

  // Top azure accent bar
  fillRect(32, 32, pageW - 64, 54, "#F0F9FF");
  drawText("F2", fonts.bold, 11, "#075985", "ACADEMIC AZURE · CERTCHAIN VERIFIED CREDENTIAL", 52, 50);
  drawText("F3", fonts.mono, 10, "#0284C7", orgCode, pageW - 230, 51, { width: 178, align: "right" });

  // Header & Holder
  drawText("F2", fonts.bold, 13, "#075985", orgName.toUpperCase(), 52, 108, {
    width: pageW - 104,
    align: "center",
  });
  drawText("F2", fonts.bold, 25, "#0F172A", "CHỨNG CHỈ HOÀN THÀNH KHÓA ĐÀO TẠO", 52, 134, {
    width: pageW - 104,
    align: "center",
  });
  drawText(
    "F1",
    fonts.regular,
    11,
    "#475569",
    "Chứng nhận học viên dưới đây đã hoàn thành chương trình đào tạo theo chuẩn xác thực:",
    52,
    174,
    { width: pageW - 104, align: "center" },
  );
  drawText("F2", fonts.bold, 24, "#0284C7", holderName, 52, 204, {
    width: pageW - 104,
    align: "center",
  });
  drawText("F3", fonts.mono, 10, "#64748B", `Mã học viên: ${subjectRef}`, 52, 238, {
    width: pageW - 104,
    align: "center",
  });

  // Course details card
  fillRect(56, 266, pageW - 300, 146, "#F8FAFC");
  strokeRect(56, 266, pageW - 300, 146, "#CBD5E1", 0.9);

  drawText("F1", fonts.regular, 10, "#64748B", "Khóa đào tạo", 74, 280);
  const courseLines = wrapTextLines(fonts.bold, `${courseName} (${courseCode})`, 13.5, pageW - 336, 2);
  courseLines.forEach((line, index) => {
    drawText("F2", fonts.bold, 13.5, "#0F172A", line, 74, 297 + index * 18);
  });

  drawText("F1", fonts.regular, 10, "#64748B", "Kết quả / Xếp loại", 74, 342);
  drawText("F2", fonts.bold, 13, "#075985", resultText, 74, 358);

  drawText("F1", fonts.regular, 10, "#64748B", "Ngày cấp (UTC)", 310, 342);
  drawText("F3", fonts.mono, 11, "#0F172A", input.issuedAt, 310, 358);

  drawText("F1", fonts.regular, 10, "#64748B", "Hiệu lực đến", 74, 386);
  drawText("F3", fonts.mono, 10, "#0F172A", input.expiresAt ?? "Không thời hạn", 160, 386);

  // QR Box + Native Vector QR Modules
  const qrBoxX = pageW - 224;
  const qrBoxY = 266;
  fillRect(qrBoxX, qrBoxY, 168, 174, "#FFFFFF");
  strokeRect(qrBoxX, qrBoxY, 168, 174, "#0284C7", 1);

  const qrDrawSize = 110;
  const qrOriginX = qrBoxX + 29;
  const qrOriginTopY = qrBoxY + 12;
  const cellSize = qrDrawSize / qrSize;

  const qrPath: string[] = [`${hexRgb("#075985")} rg`];
  for (let row = 0; row < qrSize; row++) {
    for (let col = 0; col < qrSize; col++) {
      if (qrData[row * qrSize + col]) {
        const rx = qrOriginX + col * cellSize;
        const ry = pageH - (qrOriginTopY + (row + 1) * cellSize);
        qrPath.push(`${rx.toFixed(2)} ${ry.toFixed(2)} ${cellSize.toFixed(2)} ${cellSize.toFixed(2)} re`);
      }
    }
  }
  qrPath.push("f");
  ops.push(qrPath.join(" "));

  drawText("F3", fonts.mono, 10, "#075985", code, qrBoxX + 8, qrBoxY + 130, {
    width: 152,
    align: "center",
  });
  drawText("F1", fonts.regular, 8, "#475569", "Quét QR để xác thực công khai", qrBoxX + 8, qrBoxY + 148, {
    width: 152,
    align: "center",
  });

  // Footer metadata (zero txHash, zero secret)
  drawText(
    "F3",
    fonts.mono,
    8.5,
    "#475569",
    `Credential ID: ${input.credentialId}   |   Verify URL: ${verifyUrl}`,
    56,
    pageH - 66,
  );

  return zlib.deflateSync(Buffer.from(ops.join("\n"), "ascii"));
}

function appendPdfFontObjects(
  objects: Buffer[],
  fontKeyNum: number,
  prepared: PreparedFont,
  nextId: () => number,
): number {
  const type0Id = fontKeyNum;
  const cidFontId = nextId();
  const descriptorId = nextId();
  const streamId = nextId();
  const toUnicodeId = nextId();

  const scale = 1000 / prepared.font.unitsPerEm;
  const bbox = prepared.font.bbox;
  const pdfBBox = [
    Math.round(bbox.minX * scale),
    Math.round(bbox.minY * scale),
    Math.round(bbox.maxX * scale),
    Math.round(bbox.maxY * scale),
  ].join(" ");
  const ascent = Math.round(prepared.font.ascent * scale);
  const descent = Math.round(prepared.font.descent * scale);
  const capHeight = Math.round((prepared.font.capHeight ?? prepared.font.ascent) * scale);

  objects[type0Id] = Buffer.from(
    `${type0Id} 0 obj\n<< /Type /Font /Subtype /Type0 /BaseFont /${prepared.baseFontName} /Encoding /Identity-H /DescendantFonts [${cidFontId} 0 R] /ToUnicode ${toUnicodeId} 0 R >>\nendobj\n`,
    "ascii",
  );
  objects[cidFontId] = Buffer.from(
    `${cidFontId} 0 obj\n<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${prepared.baseFontName} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${descriptorId} 0 R /CIDToGIDMap /Identity /DW ${prepared.fallbackWidth1000} /W ${prepared.widthsArrayText} >>\nendobj\n`,
    "ascii",
  );
  objects[descriptorId] = Buffer.from(
    `${descriptorId} 0 obj\n<< /Type /FontDescriptor /FontName /${prepared.baseFontName} /Flags 32 /FontBBox [${pdfBBox}] /ItalicAngle 0 /Ascent ${ascent} /Descent ${descent} /CapHeight ${capHeight} /StemV 80 /FontFile2 ${streamId} 0 R >>\nendobj\n`,
    "ascii",
  );
  objects[streamId] = Buffer.concat([
    Buffer.from(
      `${streamId} 0 obj\n<< /Filter /FlateDecode /Length ${prepared.fontStreamCompressed.length} /Length1 ${prepared.fontStreamLength1} >>\nstream\n`,
      "ascii",
    ),
    prepared.fontStreamCompressed,
    Buffer.from("\nendstream\nendobj\n", "ascii"),
  ]);
  objects[toUnicodeId] = Buffer.concat([
    Buffer.from(
      `${toUnicodeId} 0 obj\n<< /Filter /FlateDecode /Length ${prepared.toUnicodeCompressed.length} >>\nstream\n`,
      "ascii",
    ),
    prepared.toUnicodeCompressed,
    Buffer.from("\nendstream\nendobj\n", "ascii"),
  ]);

  return type0Id;
}

function assemblePdfDocument(
  fonts: PreparedFontSet,
  contentCompressed: Buffer,
  info: { code: string; orgName: string; courseName: string; date: Date },
): Buffer {
  const objects: Buffer[] = [];
  let seq = 1;
  const nextId = () => seq++;

  const catalogId = nextId(); // 1
  const pagesId = nextId(); // 2
  const pageId = nextId(); // 3
  const contentId = nextId(); // 4
  const infoId = nextId(); // 5
  const f1Id = nextId(); // 6
  const f2Id = nextId(); // 7
  const f3Id = nextId(); // 8

  objects[catalogId] = Buffer.from(`${catalogId} 0 obj\n<< /Type /Catalog /Pages ${pagesId} 0 R >>\nendobj\n`, "ascii");
  objects[pagesId] = Buffer.from(`${pagesId} 0 obj\n<< /Type /Pages /Kids [${pageId} 0 R] /Count 1 >>\nendobj\n`, "ascii");
  objects[pageId] = Buffer.from(
    `${pageId} 0 obj\n<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 841.89 595.28] /Resources << /Font << /F1 ${f1Id} 0 R /F2 ${f2Id} 0 R /F3 ${f3Id} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`,
    "ascii",
  );
  objects[contentId] = Buffer.concat([
    Buffer.from(
      `${contentId} 0 obj\n<< /Filter /FlateDecode /Length ${contentCompressed.length} >>\nstream\n`,
      "ascii",
    ),
    contentCompressed,
    Buffer.from("\nendstream\nendobj\n", "ascii"),
  ]);

  const dateText = formatPdfDate(info.date);
  objects[infoId] = Buffer.from(
    `${infoId} 0 obj\n<< /Title ${encodePdfLiteralAscii(`CertChain Certificate ${info.code}`)} /Author ${encodePdfLiteralAscii(info.orgName)} /Subject ${encodePdfLiteralAscii(`${info.courseName} - ${info.code}`)} /Creator (CertChain PDF Renderer) /Producer (CertChain) /CreationDate (${dateText}) /ModDate (${dateText}) >>\nendobj\n`,
    "ascii",
  );

  appendPdfFontObjects(objects, f1Id, fonts.regular, nextId);
  appendPdfFontObjects(objects, f2Id, fonts.bold, nextId);
  appendPdfFontObjects(objects, f3Id, fonts.mono, nextId);

  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n%\xFF\xFF\xFF\xFF\n", "binary")];
  const offsets: number[] = [0];
  let cursor = chunks[0].length;

  for (let id = 1; id < objects.length; id++) {
    offsets[id] = cursor;
    const obj = objects[id];
    chunks.push(obj);
    cursor += obj.length;
  }

  const xrefStart = cursor;
  const xrefLines = [`xref\n0 ${objects.length}\n0000000000 65535 f \n`];
  for (let id = 1; id < objects.length; id++) {
    xrefLines.push(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
  }
  xrefLines.push(
    `trailer\n<< /Size ${objects.length} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`,
  );
  chunks.push(Buffer.from(xrefLines.join(""), "ascii"));

  return Buffer.concat(chunks);
}

export async function renderCertificatePdf(
  input: CertificatePdfInput,
): Promise<CertificatePdfResult> {
  const fonts = getFontSet();
  const code = input.credentialCode.trim().toUpperCase();
  const verifyUrl = buildCertificateVerifyUrl(input.verifyBaseUrl, code);
  const qr = QRCode.create(verifyUrl, { errorCorrectionLevel: "M" });

  const issuedDate = new Date(input.issuedAt);
  const deterministicDate = Number.isNaN(issuedDate.getTime())
    ? new Date("2026-01-01T00:00:00Z")
    : issuedDate;

  const contentCompressed = buildPageContentStream(
    fonts,
    input,
    code,
    verifyUrl,
    qr.modules.size,
    qr.modules.data,
  );
  const bytes = assemblePdfDocument(fonts, contentCompressed, {
    code,
    orgName: normalizeText(input.organizationName),
    courseName: normalizeText(input.courseName),
    date: deterministicDate,
  });

  return {
    bytes,
    sha256: computePdfSha256(bytes),
    fileName: `${code}.pdf`,
    verifyUrl,
  };
}
