import { useViewState } from "../common/viewSession";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  Camera,
  Ellipsis,
  Globe,
  Maximize2,
  Trophy,
  Pencil,
  Minimize2,
  Check,
  Stethoscope,
} from "lucide-react";
import { localWindow } from "../../lib/frame-api";
import { pageView } from "../../lib/inspect";
import { diagnosticKey, emptyView, nextMarkNumber, validUrl } from "../../lib/model";
import {
  diagnosticBelongsToSurface,
  markBelongsToSurface,
  type CanvasSurface,
} from "../../lib/surface";
import { usePopupMenuPosition, usePreviewBridge } from "../../hooks/usePreviewBridge";
import { useBoardStore } from "../../store/boardStore";
import { selectedDiagnosticKeysFor } from "../../store/diagnosticsSlice";
import { Overlay } from "./Overlay";

type Props = {
  surface: CanvasSurface;
  index: number;
  parked: boolean;
};

export function Preview({ surface, index, parked }: Props) {
  const board = useBoardStore((s) => s.board);
  const config = useBoardStore((s) => s.config);
  const currentId = useBoardStore((s) => s.current.id);
  const visibleMarks = useBoardStore((s) => s.visibleMarks);
  const selectedSurfaceKey = useBoardStore((s) => s.selectedSurfaceKey);
  const normalizedView = useBoardStore((s) => s.normalizedView);
  const isResponsiveCanvas = useBoardStore((s) => s.isResponsiveCanvas);
  const activeResponsiveDevices = useBoardStore((s) => s.activeResponsiveDevices);
  const boardAnnotate = useBoardStore((s) => s.annotate);
  const boardTool = useBoardStore((s) => s.tool);
  const color = useBoardStore((s) => s.color);
  const tab = useBoardStore((s) => s.tab);
  const inspector = useBoardStore((s) => s.inspector);
  const markId = useBoardStore((s) => s.markId);
  const modal = useBoardStore((s) => s.modal);
  const viewsBySurface = useBoardStore((s) => s.viewsBySurface);
  const inspectMode = useBoardStore((s) => s.inspectMode);
  const inspectCapBySurface = useBoardStore((s) => s.inspectCapBySurface);
  const measure = useBoardStore((s) => s.measure);
  const diagnosticsByVariant = useBoardStore((s) => s.diagnosticsByVariant);
  const selectedDiagByVariant = useBoardStore((s) => s.selectedDiagByVariant);
  const hoveredDiagKey = useBoardStore((s) => s.hoveredDiagKey);
  const snapshottingId = useBoardStore((s) => s.snapshottingId);

  const updateSurfaceInspectCap = useBoardStore((s) => s.updateSurfaceInspectCap);
  const snapshotVariant = useBoardStore((s) => s.snapshotVariant);
  const revertVariantToLive = useBoardStore((s) => s.revertVariantToLive);
  const runDiagnostics = useBoardStore((s) => s.runDiagnostics);
  const openDiagnosticsTab = useBoardStore((s) => s.openDiagnosticsTab);
  const annotateDiagnostic = useBoardStore((s) => s.annotateDiagnostic);
  const toggleDiagnosticSelect = useBoardStore((s) => s.toggleDiagnosticSelect);
  const setHoveredDiagKey = useBoardStore((s) => s.setHoveredDiagKey);
  const toggleAnnotate = useBoardStore((s) => s.toggleAnnotate);
  const setMarkId = useBoardStore((s) => s.setMarkId);
  const disarm = useBoardStore((s) => s.disarm);
  const inspect = useBoardStore((s) => s.inspect);
  const createMark = useBoardStore((s) => s.createMark);
  const connectMark = useBoardStore((s) => s.connectMark);
  const setPendingConnect = useBoardStore((s) => s.setPendingConnect);
  const setEditingInteracting = useBoardStore((s) => s.setEditingInteracting);
  const openMarkModal = useBoardStore((s) => s.openMarkModal);
  const updateGeometry = useBoardStore((s) => s.updateGeometry);
  const activate = useBoardStore((s) => s.activate);
  const setActiveDevice = useBoardStore((s) => s.setActiveDevice);
  const setViewport = useBoardStore((s) => s.setViewport);
  const showView = useBoardStore((s) => s.showView);
  const setModal = useBoardStore((s) => s.setModal);
  const prefer = useBoardStore((s) => s.prefer);
  const viewChange = useBoardStore((s) => s.viewChange);
  const handleFrameReady = useBoardStore((s) => s.handleFrameReady);
  const registerFrame = useBoardStore((s) => s.registerFrame);

  const variant = surface.variant;
  const displayName = surface.name;
  const snapshot = surface.snapshot;
  const size = surface.viewport;
  const badge = surface.badge;

  const focus = normalizedView === "single";
  const selectedCard = !parked && selectedSurfaceKey === surface.surfaceKey;
  const preferred = board.preferred === surface.variantId;
  const anchoredMark = modal?.type === "mark" ? modal.mark : null;
  const adding = modal?.type === "mark" ? (modal.adding ?? null) : null;
  const ownsAnchored =
    !parked &&
    Boolean(
      anchoredMark &&
      markBelongsToSurface(anchoredMark, surface, activeResponsiveDevices, config.viewport),
    );
  const annotate = !parked && (boardAnnotate || ownsAnchored);
  const tool = adding ? (ownsAnchored ? adding : "select") : boardTool;
  const view = viewsBySurface[surface.surfaceKey] ?? emptyView;
  const selected = anchoredMark
    ? anchoredMark.kind === "rectangle" || anchoredMark.kind === "ellipse"
      ? anchoredMark.id
      : null
    : markId;
  const editingMarkId = ownsAnchored && anchoredMark ? anchoredMark.id : null;
  const inspectActive =
    !parked &&
    inspectMode &&
    !anchoredMark &&
    inspectCapBySurface[surface.surfaceKey]?.state === "ready";
  const matchesMeasure =
    !parked &&
    measure?.id === surface.variantId &&
    (measure.deviceId ?? undefined) === surface.deviceId;
  const measurement = matchesMeasure ? measure.value : null;
  const measurementView = matchesMeasure ? measure.view : undefined;
  const diagnostics = parked
    ? undefined
    : diagnosticsByVariant[surface.variantId]?.filter((d) =>
        diagnosticBelongsToSurface(d, surface),
      );
  const diagnosticsMode =
    !parked &&
    tab === "diagnostics" &&
    inspector &&
    !anchoredMark &&
    !inspectMode &&
    (isResponsiveCanvas || surface.variantId === currentId);
  const selectedDiagnosticKeys = useMemo(
    () => selectedDiagnosticKeysFor(diagnosticsByVariant, selectedDiagByVariant, surface.variantId),
    [diagnosticsByVariant, selectedDiagByVariant, surface.variantId],
  );
  const hoveredDiagnosticKey =
    isResponsiveCanvas || surface.variantId === currentId ? hoveredDiagKey : null;
  const snapshotting = snapshottingId === surface.surfaceKey;
  const marks = parked
    ? []
    : visibleMarks
        .filter(
          (m) =>
            markBelongsToSurface(m, surface, activeResponsiveDevices, config.viewport) &&
            m.id !== anchoredMark?.id,
        )
        .concat(ownsAnchored && anchoredMark ? [anchoredMark] : []);

  const onActivate = () => {
    if (surface.deviceId) setActiveDevice(surface.deviceId);
    else activate(surface.variantId);
  };
  const onFocus = () => {
    if (surface.deviceId) {
      setViewport(surface.viewport.width, surface.viewport.height);
      showView("single");
    } else {
      activate(surface.variantId);
      showView(focus ? "canvas" : "single");
    }
  };
  const onHoverDiagnostic = (key: string | null) => {
    if (isResponsiveCanvas || surface.variantId === currentId) {
      setHoveredDiagKey(key);
    }
  };

  const holderRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const [frameName] = useState(() => "scope-frame-" + crypto.randomUUID());
  const [width, setWidth] = useState(0);
  const [reloadState, setReloadState] = useState({ url: variant.url, count: 0 });
  const epoch = reloadState.url === variant.url ? reloadState.count : 0;
  const [menu, setMenu] = useViewState("preview.menu." + surface.surfaceKey, false);

  const menuRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const loadedUrlRef = useRef<string | null>(null);

  useEffect(() => {
    const el = holderRef.current!;
    const resize = new ResizeObserver(() => setWidth(el.clientWidth));
    resize.observe(el);
    return () => resize.disconnect();
  }, []);

  usePreviewBridge({
    frameRef,
    loadedUrlRef,
    url: variant.url,
    snapshot,
    epoch,
    annotate,
    toggleKey: config.shortcuts.toggle,
    onFrame: (el) => registerFrame(surface, el),
    onView: (nextView) => viewChange(surface, nextView),
    onActivate,
    onToggle: toggleAnnotate,
    onReady: surface.deviceId
      ? undefined
      : (el) => handleFrameReady(surface.variantId, surface.variant.url, index, el),
    onInspectCapability: (cap) => updateSurfaceInspectCap(surface.surfaceKey, cap),
  });

  const closeMenu = useCallback(() => setMenu(false), [setMenu]);
  const menuPos = usePopupMenuPosition(menu, menuRef, popupRef, closeMenu);
  const configured = new URL(variant.url, location.href);
  const address =
    view.href && validUrl(view.href) ? new URL(view.href, configured).href : configured.href;

  return (
    <article
      data-scope-component="Preview"
      data-scope-source="src/components/board/Preview.tsx"
      className={"candidate " + (selectedCard ? "is-selected" : "")}
      aria-label={"候補 " + badge + " " + displayName}
      onPointerDownCapture={onActivate}
    >
      <div className="candidate-head">
        <div className="candidate-identity">
          <button className="candidate-title" onClick={onActivate}>
            <span className={"letter " + (selectedCard ? "chosen" : "")}>{badge}</span>
            <span className="candidate-name">{displayName}</span>
            {snapshot && (
              <span className="snapshot-badge" title="静止画＋DOM マップ解析モード">
                静止画
              </span>
            )}
            {diagnostics?.length || snapshot?.errorCount ? (
              <span
                role="button"
                tabIndex={0}
                className="diag-count-badge"
                title={`自動診断 ${diagnostics?.length || snapshot?.errorCount} 件（クリックで診断タブを開く）`}
                onClick={(e) => {
                  e.stopPropagation();
                  openDiagnosticsTab(surface);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    e.stopPropagation();
                    openDiagnosticsTab(surface);
                  }
                }}
              >
                <AlertTriangle size={11} />
                {diagnostics?.length || snapshot?.errorCount}
              </span>
            ) : null}
            {preferred && <Trophy size={14} className="preferred-icon" />}
          </button>
          <a
            className="candidate-url"
            title={address}
            aria-label={address + " を別タブで開く"}
            href={address}
            target="_blank"
            rel="noopener noreferrer"
          >
            {address}
          </a>
        </div>
        <div className="card-actions">
          <button
            className="icon tiny expand"
            onClick={onFocus}
            title={focus ? "比較に戻る" : "単体で表示"}
            aria-label={focus ? "比較に戻る" : "単体で表示"}
          >
            {focus ? <Minimize2 /> : <Maximize2 />}
          </button>
          <div className="menu-wrap" ref={menuRef}>
            <button
              className="icon tiny"
              title="候補メニュー"
              aria-label={"候補 " + badge + " のメニュー"}
              aria-expanded={menu}
              onClick={() => setMenu(!menu)}
            >
              <Ellipsis />
            </button>
            {menu &&
              createPortal(
                <div
                  className="popup-menu popup-menu-portal"
                  ref={popupRef}
                  style={
                    menuPos
                      ? { position: "fixed", top: menuPos.top, left: menuPos.left, right: "auto" }
                      : { position: "fixed", visibility: "hidden", top: 0, left: 0 }
                  }
                >
                  <button
                    onClick={() => {
                      setModal({ type: "variant", variant });
                      setMenu(false);
                    }}
                  >
                    <Pencil />
                    候補を編集
                  </button>
                  <button
                    disabled={snapshotting}
                    onClick={() => {
                      void snapshotVariant(surface);
                      setMenu(false);
                    }}
                  >
                    <Camera />
                    {snapshotting
                      ? "撮影中…"
                      : snapshot
                        ? "最新を再撮影"
                        : "静止画＋DOM 解析に切替"}
                  </button>
                  {snapshot && (
                    <button
                      onClick={() => {
                        revertVariantToLive(surface);
                        setMenu(false);
                      }}
                    >
                      <Globe />
                      ライブ表示に戻す
                    </button>
                  )}
                  <button
                    onClick={() => {
                      void runDiagnostics(surface);
                      setMenu(false);
                    }}
                  >
                    <Stethoscope />
                    この画面を診断
                  </button>
                  <button
                    onClick={() => {
                      prefer(surface.variantId);
                      setMenu(false);
                    }}
                  >
                    {preferred ? <Check /> : <Trophy />}
                    {preferred ? "採用候補を解除" : "採用候補にする"}
                  </button>
                </div>,
                document.body,
              )}
          </div>
        </div>
      </div>
      <div
        ref={holderRef}
        className="preview-window"
        style={{
          aspectRatio: snapshot
            ? snapshot.width + "/" + snapshot.height
            : size.width + "/" + size.height,
        }}
      >
        {snapshot ? (
          <img
            className="snapshot-surface"
            src={snapshot.imageUrl}
            alt={badge + " · " + displayName + " スナップショット"}
            draggable={false}
          />
        ) : (
          <iframe
            ref={frameRef}
            name={frameName}
            src={variant.url}
            title={badge + " · " + displayName + " プレビュー"}
            tabIndex={annotate ? -1 : 0}
            inert={annotate}
            style={{
              width: size.width,
              height: size.height,
              transform: "scale(" + width / size.width + ")",
              visibility: width ? "visible" : "hidden",
            }}
            onLoad={(e) => {
              loadedUrlRef.current = variant.url;
              const win = localWindow(e.currentTarget);
              if (win) {
                viewChange(surface, pageView(win));
              } else if (epoch === 0) {
                viewChange(surface, { href: e.currentTarget.src, scroll: { x: 0, y: 0 } });
              } else {
                // Subsequent cross-origin navigation cannot be read without a bridge message;
                // mark as unconfirmed so old-page pins hide and new marks are not attributed to the old URL.
                viewChange(surface, { href: "about:unconfirmed", scroll: { x: 0, y: 0 } });
              }
              setReloadState((prev) => ({
                url: variant.url,
                count: prev.url === variant.url ? prev.count + 1 : 1,
              }));
            }}
          />
        )}
        {annotate && (
          <Overlay
            key={tool + ":" + inspectActive + ":" + epoch}
            nextNumber={nextMarkNumber(board.marks)}
            marks={marks}
            view={view}
            size={snapshot ? { width: snapshot.width, height: snapshot.height } : size}
            tool={tool}
            color={color}
            selected={selected}
            editingMarkId={editingMarkId}
            variant={variant.id}
            inspect={inspectActive}
            diagnosticsMode={diagnosticsMode}
            highlightedDiagnostic={
              diagnosticsMode && hoveredDiagnosticKey
                ? (diagnostics?.find((d) => diagnosticKey(d) === hoveredDiagnosticKey) ?? null)
                : null
            }
            measurement={measurement}
            measurementView={measurementView}
            onSelect={setMarkId}
            onDisarm={disarm}
            onInspect={(p) => void inspect(surface, p)}
            onCreate={(kind, a, b) => createMark(surface, kind, a, b)}
            onConnect={(fromPart, tip, toPart, box, boxKind) =>
              connectMark(surface, fromPart, tip, toPart, box, boxKind)
            }
            onPendingConnectChange={setPendingConnect}
            onInteractingChange={setEditingInteracting}
            onEditMark={(mark) => openMarkModal(mark, true)}
            onGeometry={updateGeometry}
          />
        )}
        {annotate &&
          diagnosticsMode &&
          diagnostics
            ?.filter((d) => d.rect && d.rect.width > 0 && d.rect.height > 0)
            .slice(0, 12)
            .map((d) => {
              const surfSize = snapshot ? { width: snapshot.width, height: snapshot.height } : size;
              const key = diagnosticKey(d);
              const checked = selectedDiagnosticKeys.has(key);
              const hovered = hoveredDiagnosticKey === key;
              const dx = d.view ? d.view.scroll.x - view.scroll.x : 0;
              const dy = d.view ? d.view.scroll.y - view.scroll.y : 0;
              const pinX = ((d.rect!.x + d.rect!.width + dx) / surfSize.width) * 100;
              const pinY = ((d.rect!.y + dy) / surfSize.height) * 100;
              return (
                <button
                  key={`${key}:${d.rect!.x},${d.rect!.y}`}
                  type="button"
                  className={
                    "diag-pin " +
                    d.severity +
                    (checked ? " is-checked" : "") +
                    (hovered ? " is-hovered" : "")
                  }
                  aria-pressed={checked}
                  title={`[${d.severity.toUpperCase()}/${d.kind}] ${d.message}（クリックでプロンプト対象を切替）`}
                  style={{
                    left: Math.min(98, Math.max(2, pinX)) + "%",
                    top: Math.min(98, Math.max(2, pinY)) + "%",
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onMouseEnter={() => onHoverDiagnostic(key)}
                  onMouseLeave={() => onHoverDiagnostic(null)}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleDiagnosticSelect(surface.variantId, d);
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    annotateDiagnostic(surface.variantId, d);
                  }}
                >
                  {checked ? <Check size={10} strokeWidth={3} /> : "!"}
                </button>
              );
            })}
      </div>
    </article>
  );
}
