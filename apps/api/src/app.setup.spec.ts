import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Controller, Get, Module } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { configureApp } from "./app.setup";

@Controller("ping")
class PingController {
  @Get()
  ping() {
    return { ok: true };
  }
}

@Module({
  controllers: [PingController],
})
class PingTestModule {}

describe("configureApp with WEB_DIST_DIR (Heroku single-origin mode)", () => {
  let tempDir: string;

  beforeAll(() => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), "certchain-web-dist-"));
    mkdirSync(path.join(tempDir, "assets"), { recursive: true });
    writeFileSync(path.join(tempDir, "index.html"), "<!doctype html><div id='root'>SPA</div>");
    writeFileSync(path.join(tempDir, "logo.svg"), "<svg></svg>");
    writeFileSync(path.join(tempDir, "assets", "bundle.js"), "window.__APP_READY__ = true;");
  });

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("serves static assets and SPA routes while forwarding /v1 and /docs to NestJS", async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PingTestModule],
    }).compile();

    const app = moduleRef.createNestApplication();
    configureApp(app, "https://certchain-app.herokuapp.com", 1, tempDir);
    await app.init();

    try {
      const server = app.getHttpServer();

      const apiRes = await request(server).get("/v1/ping").expect(200);
      expect(apiRes.body).toEqual({ ok: true });

      await request(server).get("/v1/missing").expect(404);
      await request(server).get("/docs").expect(404);

      const assetRes = await request(server).get("/assets/bundle.js").expect(200);
      expect(assetRes.headers["cache-control"]).toContain("immutable");

      await request(server).get("/logo.svg").expect(200);

      const spaRoot = await request(server).get("/").expect(200);
      expect(spaRoot.text).toContain("SPA");
      expect(spaRoot.headers["cache-control"]).toContain("no-cache");

      const spaDeepLink = await request(server).get("/verify/CERT-7K4P-001").expect(200);
      expect(spaDeepLink.text).toContain("SPA");
    } finally {
      await app.close();
    }
  });
});
