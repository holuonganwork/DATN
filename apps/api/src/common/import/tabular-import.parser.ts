import { HttpStatus } from "@nestjs/common";
import { AppError } from "../errors/app-error";
import { ERROR_CODES } from "../errors/error-codes";

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 2000;

export interface ParsedImportRow {
  rowNumber: number;
  raw: Record<string, string | null>;
}

const stripBom = (text: string): string => (text.startsWith("\uFEFF") ? text.slice(1) : text);

export const parseCsvText = (csvText: string): string[][] => {
  const clean = stripBom(csvText);
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      currentRow.push(currentField);
      currentField = "";
    } else if (ch === "\r") {
      if (clean[i + 1] === "\n") {
        i += 1;
      }
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = "";
    } else if (ch === "\n") {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = "";
    } else {
      currentField += ch;
    }
  }

  if (inQuotes) {
    throw new AppError(
      HttpStatus.BAD_REQUEST,
      ERROR_CODES.VALIDATION_ERROR,
      "Cú pháp CSV không hợp lệ: thiếu dấu ngoặc kép đóng",
    );
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  return rows.filter((row) => row.some((cell) => cell.trim().length > 0));
};

const normalizeHeaderKey = (header: string): string =>
  header
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");

export const parseTabularImportInput = (
  body: unknown,
  contentType?: string,
): { sourceFormat: "csv" | "json"; rows: ParsedImportRow[] } => {
  const isCsvContentType = Boolean(contentType?.toLowerCase().includes("text/csv"));

  let csvInput: string | null = null;
  let jsonRows: unknown[] | null = null;

  if (typeof body === "string") {
    csvInput = body;
  } else if (Array.isArray(body)) {
    jsonRows = body;
  } else if (body && typeof body === "object") {
    const record = body as Record<string, unknown>;
    if (typeof record.csv === "string") {
      csvInput = record.csv;
    } else if (Array.isArray(record.rows)) {
      jsonRows = record.rows;
    }
  }

  if (csvInput !== null || isCsvContentType) {
    if (typeof csvInput !== "string" || csvInput.trim().length === 0) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ERROR_CODES.VALIDATION_ERROR,
        "Nội dung CSV trống hoặc không hợp lệ",
      );
    }
    if (Buffer.byteLength(csvInput, "utf8") > MAX_IMPORT_BYTES) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ERROR_CODES.VALIDATION_ERROR,
        "Kích thước dữ liệu nhập vượt quá giới hạn 5 MB",
      );
    }

    const matrix = parseCsvText(csvInput);
    if (matrix.length < 2) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ERROR_CODES.VALIDATION_ERROR,
        "File CSV phải có dòng tiêu đề và ít nhất 1 dòng dữ liệu",
      );
    }

    const headers = matrix[0].map(normalizeHeaderKey);
    const dataRows = matrix.slice(1);
    if (dataRows.length > MAX_IMPORT_ROWS) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ERROR_CODES.VALIDATION_ERROR,
        `Số lượng dòng nhập (${dataRows.length}) vượt quá giới hạn ${MAX_IMPORT_ROWS} dòng`,
      );
    }

    const rows: ParsedImportRow[] = dataRows.map((cells, index) => {
      const raw: Record<string, string | null> = {};
      headers.forEach((header, colIdx) => {
        if (!header) return;
        const value = (cells[colIdx] ?? "").trim();
        raw[header] = value.length > 0 ? value : null;
      });
      return { rowNumber: index + 2, raw };
    });

    return { sourceFormat: "csv", rows };
  }

  if (!jsonRows) {
    throw new AppError(
      HttpStatus.BAD_REQUEST,
      ERROR_CODES.VALIDATION_ERROR,
      "Dữ liệu nhập phải là CSV (text/csv hoặc { csv }) hoặc JSON ({ rows: [...] })",
    );
  }

  const byteSize = Buffer.byteLength(JSON.stringify(jsonRows), "utf8");
  if (byteSize > MAX_IMPORT_BYTES) {
    throw new AppError(
      HttpStatus.BAD_REQUEST,
      ERROR_CODES.VALIDATION_ERROR,
      "Kích thước dữ liệu nhập vượt quá giới hạn 5 MB",
    );
  }
  if (jsonRows.length === 0) {
    throw new AppError(
      HttpStatus.BAD_REQUEST,
      ERROR_CODES.VALIDATION_ERROR,
      "Danh sách nhập không có dòng dữ liệu nào",
    );
  }
  if (jsonRows.length > MAX_IMPORT_ROWS) {
    throw new AppError(
      HttpStatus.BAD_REQUEST,
      ERROR_CODES.VALIDATION_ERROR,
      `Số lượng dòng nhập (${jsonRows.length}) vượt quá giới hạn ${MAX_IMPORT_ROWS} dòng`,
    );
  }

  const rows: ParsedImportRow[] = jsonRows.map((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { rowNumber: index + 1, raw: {} };
    }
    const raw: Record<string, string | null> = {};
    for (const [k, v] of Object.entries(item as Record<string, unknown>)) {
      const key = normalizeHeaderKey(k);
      if (v === null || v === undefined) {
        raw[key] = null;
      } else if (typeof v === "string") {
        const trimmed = v.trim();
        raw[key] = trimmed.length > 0 ? trimmed : null;
      } else if (typeof v === "number" || typeof v === "boolean") {
        raw[key] = String(v);
      } else {
        raw[key] = null;
      }
    }
    return { rowNumber: index + 1, raw };
  });

  return { sourceFormat: "json", rows };
};

export const pickField = (raw: Record<string, string | null>, aliases: string[]): string | null => {
  for (const alias of aliases) {
    const key = normalizeHeaderKey(alias);
    if (key in raw && raw[key] !== null) {
      return raw[key];
    }
  }
  return null;
};
