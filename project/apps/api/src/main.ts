import { Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { AppModule } from "./app.module";
import { configureApp } from "./app.setup";
import { AppEnv } from "./config/env.schema";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  const config = app.get<ConfigService<AppEnv, true>>(ConfigService);
  const nodeEnv = config.get("NODE_ENV", { infer: true });
  const port = config.get("PORT", { infer: true });
  const webOrigin = config.get("WEB_ORIGIN", { infer: true });
  const trustProxy = config.get("TRUST_PROXY", { infer: true });
  const enableSwagger = config.get("ENABLE_SWAGGER", { infer: true });
  const webDistDir = config.get("WEB_DIST_DIR", { infer: true });

  configureApp(app, webOrigin, trustProxy, webDistDir);
  app.enableShutdownHooks();

  const shouldEnableSwagger = enableSwagger ?? nodeEnv !== "production";
  if (shouldEnableSwagger) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle("CertChain Business API")
      .setDescription(
        "API phát hành, quản lý, thu hồi và xác thực chứng chỉ đào tạo (offchain / mock / evm)",
      )
      .setVersion("1.0")
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup("docs", app, document);
  }

  await app.listen(port, "0.0.0.0");
  const logger = new Logger("Bootstrap");
  const docsHint = shouldEnableSwagger ? "Swagger: /docs" : "Swagger: disabled";
  logger.log(`API server listening on http://0.0.0.0:${port}/v1 (${docsHint})`);
}

void bootstrap();
