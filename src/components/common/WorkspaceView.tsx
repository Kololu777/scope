import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import { RefreshCw } from "lucide-react";

type Snapshot = Map<string, unknown>;
const scrollSelectors = [
  "html",
  ".board-stage",
  ".side-scroll",
  "dialog[open]",
  ".kanban",
  ".kanban-list",
];
type ScrollOffset = { selector: string; index: number; x: number; y: number };
type ViewMessage = {
  from: string;
  embedded: boolean;
  activeAt: number;
  type: "hello" | "available" | "gone" | "request" | "snapshot";
  to?: string;
  snapshot?: Snapshot;
};
type Field = { read: () => unknown; write: (value: unknown) => void };
type Host = Window & { scopeWorkspaceView?: ViewSession };
function parentSession(key: string) {
  let host: Window = window;
  while (host !== host.parent) {
    host = host.parent;
    try {
      const session = (host as Host).scopeWorkspaceView;
      if (session?.key === key) return session;
    } catch {
      /* Other origins have separate workspaces. */
    }
  }
}

class ViewSession {
  readonly fields = new Map<string, Field>();
  readonly children = new Set<ViewSession>();
  private listeners = new Set<() => void>();
  pending: Snapshot;
  readonly source: ViewSession | undefined;
  private channel?: BroadcastChannel;
  private readonly instance = crypto.randomUUID();
  private readonly peers = new Map<string, number>();
  readonly embedded = window !== window.top;
  private activeAt = Date.now();
  constructor(readonly key: string) {
    this.source = parentSession(key);
    this.pending = this.source?.snapshot() ?? new Map();
  }
  snapshot(): Snapshot {
    const snapshot = new Map([...this.fields].map(([key, field]) => [key, field.read()]));
    const offsets: ScrollOffset[] = scrollSelectors.flatMap((selector) =>
      [...document.querySelectorAll(selector)].map((el, index) => ({
        selector,
        index,
        x: el.scrollLeft,
        y: el.scrollTop,
      })),
    );
    snapshot.set("scrollOffsets", offsets);
    return structuredClone(snapshot);
  }
  private restoreScroll() {
    const offsets = this.pending.get("scrollOffsets") as ScrollOffset[] | undefined;
    this.pending.delete("scrollOffsets");
    if (!offsets) return;
    requestAnimationFrame(() => {
      for (const { selector, index, x, y } of offsets) {
        if (scrollSelectors.includes(selector))
          document.querySelectorAll(selector)[index]?.scrollTo(x, y);
      }
    });
  }
  receive(snapshot: Snapshot) {
    this.pending = structuredClone(snapshot);
    for (const [key, field] of this.fields) {
      if (this.pending.has(key)) {
        field.write(this.pending.get(key));
        this.pending.delete(key);
      }
    }
    this.restoreScroll();
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  connected = () => !!this.source || this.children.size > 0 || this.peers.size > 0;
  private send(type: ViewMessage["type"], to?: string, snapshot?: Snapshot) {
    this.channel?.postMessage({
      type,
      to,
      snapshot,
      from: this.instance,
      embedded: this.embedded,
      activeAt: this.activeAt,
    } satisfies ViewMessage);
  }
  attach() {
    const host = window as Host;
    host.scopeWorkspaceView = this;
    this.restoreScroll();
    this.source?.children.add(this);
    this.source?.notify();
    // A matching ancestor takes priority. Otherwise an explicit sync can use a
    // standalone board on the same origin, without broadcasting edits or drafts on every key.
    if (!this.source && typeof BroadcastChannel !== "undefined") {
      this.channel = new BroadcastChannel("scope.view.v1." + this.key);
      this.channel.onmessage = ({ data: m }: MessageEvent<ViewMessage>) => {
        if (!m || m.embedded === this.embedded || (m.to && m.to !== this.instance)) return;
        if (m.type === "hello" || m.type === "available") {
          this.peers.set(m.from, m.activeAt);
          this.notify();
          if (m.type === "hello") this.send("available", m.from);
        } else if (m.type === "gone") {
          this.peers.delete(m.from);
          this.notify();
        } else if (this.peers.has(m.from) && m.to === this.instance) {
          if (m.type === "request" && !this.embedded)
            this.send("snapshot", m.from, this.snapshot());
          if (m.type === "snapshot" && this.embedded && m.snapshot instanceof Map)
            this.receive(m.snapshot);
        }
      };
      this.send("hello");
    }
    const focus = () => {
      this.activeAt = Date.now();
      this.send("available");
    };
    window.addEventListener("focus", focus);
    return () => {
      window.removeEventListener("focus", focus);
      this.send("gone");
      this.channel?.close();
      this.channel = undefined;
      this.peers.clear();
      this.source?.children.delete(this);
      this.source?.notify();
      if (host.scopeWorkspaceView === this) delete host.scopeWorkspaceView;
    };
  }
  private notify() {
    for (const fn of this.listeners) fn();
  }
  sync() {
    if (this.source) this.receive(this.source.snapshot());
    else if (this.embedded && this.peers.size) {
      const [mostRecent] = [...this.peers.entries()].sort((a, b) => b[1] - a[1]);
      this.send("request", mostRecent[0]);
    } else {
      const snapshot = this.snapshot();
      for (const child of this.children) child.receive(snapshot);
      for (const peer of this.peers.keys()) this.send("snapshot", peer, snapshot);
    }
  }
}
export type ViewSessionHandle = ViewSession;
const Context = createContext<ViewSession | null>(null);
export function useViewSession() {
  return useContext(Context);
}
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
  return <Context.Provider value={session}>{children}</Context.Provider>;
}

// Only visual state is copied, on entering the same workspace or on explicit sync.
// Each mounted editor keeps its own draft between syncs.
export function useViewState<T>(
  name: string,
  initial: T | (() => T),
): [T, Dispatch<SetStateAction<T>>] {
  const session = useContext(Context);
  const [value, set] = useState<T>(() =>
    session?.pending.has(name)
      ? (session.pending.get(name) as T)
      : typeof initial === "function"
        ? (initial as () => T)()
        : initial,
  );
  const current = useRef(value);
  current.current = value;
  useLayoutEffect(() => {
    if (!session) return;
    session.pending.delete(name);
    session.fields.set(name, { read: () => current.current, write: (v) => set(v as T) });
    return () => {
      session.fields.delete(name);
    };
  }, [session, name]);
  return [value, set];
}
const idle = () => () => {},
  disconnected = () => false;
export function SyncViewButton() {
  const session = useContext(Context);
  const active = useSyncExternalStore(
    session?.subscribe ?? idle,
    session?.connected ?? disconnected,
  );
  const [sent, setSent] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const sync = useCallback(() => {
    session?.sync();
    setSent(true);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setSent(false), 1400);
  }, [session]);
  useLayoutEffect(() => () => clearTimeout(timer.current), []);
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
