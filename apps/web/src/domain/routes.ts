import type { ConsolePage, PublicPage, UserRole } from "./types";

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
  holder: "/console/my-credentials",
};

export const LOGIN_ROUTE = "/login";

export const ROLE_ALLOWED_CONSOLE_PAGES: Record<UserRole, readonly ConsolePage[]> = {
  SYSTEM_ADMIN: ["admin", "events", "overview"],
  ISSUER_OPERATOR: ["overview", "batches", "credentials", "catalog"],
  ISSUER_APPROVER: ["overview", "batches", "credentials", "catalog"],
  AUDITOR: ["events", "overview"],
  HOLDER: ["holder"],
};

export const canAccessConsolePage = (role: UserRole, page: ConsolePage): boolean =>
  ROLE_ALLOWED_CONSOLE_PAGES[role].includes(page);

export const getDefaultConsolePage = (role: UserRole): ConsolePage =>
  role === "SYSTEM_ADMIN"
    ? "admin"
    : role === "AUDITOR"
      ? "events"
      : role === "HOLDER"
        ? "holder"
        : "overview";

export const getDefaultConsoleRoute = (role: UserRole): string =>
  CONSOLE_ROUTES[getDefaultConsolePage(role)];

export const resolvePostLoginRoute = (role: UserRole, redirectPath: string | null): string => {
  if (!redirectPath) {
    return getDefaultConsoleRoute(role);
  }
  const matched = (Object.entries(CONSOLE_ROUTES) as [ConsolePage, string][]).find(
    ([, routePath]) => routePath === redirectPath,
  );
  if (matched && canAccessConsolePage(role, matched[0])) {
    return redirectPath;
  }
  return getDefaultConsoleRoute(role);
};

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
