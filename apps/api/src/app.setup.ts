import path from "node:path";
import { HttpStatus, INestApplication, ValidationPipe } from "@nestjs/common";
import { Express, json, static as expressStatic, text } from "express";
import helmet from "helmet";
import { AppError } from "./common/errors/app-error";
import { ERROR_CODES } from "./common/errors/error-codes";

const SPA_FALLBACK_PATTERN = /^(?!\/(?:v1|docs)(?:\/|$)).*/;

export const configureApp = (
  app: INestApplication,
  webOrigin: string,
  trustProxy: boolean | number = false,
  webDistDir?: string,
): void => {
  const httpServer = app.getHttpAdapter().getInstance() as Express;
  if (trustProxy !== false) {
    httpServer.set("trust proxy", trustProxy);
  }
  app.use(helmet(webDistDir ? { contentSecurityPolicy: false } : undefined));
  app.use(json({ limit: "6mb" }));
  app.use(text({ type: ["text/csv", "text/plain"], limit: "6mb" }));
  app.enableCors({
    origin: webOrigin.split(",").map((item) => item.trim()),
    credentials: true,
  });
  app.setGlobalPrefix("v1");
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: (errors) => {
        const messages = errors.flatMap((err) =>
          err.constraints
            ? Object.values(err.constraints)
            : [`Trường ${err.property} không hợp lệ`],
        );
        return new AppError(
          HttpStatus.BAD_REQUEST,
          ERROR_CODES.VALIDATION_ERROR,
          "Dữ liệu đầu vào không hợp lệ",
          { validationErrors: messages },
        );
      },
    }),
  );

  if (webDistDir) {
    const resolvedWebDir = path.resolve(webDistDir);
    const indexHtmlPath = path.join(resolvedWebDir, "index.html");
    httpServer.use(
      "/assets",
      expressStatic(path.join(resolvedWebDir, "assets"), {
        immutable: true,
        maxAge: "1y",
      }),
    );
    httpServer.use(expressStatic(resolvedWebDir, { index: false }));
    httpServer.get(SPA_FALLBACK_PATTERN, (_req, res, next) => {
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(indexHtmlPath, (err) => {
        if (err) {
          next(err);
        }
      });
    });
  }
};
