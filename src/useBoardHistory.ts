import { useCallback, useEffect, useRef, useState } from "react";
import { loadBoard, type Board, type Config } from "./model";
type History = { past: Board[]; current: Board; future: Board[] };
type Edit = (history: History) => History;
type Pending = { edit: Edit; before: History; after: History };
function stored(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
export function useBoardHistory(key: string, config: Config) {
  const [initial] = useState(() => {
    const raw = stored(key);
    return {
      raw,
      history: { past: [], current: loadBoard(key, config, raw), future: [] } as History,
    };
  });
  const [history, render] = useState(initial.history),
    [saved, setSaved] = useState(true);
  const base = useRef(initial.history),
    last = useRef(initial.raw),
    pending = useRef<Pending[]>([]),
    scheduled = useRef(false);
  // Apply locally immediately. If a sibling saved in the meantime, replay
  // outstanding edits on its board before writing under the same origin lock.
  const read = useCallback(() => {
    const raw = stored(key);
    if (raw !== last.current) {
      last.current = raw;
      base.current = { current: loadBoard(key, config, raw), past: [], future: [] };
    }
    let head = base.current;
    for (const item of pending.current) {
      if (head !== item.before) {
        item.before = head;
        item.after = item.edit(head);
      }
      head = item.after;
    }
    return head;
  }, [key, config]);
  const commit = useCallback(() => {
    const head = read();
    const raw = JSON.stringify(head.current);
    try {
      if (raw !== last.current) localStorage.setItem(key, raw);
      last.current = raw;
      setSaved(true);
    } catch {
      setSaved(false);
    }
    base.current = head;
    pending.current = [];
    scheduled.current = false;
    render(head);
  }, [key, read]);
  const update = useCallback(
    (edit: Edit) => {
      const before = read(),
        after = edit(before);
      if (before !== after) pending.current.push({ edit, before, after });
      render(after);
      if (scheduled.current) return;
      scheduled.current = true;
      if (navigator.locks)
        void navigator.locks.request(key, commit).catch((e) => {
          if (e.name === "SecurityError") commit();
          else {
            scheduled.current = false;
            setSaved(false);
          }
        });
      else commit();
    },
    [key, read, commit],
  );
  useEffect(() => {
    const refresh = () => render(read());
    const storage = (e: StorageEvent) => {
      if (e.storageArea === localStorage && (e.key === key || e.key === null)) refresh();
    };
    // A queued Web Lock may be released by navigation before its callback runs.
    const flush = () => {
      if (pending.current.length) commit();
    };
    const hidden = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("storage", storage);
    window.addEventListener("pageshow", refresh);
    update((h) => h);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("storage", storage);
      window.removeEventListener("pageshow", refresh);
    };
  }, [key, read, update, commit]);
  return { history, update, saved };
}
