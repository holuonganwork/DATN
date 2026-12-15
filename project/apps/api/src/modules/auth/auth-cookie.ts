import type { CookieOptions, Request } from "express";

export const AUTH_COOKIE_NAME = "certchain_access_token";

export type AuthCookieSameSite = "lax" | "strict" | "none";

const DEFAULT_AUTH_COOKIE_MAX_AGE_MS = 8 * 60 * 60 * 1000;

const UNIT_MULTIPLIERS_MS: Record<string, number> = {
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
};

/** Parses JWT expiration strings like "8h" or "120s" into milliseconds for cookie maxAge. */
export const parseExpiresInMs = (expiresIn: string): number => {
  const normalized = expiresIn.trim().toLowerCase();
  const match = /^([1-9]\d*)([smhd])$/.exec(normalized);
  if (!match) {
    return DEFAULT_AUTH_COOKIE_MAX_AGE_MS;
  }
  const amount = Number(match[1]);
  const unit = match[2];
  const multiplier = UNIT_MULTIPLIERS_MS[unit] ?? 1000;
  return amount > 0 ? amount * multiplier : DEFAULT_AUTH_COOKIE_MAX_AGE_MS;
};

/** Extracts the access token from the HTTP Cookie header without extra middleware. */
export const extractTokenFromCookie = (req: Request): string | null => {
  const cookieHeader = req.headers?.cookie;
  if (typeof cookieHeader !== "string" || cookieHeader.trim().length === 0) {
    return null;
  }

  for (const part of cookieHeader.split(";")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) continue;
    const name = part.slice(0, eqIndex).trim();
    if (name !== AUTH_COOKIE_NAME) continue;

    const rawValue = part.slice(eqIndex + 1).trim();
    if (!rawValue) return null;
    try {
      const decoded = decodeURIComponent(rawValue).trim();
      return decoded.length > 0 ? decoded : null;
    } catch {
      return rawValue;
    }
  }

  return null;
};

export const buildAuthCookieOptions = (
  nodeEnv: string,
  maxAgeMs: number,
  sameSite: AuthCookieSameSite = "lax",
): CookieOptions => ({
  httpOnly: true,
  sameSite,
  secure: nodeEnv === "production",
  path: "/",
  maxAge: maxAgeMs,
});

export const buildClearAuthCookieOptions = (
  nodeEnv: string,
  sameSite: AuthCookieSameSite = "lax",
): CookieOptions => ({
  httpOnly: true,
  sameSite,
  secure: nodeEnv === "production",
  path: "/",
});
