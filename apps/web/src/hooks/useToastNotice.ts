import { useEffect, useRef, useState } from "react";
import type { NoticeBanner } from "../domain";

export function useToastNotice() {
  const [notice, setNotice] = useState<NoticeBanner | null>(null);
  const [noticeHovered, setNoticeHovered] = useState<boolean>(false);
  const noticeTimerMetaRef = useRef<{ id: number; remainingMs: number }>({
    id: 0,
    remainingMs: 4000,
  });

  function showNotice(tone: NoticeBanner["tone"], message: string) {
    setNoticeHovered(false);
    setNotice((prev) => ({
      id: Math.max(Date.now(), (prev?.id ?? 0) + 1),
      tone,
      message,
    }));
  }

  function dismissNotice() {
    setNotice(null);
    setNoticeHovered(false);
  }

  useEffect(() => {
    if (!notice) {
      return;
    }
    if (noticeTimerMetaRef.current.id !== notice.id) {
      noticeTimerMetaRef.current = { id: notice.id, remainingMs: 4000 };
    }
    if (noticeHovered) {
      return;
    }

    const activeId = notice.id;
    const startedAt = Date.now();
    const timer = window.setTimeout(() => {
      setNotice((current) => (current?.id === activeId ? null : current));
      setNoticeHovered(false);
    }, noticeTimerMetaRef.current.remainingMs);

    return () => {
      window.clearTimeout(timer);
      if (noticeTimerMetaRef.current.id === activeId) {
        noticeTimerMetaRef.current.remainingMs = Math.max(
          0,
          noticeTimerMetaRef.current.remainingMs - (Date.now() - startedAt),
        );
      }
    };
  }, [notice, noticeHovered]);

  return {
    notice,
    noticeHovered,
    setNoticeHovered,
    showNotice,
    dismissNotice,
  };
}
