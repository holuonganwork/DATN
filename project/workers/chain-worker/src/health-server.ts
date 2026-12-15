import http from "node:http";
import { PrismaClient } from "@prisma/client";
import { WorkerMetrics } from "./metrics";

export interface HealthServerOptions {
  port: number;
  prisma: PrismaClient;
  pingRedis: () => Promise<boolean>;
  chainId: number;
  registryAddress: string;
  metrics: WorkerMetrics;
}

export class WorkerHealthServer {
  private server: http.Server | null = null;
  private readonly options: HealthServerOptions;

  constructor(options: HealthServerOptions) {
    this.options = options;
  }

  async start(): Promise<number> {
    if (this.server) {
      const addr = this.server.address();
      return typeof addr === "object" && addr ? addr.port : this.options.port;
    }

    const server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(this.options.port, "0.0.0.0", () => {
        server.off("error", reject);
        resolve();
      });
    });

    this.server = server;
    const addr = server.address();
    return typeof addr === "object" && addr ? addr.port : this.options.port;
  }

  async close(): Promise<void> {
    if (!this.server) {
      return;
    }
    const target = this.server;
    this.server = null;
    await new Promise<void>((resolve) => {
      target.close(() => resolve());
    });
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const pathname = (req.url || "/").split("?")[0];

    if (pathname === "/metrics") {
      const body = this.options.metrics.renderPrometheus();
      res.writeHead(200, { "content-type": "text/plain; version=0.0.4; charset=utf-8" });
      res.end(body);
      return;
    }

    if (pathname === "/health") {
      let dbUp = false;
      let redisUp = false;
      let checkpoint: { lastProcessedBlock: number; lastProcessedLogIndex: number } | null = null;

      try {
        await this.options.prisma.$queryRaw`SELECT 1`;
        dbUp = true;
        const cp = await this.options.prisma.indexerCheckpoint.findUnique({
          where: {
            chainId_contractAddress: {
              chainId: this.options.chainId,
              contractAddress: this.options.registryAddress.toLowerCase(),
            },
          },
          select: { lastProcessedBlock: true, lastProcessedLogIndex: true },
        });
        checkpoint = cp;
      } catch {
        dbUp = false;
      }

      try {
        redisUp = await this.options.pingRedis();
      } catch {
        redisUp = false;
      }

      const ok = dbUp && redisUp;
      const payload = {
        status: ok ? "ok" : "degraded",
        database: dbUp ? "up" : "down",
        redis: redisUp ? "up" : "down",
        checkpoint,
        metrics: this.options.metrics.snapshot(),
      };
      res.writeHead(ok ? 200 : 503, { "content-type": "application/json; charset=utf-8" });
      res.end(`${JSON.stringify(payload)}\n`);
      return;
    }

    res.writeHead(404, { "content-type": "application/json; charset=utf-8" });
    res.end('{"error":"Not Found"}\n');
  }
}
