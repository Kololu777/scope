export type DomInspectAvailability = "same-origin" | "bridge" | "snapshot" | "unavailable";

export type MockElementMeasure = {
  id: string;
  tag: string;
  label: string;
  selector: string;
  source: string;
  rect: { x: number; y: number; width: number; height: number };
  display: string;
  layout: string;
  gap: string;
  padding: string;
  margin: string;
  font: string;
  color: string;
  background: string;
  borderRadius: string;
  linkedNoteId?: string;
  linkedDiagId?: string;
};

export type MockLayoutNote = {
  id: string;
  num: number;
  color: string;
  body: string;
  rect: { x: number; y: number; width: number; height: number };
  elementId: string;
};

export type MockLayoutDiag = {
  id: string;
  severity: "error" | "warning";
  kind: "a11y" | "console" | "network";
  title: string;
  message: string;
  selector: string | null;
  elementId?: string;
  rect?: { x: number; y: number; width: number; height: number };
};

export const LAYOUT_VIEWPORT = { width: 760, height: 520 };

export const AVAILABILITY_META: Record<
  DomInspectAvailability,
  {
    label: string;
    short: string;
    canInspect: boolean;
    tone: "ok" | "warn";
    detail: string;
  }
> = {
  "same-origin": {
    label: "解析可能（同一オリジン）",
    short: "同一オリジン",
    canInspect: true,
    tone: "ok",
    detail: "ライブ DOM からリアルタイムに要素寸法・CSS を読み取れます。",
  },
  bridge: {
    label: "解析可能（ブリッジ接続済）",
    short: "ブリッジ接続",
    canInspect: true,
    tone: "ok",
    detail: "scope-bridge.js 経由で別オリジンアプリの DOM を解析できます。",
  },
  snapshot: {
    label: "解析可能（静止画＋DOM マップ）",
    short: "DOM マップ",
    canInspect: true,
    tone: "ok",
    detail: "Playwright で取得済みの静止画と DOM マップから解析できます。",
  },
  unavailable: {
    label: "解析不可（別オリジン・ブリッジ未接続）",
    short: "DOM 未接続",
    canInspect: false,
    tone: "warn",
    detail:
      "別オリジン画面のため直接 DOM を読めません。「静止画＋DOM 解析に切替」か scope-bridge.js の追加で利用できます。",
  },
};

export const MOCK_ELEMENTS: MockElementMeasure[] = [
  {
    id: "el-btn",
    tag: "button",
    label: "注文を確定する",
    selector: "button.checkout-submit",
    source: "src/CheckoutPanel.tsx:84",
    rect: { x: 444, y: 278, width: 252, height: 44 },
    display: "grid",
    layout: "center / center",
    gap: "0px",
    padding: "10px 16px",
    margin: "24px 0 0",
    font: "12.5px / 18px",
    color: "#9ca3af",
    background: "#f3f4f6",
    borderRadius: "8px",
    linkedNoteId: "note-1",
    linkedDiagId: "diag-1",
  },
  {
    id: "el-price",
    tag: "div",
    label: "お支払い明細",
    selector: "div.price-summary",
    source: "src/OrderSummary.tsx:42",
    rect: { x: 442, y: 192, width: 256, height: 64 },
    display: "flex",
    layout: "column / stretch",
    gap: "5px",
    padding: "8px 10px",
    margin: "14px 0 0",
    font: "11px / 16px",
    color: "#1f1d2b",
    background: "#f8f7fc",
    borderRadius: "7px",
    linkedNoteId: "note-2",
    linkedDiagId: "diag-2",
  },
  {
    id: "el-thumb",
    tag: "img",
    label: "商品サムネイル",
    selector: "img.cart-item-thumb",
    source: "src/CartItem.tsx:21",
    rect: { x: 38, y: 162, width: 88, height: 88 },
    display: "block",
    layout: "—",
    gap: "0px",
    padding: "0px",
    margin: "0px",
    font: "10px / 14px",
    color: "#524c6b",
    background: "linear-gradient(135deg, #e7e3f5, #d4e8ec)",
    borderRadius: "8px",
    linkedDiagId: "diag-3",
  },
  {
    id: "el-qty",
    tag: "div",
    label: "数量ステッパー",
    selector: "div.qty-stepper",
    source: "src/CartItem.tsx:58",
    rect: { x: 274, y: 210, width: 78, height: 30 },
    display: "inline-flex",
    layout: "row / center",
    gap: "2px",
    padding: "0px",
    margin: "0px",
    font: "11px / 15px",
    color: "#5f5a70",
    background: "#ffffff",
    borderRadius: "6px",
    linkedDiagId: "diag-5",
  },
];

