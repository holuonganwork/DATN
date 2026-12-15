export const OBJECT_STORAGE_PORT = Symbol("OBJECT_STORAGE_PORT");

export interface StoredObject {
  body: Buffer;
  contentType: string;
}

export interface ObjectStoragePort {
  putObject(key: string, body: Buffer | Uint8Array, contentType: string): Promise<void>;
  getObject(key: string): Promise<StoredObject>;
  exists(key: string): Promise<boolean>;
  deleteObject(key: string): Promise<void>;
}
