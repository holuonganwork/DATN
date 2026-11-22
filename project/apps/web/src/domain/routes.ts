import type { ConsolePage, PublicPage } from "./types";

export const PUBLIC_ROUTES: Record<PublicPage, string> = {
  home: "/",
  verifier: "/verify",
  directory: "/directory",
  standards: "/standards",
};

export const CONSOLE_ROUTES: Record<ConsolePage, string> = {
  overview: "/console/overview",
  batches: "/console/batches",
  credentials: "/console/credentials",
  catalog: "/console/catalog",
  admin: "/console/admin",
  events: "/console/audit",
};

export const LOGIN_ROUTE = "/login";

export const verifyCodeRoute = (code: string): string =>
  `/verify/${encodeURIComponent(code.trim().toUpperCase())}`;

export const resolvePublicPage = (pathname: string): PublicPage => {
  if (pathname === PUBLIC_ROUTES.verifier || pathname.startsWith(`${PUBLIC_ROUTES.verifier}/`)) {
    return "verifier";
  }
  if (pathname === PUBLIC_ROUTES.directory) {
    return "directory";
  }
  if (pathname === PUBLIC_ROUTES.standards) {
    return "standards";
  }
  return "home";
};

export const resolveConsolePage = (pathname: string): ConsolePage => {
  for (const [page, routePath] of Object.entries(CONSOLE_ROUTES) as [ConsolePage, string][]) {
    if (pathname === routePath) {
      return page;
    }
  }
  return "overview";
};

export const sanitizeConsoleRedirect = (raw: string | null): string | null => {
  if (!raw) return null;
  const allowedPaths = Object.values(CONSOLE_ROUTES);
  return allowedPaths.includes(raw) ? raw : null;
};
