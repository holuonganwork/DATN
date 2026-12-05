import { Inject, Injectable, NestMiddleware, Optional } from "@nestjs/common";
import { NextFunction, Request, Response } from "express";
import { ID_GENERATOR_PORT, IdGenerator, UlidGenerator } from "./id-generator";

export interface CorrelatedRequest extends Request {
  correlationId?: string;
}

@Injectable()
export class CorrelationIdMiddleware implements NestMiddleware {
  constructor(
    @Optional()
    @Inject(ID_GENERATOR_PORT)
    private readonly idGenerator: IdGenerator = new UlidGenerator(),
  ) {}

  use(req: CorrelatedRequest, res: Response, next: NextFunction): void {
    const incoming = req.header("x-correlation-id");
    const correlationId =
      incoming && incoming.trim().length > 0 && incoming.trim().length <= 100
        ? incoming.trim()
        : this.idGenerator.next("corr");
    req.correlationId = correlationId;
    res.setHeader("X-Correlation-Id", correlationId);
    next();
  }
}
