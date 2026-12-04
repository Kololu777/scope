import { use, useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { ViewSession, ViewSessionContext } from "./viewSession";

export function WorkspaceView({ id, children }: { id: string; children: ReactNode }) {
  const [session] = useState(() => new ViewSession(id));
  useLayoutEffect(() => {
    let detach = session.attach();
    const hide = () => detach();
    window.addEventListener("pagehide", hide);
    const restore = (e: PageTransitionEvent) => {
      if (e.persisted) detach = session.attach();
    };
    window.addEventListener("pageshow", restore);
    return () => {
      detach();
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", restore);
    };
  }, [session]);
  return <ViewSessionContext value={session}>{children}</ViewSessionContext>;
}

const idle = () => () => {},
  disconnected = () => false;

export function SyncViewButton() {
  const session = use(ViewSessionContext);
  const active = useSyncExternalStore(
    session?.subscribe ?? idle,
    session?.connected ?? disconnected,
  );
  const [sent, setSent] = useState(false);
  const timerRef = useRef<number | undefined>(undefined);
  const sync = useCallback(() => {
    session?.sync();
    setSent(true);
    clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setSent(false), 1400);
  }, [session]);
  useLayoutEffect(() => () => clearTimeout(timerRef.current), []);
  if (!active) return null;
  const hint = session?.embedded
    ? "外側の画面をこのプレビューに同期"
    : "今の画面を内側のプレビューに同期";
  return (
    <button
      type="button"
      className="btn sync-view"
      onClick={sync}
      aria-label="表示を同期"
      title={hint}
    >
      <RefreshCw size={14} />
      {sent ? "同期しました" : "表示を同期"}
    </button>
  );
}
