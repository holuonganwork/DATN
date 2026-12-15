import { createHash, createHmac } from "node:crypto";
import { HttpStatus } from "@nestjs/common";
import { AppError } from "../../common/errors/app-error";
import { ERROR_CODES } from "../../common/errors/error-codes";
import { ObjectStoragePort, StoredObject } from "./storage.port";

export interface S3ObjectStoreOptions {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretKey: string;
}

const sha256Hex = (data: Buffer | string): string =>
  createHash("sha256").update(data).digest("hex");

const hmac = (key: Buffer | string, data: string): Buffer =>
  createHmac("sha256", key).update(data).digest();

export class S3ObjectStore implements ObjectStoragePort {
  private readonly endpointUrl: URL;
  private readonly bucket: string;
  private readonly region: string;
  private readonly accessKeyId: string;
  private readonly secretKey: string;

  constructor(options: S3ObjectStoreOptions) {
    this.endpointUrl = new URL(options.endpoint);
    this.bucket = options.bucket;
    this.region = options.region;
    this.accessKeyId = options.accessKeyId;
    this.secretKey = options.secretKey;
  }

  async putObject(key: string, body: Buffer | Uint8Array, contentType: string): Promise<void> {
    const payload = Buffer.from(body);
    const res = await this.signedFetch("PUT", key, payload, {
      "content-type": contentType,
    });
    if (!res.ok) {
      throw new Error(`S3 putObject failed (${res.status}) for key=${key}`);
    }
  }

  async getObject(key: string): Promise<StoredObject> {
    const res = await this.signedFetch("GET", key, Buffer.alloc(0));
    if (res.status === 404) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        ERROR_CODES.NOT_FOUND,
        "Không tìm thấy tệp chứng chỉ trong object storage",
      );
    }
    if (!res.ok) {
      throw new Error(`S3 getObject failed (${res.status}) for key=${key}`);
    }
    const arrayBuf = await res.arrayBuffer();
    return {
      body: Buffer.from(arrayBuf),
      contentType: res.headers.get("content-type") || "application/octet-stream",
    };
  }

  async exists(key: string): Promise<boolean> {
    const res = await this.signedFetch("HEAD", key, Buffer.alloc(0));
    return res.ok;
  }

  async deleteObject(key: string): Promise<void> {
    const res = await this.signedFetch("DELETE", key, Buffer.alloc(0));
    if (!res.ok && res.status !== 404) {
      throw new Error(`S3 deleteObject failed (${res.status}) for key=${key}`);
    }
  }

  private async signedFetch(
    method: "GET" | "PUT" | "HEAD" | "DELETE",
    key: string,
    payload: Buffer,
    extraHeaders: Record<string, string> = {},
  ): Promise<Response> {
    const cleanKey = key.replace(/^\/+/, "");
    const basePath = this.endpointUrl.pathname.replace(/\/$/, "");
    const objectPath = `${basePath}/${this.bucket}/${cleanKey}`;
    const targetUrl = new URL(objectPath, this.endpointUrl.origin);

    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = sha256Hex(payload);

    const headers: Record<string, string> = {
      host: this.endpointUrl.host,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      ...extraHeaders,
    };

    const sortedKeys = Object.keys(headers).sort();
    const canonicalHeaders = sortedKeys.map((k) => `${k}:${headers[k].trim()}\n`).join("");
    const signedHeaders = sortedKeys.join(";");
    const canonicalRequest = [
      method,
      targetUrl.pathname,
      "",
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join("\n");

    const credentialScope = `${dateStamp}/${this.region}/s3/aws4_request`;
    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      credentialScope,
      sha256Hex(canonicalRequest),
    ].join("\n");

    const kDate = hmac(`AWS4${this.secretKey}`, dateStamp);
    const kRegion = hmac(kDate, this.region);
    const kService = hmac(kRegion, "s3");
    const kSigning = hmac(kService, "aws4_request");
    const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");

    headers.authorization = `AWS4-HMAC-SHA256 Credential=${this.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

    return fetch(targetUrl, {
      method,
      headers,
      body: method === "PUT" ? new Uint8Array(payload) : undefined,
    });
  }
}
