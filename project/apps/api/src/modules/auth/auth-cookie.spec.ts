import { buildAuthCookieOptions, buildClearAuthCookieOptions } from "./auth-cookie";

describe("auth-cookie options", () => {
  it("uses httpOnly, lax, and non-secure cookies by default in development", () => {
    const opts = buildAuthCookieOptions("development", 3600_000);
    expect(opts).toEqual({
      httpOnly: true,
      sameSite: "lax",
      secure: false,
      path: "/",
      maxAge: 3600_000,
    });
  });

  it("enables secure cookies in production and propagates custom sameSite", () => {
    const setOpts = buildAuthCookieOptions("production", 7200_000, "none");
    expect(setOpts).toEqual({
      httpOnly: true,
      sameSite: "none",
      secure: true,
      path: "/",
      maxAge: 7200_000,
    });

    const clearOpts = buildClearAuthCookieOptions("production", "strict");
    expect(clearOpts).toEqual({
      httpOnly: true,
      sameSite: "strict",
      secure: true,
      path: "/",
    });
  });
});
