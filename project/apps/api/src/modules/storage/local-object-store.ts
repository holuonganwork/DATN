import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { HttpStatus } from "@nestjs/common";
import { AppError } from "../../common/errors/app-error";
import { ERROR_CODES } from "../../common/errors/error-codes";
import { ObjectStoragePort, StoredObject } from "./storage.port";

export class LocalPrivateObjectStore implements ObjectStoragePort {
  private readonly rootDir: string;

  constructor(rootDir: string) {
    this.rootDir = path.resolve(rootDir);
  }

  async putObject(key: string, body: Buffer | Uint8Array, contentType: string): Promise<void> {
    const filePath = this.resolveSafePath(key);
    const dir = path.dirname(filePath);
    await fs.mkdir(dir, { recursive: true });

    const tmpPath = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    await fs.writeFile(tmpPath, Buffer.from(body));
    await fs.rename(tmpPath, filePath);

    const lowerKey = key.toLowerCase();
    if (!lowerKey.endsWith(".pdf") && !lowerKey.endsWith(".json")) {
      const metaPath = `${filePath}.meta.json`;
      const metaTmpPath = `${metaPath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
      await fs.writeFile(metaTmpPath, JSON.stringify({ contentType }), "utf8");
      await fs.rename(metaTmpPath, metaPath);
    }
  }

  async getObject(key: string): Promise<StoredObject> {
    const filePath = this.resolveSafePath(key);
    let body: Buffer;
    try {
      body = await fs.readFile(filePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          ERROR_CODES.NOT_FOUND,
          "Không tìm thấy tệp chứng chỉ trong kho lưu trữ riêng tư",
        );
      }
      throw error;
    }

    let contentType = this.inferContentType(key);
    try {
      const metaRaw = await fs.readFile(`${filePath}.meta.json`, "utf8");
      const parsed = JSON.parse(metaRaw) as { contentType?: string };
      if (parsed.contentType) {
        contentType = parsed.contentType;
      }
    } catch {
      // Fall back to extension-inferred contentType when sidecar metadata is absent.
    }

    return { body, contentType };
  }

  async exists(key: string): Promise<boolean> {
    const filePath = this.resolveSafePath(key);
    try {
      const stat = await fs.stat(filePath);
      return stat.isFile();
    } catch {
      return false;
    }
  }

  async deleteObject(key: string): Promise<void> {
    const filePath = this.resolveSafePath(key);
    await fs.rm(filePath, { force: true });
    await fs.rm(`${filePath}.meta.json`, { force: true });
  }

  private resolveSafePath(rawKey: string): string {
    const normalized = rawKey.replaceAll("\\", "/").replace(/^\/+/, "");
    if (!normalized || normalized.includes("\0")) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ERROR_CODES.VALIDATION_ERROR,
        "Object key không hợp lệ",
      );
    }
    const segments = normalized.split("/");
    if (segments.some((seg) => seg === "" || seg === "." || seg === "..")) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ERROR_CODES.VALIDATION_ERROR,
        "Object key chứa đường dẫn không hợp lệ",
      );
    }
    const resolved = path.resolve(this.rootDir, ...segments);
    const relative = path.relative(this.rootDir, resolved);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        ERROR_CODES.VALIDATION_ERROR,
        "Object key vượt ngoài phạm vi thư mục lưu trữ",
      );
    }
    return resolved;
  }

  private inferContentType(key: string): string {
    const lower = key.toLowerCase();
    if (lower.endsWith(".pdf")) return "application/pdf";
    if (lower.endsWith(".json")) return "application/json";
    return "application/octet-stream";
  }
}
