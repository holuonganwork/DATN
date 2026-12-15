import { Global, Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { AppEnv } from "../../config/env.schema";
import { LocalPrivateObjectStore } from "./local-object-store";
import { S3ObjectStore } from "./s3-object-store";
import { OBJECT_STORAGE_PORT, ObjectStoragePort } from "./storage.port";

@Global()
@Module({
  providers: [
    {
      provide: OBJECT_STORAGE_PORT,
      inject: [ConfigService],
      useFactory: (config: ConfigService<AppEnv, true>): ObjectStoragePort => {
        const driver = config.get("STORAGE_DRIVER", { infer: true });
        if (driver === "s3") {
          const endpoint = config.get("S3_ENDPOINT", { infer: true });
          const bucket = config.get("S3_BUCKET", { infer: true });
          const accessKeyId = config.get("S3_ACCESS_KEY_ID", { infer: true });
          const secretKey = config.get("S3_SECRET_KEY", { infer: true });
          if (!endpoint || !bucket || !accessKeyId || !secretKey) {
            throw new Error(
              "S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, and S3_SECRET_KEY are required when STORAGE_DRIVER=s3",
            );
          }
          return new S3ObjectStore({
            endpoint,
            bucket,
            region: config.get("S3_REGION", { infer: true }),
            accessKeyId,
            secretKey,
          });
        }
        return new LocalPrivateObjectStore(config.get("STORAGE_LOCAL_DIR", { infer: true }));
      },
    },
  ],
  exports: [OBJECT_STORAGE_PORT],
})
export class StorageModule {}
