import { useEffect, useRef, useState } from "react";
import type { NavigateFunction } from "react-router-dom";
import {
  getDefaultConsoleRoute,
  LOGIN_ROUTE,
  resolvePostLoginRoute,
  roleLabels,
  type NoticeBanner,
  type SessionUser,
} from "../domain";
import { getMe, login, logout, setUnauthorizedHandler, type WorkspaceQueryParams } from "../services";

interface UseAuthSessionOptions {
  pathname: string;
  redirectTarget: string | null;
  navigate: NavigateFunction;
  showNotice: (tone: NoticeBanner["tone"], message: string) => void;
  refreshWorkspace: (targetUser: SessionUser | null, overrides?: WorkspaceQueryParams) => Promise<void>;
  onResetSelection: (nextOrgId: string) => void;
  onResetPagination: () => void;
}

export function useAuthSession({
  pathname,
  redirectTarget,
  navigate,
  showNotice,
  refreshWorkspace,
  onResetSelection,
  onResetPagination,
}: UseAuthSessionOptions) {
  const [session, setSession] = useState<SessionUser | null>(null);
  const [isAuthChecking, setIsAuthChecking] = useState<boolean>(true);
  const [isLoggingIn, setIsLoggingIn] = useState<boolean>(false);
  const [isLoggingOut, setIsLoggingOut] = useState<boolean>(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const pathnameRef = useRef<string>(pathname);
  pathnameRef.current = pathname;

  useEffect(() => {
    let active = true;

    setUnauthorizedHandler(() => {
      if (!active) return;
      setSession(null);
      setLogoutError(null);
      onResetSelection("");
      void refreshWorkspace(null);
      showNotice("warning", "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");
      const currentPath = pathnameRef.current;
      if (currentPath.startsWith("/console")) {
        navigate(`${LOGIN_ROUTE}?redirect=${encodeURIComponent(currentPath)}`, { replace: true });
      }
    });

    async function bootstrapAuth() {
      try {
        const me = await getMe();
        if (!active) return;
        setSession(me);
        onResetSelection(me.organizationId ?? "");
        await refreshWorkspace(me, { selectedOrgId: me.organizationId ?? undefined });
      } catch {
        if (!active) return;
        setSession(null);
        await refreshWorkspace(null);
      } finally {
        if (active) {
          setIsAuthChecking(false);
        }
      }
    }

    void bootstrapAuth();

    return () => {
      active = false;
      setUnauthorizedHandler(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function openAuthGate(redirectPath?: string) {
    setAuthError(null);
    navigate(
      redirectPath ? `${LOGIN_ROUTE}?redirect=${encodeURIComponent(redirectPath)}` : LOGIN_ROUTE,
    );
  }

  function openPortal() {
    if (session) {
      navigate(getDefaultConsoleRoute(session.role));
      return;
    }
    openAuthGate();
  }

  async function handleLoginSubmit(credentials: { email: string; password: string }): Promise<void> {
    setIsLoggingIn(true);
    setAuthError(null);
    setLogoutError(null);
    try {
      const res = await login(credentials);
      onResetSelection(res.user.organizationId ?? "");
      onResetPagination();
      await refreshWorkspace(res.user, {
        selectedOrgId: res.user.organizationId ?? undefined,
        batchesPage: 1,
        credentialsPage: 1,
        learnersPage: 1,
        auditPage: 1,
      });
      setSession(res.user);
      navigate(resolvePostLoginRoute(res.user.role, redirectTarget), { replace: true });
      showNotice(
        "success",
        `Đã đăng nhập ${res.user.displayName} (${roleLabels[res.user.role]}).`,
      );
    } catch (error) {
      setSession(null);
      const message =
        error instanceof Error ? error.message : "Đăng nhập Backend API thất bại.";
      setAuthError(message);
    } finally {
      setIsLoggingIn(false);
    }
  }

  async function handleLogout(): Promise<void> {
    setIsLoggingOut(true);
    setLogoutError(null);
    try {
      await logout();
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : "Không thể kết nối máy chủ để đăng xuất.";
      const fullError = `Đăng xuất chưa hoàn tất trên máy chủ (${msg}). Phiên làm việc hiện vẫn còn hiệu lực — vui lòng kiểm tra kết nối và thử đăng xuất lại.`;
      setLogoutError(fullError);
      showNotice("danger", `Đăng xuất thất bại: ${msg}`);
      setIsLoggingOut(false);
      return;
    }

    setSession(null);
    setLogoutError(null);
    onResetSelection("");
    setAuthError(null);
    setIsLoggingOut(false);
    await refreshWorkspace(null);
    showNotice("success", "Đã đăng xuất khỏi hệ thống.");
    navigate(LOGIN_ROUTE, { replace: true });
  }

  return {
    session,
    isAuthChecking,
    isLoggingIn,
    isLoggingOut,
    logoutError,
    authError,
    setAuthError,
    openAuthGate,
    openPortal,
    handleLoginSubmit,
    handleLogout,
  };
}
