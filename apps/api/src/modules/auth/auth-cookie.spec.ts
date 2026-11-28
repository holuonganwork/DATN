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
    it("converts s, m, h, d and numeric seconds strings accurately", () => {
      expect(parseExpiresInMs("8h")).toBe(8 * 60 * 60 * 1000);
      expect(parseExpiresInMs("30m")).toBe(30 * 60 * 1000);
      expect(parseExpiresInMs("2d")).toBe(2 * 24 * 60 * 60 * 1000);
      expect(parseExpiresInMs("45s")).toBe(45 * 1000);
      expect(parseExpiresInMs("120")).toBe(120 * 1000);
    });

    it("falls back to 8 hours for invalid expressions", () => {
      expect(parseExpiresInMs("invalid")).toBe(8 * 60 * 60 * 1000);
      expect(parseExpiresInMs("0h")).toBe(8 * 60 * 60 * 1000);
    });
  });
});