export const MOCK_LAYOUT_NOTES: MockLayoutNote[] = [
  {
    id: "note-1",
    num: 1,
    color: "#7652df",
    body: "購入ボタンの padding を広げて視認性を上げたい",
    rect: { x: 432, y: 268, width: 276, height: 64 },
    elementId: "el-btn",
  },
  {
    id: "note-2",
    num: 2,
    color: "#0f766e",
    body: "合計行の文字サイズを 14px、gap を 8px にしたい",
    rect: { x: 432, y: 184, width: 276, height: 78 },
    elementId: "el-price",
  },
];

export const MOCK_LAYOUT_DIAGS: MockLayoutDiag[] = [
  {
    id: "diag-1",
    severity: "error",
    kind: "a11y",
    title: "コントラスト比不足 (2.8:1)",
    message: "文字色 #9ca3af / 背景 #f3f4f6 が 4.5:1 未満です",
    selector: "button.checkout-submit",
    elementId: "el-btn",
    rect: { x: 444, y: 278, width: 252, height: 44 },
  },
  {
    id: "diag-2",
    severity: "error",
    kind: "console",
    title: "TypeError: discountRate が undefined",
    message: "calcSubtotal で未定義プロパティを参照しています",
    selector: "div.price-summary",
    elementId: "el-price",
    rect: { x: 442, y: 192, width: 256, height: 64 },
  },
  {
    id: "diag-3",
    severity: "warning",
    kind: "a11y",
    title: "画像に alt 属性がありません",
    message: "商品サムネイルに代替テキストを設定してください",
    selector: "img.cart-item-thumb",
    elementId: "el-thumb",
    rect: { x: 38, y: 162, width: 88, height: 88 },
  },
  {
    id: "diag-4",
    severity: "error",
    kind: "network",
    title: "POST /api/coupons/validate → 500",
    message: "クーポン検証 API が 500 Internal Server Error を返しました",
    selector: null,
  },
  {
    id: "diag-5",
    severity: "warning",
    kind: "a11y",
    title: "数量ボタンに aria-label なし",
    message: "スクリーンリーダー用の操作名が設定されていません",
    selector: "div.qty-stepper",
    elementId: "el-qty",
    rect: { x: 274, y: 210, width: 78, height: 30 },
  },
];

export function elementById(id: string | null | undefined): MockElementMeasure | null {
  if (!id) return null;
  return MOCK_ELEMENTS.find((el) => el.id === id) ?? null;
}

export function buildCoexistPrompt(
  selectedDiags: MockLayoutDiag[],
  inspected: MockElementMeasure | null,
  includeLayoutContext: boolean,
): string {
  const lines = ["# チェックアウト画面 — フィードバック"];
  if (selectedDiags.length) {
    lines.push("", `## 自動診断 (${selectedDiags.length} 件)`);
    for (const d of selectedDiags) {
      lines.push(
        `- [${d.severity.toUpperCase()}/${d.kind}] ${d.title}: ${d.message}${d.selector ? ` (${d.selector})` : ""}`,
      );
    }
  }
  if (includeLayoutContext && inspected) {
    lines.push(
      "",
      "## 参照レイアウト情報",
      `- 要素: <${inspected.tag}> ${inspected.selector} (${inspected.source})`,
      `- サイズ: ${inspected.rect.width} × ${inspected.rect.height} px · display: ${inspected.display} (${inspected.layout})`,
      `- padding: ${inspected.padding} · margin: ${inspected.margin} · gap: ${inspected.gap}`,
      `- font: ${inspected.font} · color: ${inspected.color} · bg: ${inspected.background}`,
    );
  }
  return lines.join("\n");
}
