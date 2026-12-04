import { JwtService } from "@nestjs/jwt";
import type { Request } from "express";
import { AUTH_COOKIE_NAME, extractTokenFromCookie, parseExpiresInMs } from "./auth-cookie";

const makeRequestWithCookie = (cookie?: string): Request =>
  ({
    headers: cookie === undefined ? {} : { cookie },
  }) as unknown as Request;

describe("auth-cookie helpers", () => {
  describe("extractTokenFromCookie", () => {
    it("returns null when cookie header is absent or empty", () => {
      expect(extractTokenFromCookie(makeRequestWithCookie(undefined))).toBeNull();
      expect(extractTokenFromCookie(makeRequestWithCookie("   "))).toBeNull();
    });

    it("extracts matching cookie across multiple cookies and URL-encoded values", () => {
      const req = makeRequestWithCookie(
        `theme=light; ${AUTH_COOKIE_NAME}=${encodeURIComponent("jwt.abc.xyz")}; other=1`,
      );
      expect(extractTokenFromCookie(req)).toBe("jwt.abc.xyz");
    });

    it("returns null when target cookie name does not match", () => {
      const req = makeRequestWithCookie("other_cookie=abc123; session_id=999");
      expect(extractTokenFromCookie(req)).toBeNull();
    });
  });

  describe("parseExpiresInMs", () => {
    it("converts explicit s, m, h, d units and matches JwtService token lifetime", async () => {
      expect(parseExpiresInMs("8h")).toBe(8 * 60 * 60 * 1000);
      expect(parseExpiresInMs("30m")).toBe(30 * 60 * 1000);
      expect(parseExpiresInMs("2d")).toBe(2 * 24 * 60 * 60 * 1000);
      expect(parseExpiresInMs("45s")).toBe(45 * 1000);
      expect(parseExpiresInMs("120s")).toBe(120 * 1000);

      const jwt = new JwtService({
        secret: ["unit", "test", "jwt", "signing", "key", "32b"].join("-"),
      });
      for (const expr of ["120s", "15m", "8h"]) {
        const token = await jwt.signAsync({ sub: "usr_1" }, { expiresIn: expr });
        const decoded = jwt.decode(token) as { iat: number; exp: number };
        expect((decoded.exp - decoded.iat) * 1000).toBe(parseExpiresInMs(expr));
      }
    });

    it("falls back to 8 hours for unitless numbers or invalid expressions", () => {
      expect(parseExpiresInMs("120")).toBe(8 * 60 * 60 * 1000);
      expect(parseExpiresInMs("invalid")).toBe(8 * 60 * 60 * 1000);
      expect(parseExpiresInMs("0h")).toBe(8 * 60 * 60 * 1000);
    });
  });
});
