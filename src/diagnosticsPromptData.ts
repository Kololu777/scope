export type MockDiagKind = "console" | "network" | "a11y";
export type MockDiagSeverity = "error" | "warning";

export type MockRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type MockDiagnostic = {
  id: string;
  kind: MockDiagKind;
  severity: MockDiagSeverity;
  title: string;
  message: string;
  selector?: string;
  source?: string;
  statusCode?: number;
  rect?: MockRect;
  overlapsRectId?: string;
};

export type MockRectAnnotation = {
  id: string;
  num: number;
  color: string;
  body: string;
  status: "unexported" | "exported";
  rect: MockRect;
};

/** Logical preview viewport used by all 8 prototypes. */
export const MOCK_VIEWPORT = { width: 760, height: 520 };

/**
 * Hand-drawn rectangle annotations already on the preview so every proposal
 * can demonstrate how diagnostics + prompt output coexist without clashing
 * with existing rectangle boxes, handles, and pins.
 */
export const MOCK_RECT_ANNOTATIONS: MockRectAnnotation[] = [
  {
    id: "mark-1",
    num: 1,
    color: "#7652df",
    body: "購入ボタンの横幅をもう少し広げて余白を揃えたい",
    status: "unexported",
    rect: { x: 428, y: 266, width: 284, height: 68 },
  },
  {
    id: "mark-2",
    num: 2,
    color: "#0f766e",
    body: "合計金額のラベルが小さいので 14px に上げたい",
    status: "unexported",
    rect: { x: 428, y: 178, width: 284, height: 74 },
  },
];

/**
 * Realistic diagnostics mix:
 * - d1 overlaps directly with hand-drawn rectangle #1 (critical collision case)
 * - d2 is right near rectangle #2
 * - d3 / d5 have DOM rects elsewhere on the page
 * - d4 / d6 have NO DOM rect (network 500 & console runtime error)
 */
export const MOCK_DIAGNOSTICS: MockDiagnostic[] = [
  {
    id: "d1",
    kind: "a11y",
    severity: "error",
    title: "コントラスト比不足 (2.8:1)",
    message: "購入確定ボタンの文字色 #9ca3af / 背景 #f3f4f6 のコントラスト比が 4.5:1 未満です",
    selector: "button.checkout-submit",
    source: "src/CheckoutPanel.tsx:84",
    rect: { x: 444, y: 278, width: 252, height: 44 },
    overlapsRectId: "mark-1",
  },
  {
    id: "d2",
    kind: "console",
    severity: "error",
    title: "TypeError: Cannot read properties of undefined",
    message:
      "TypeError: Cannot read properties of undefined (reading 'discountRate') at calcSubtotal",
    selector: ".price-summary",
    source: "src/pricing.ts:42",
    rect: { x: 442, y: 192, width: 256, height: 48 },
    overlapsRectId: "mark-2",
  },
  {
    id: "d3",
    kind: "a11y",
    severity: "warning",
    title: "画像に alt 属性がありません",
    message: "商品サムネイル <img> に代替テキスト (alt) が設定されていません",
    selector: "img.cart-item-thumb",
    source: "src/CartItem.tsx:21",
    rect: { x: 38, y: 162, width: 88, height: 88 },
  },
  {
    id: "d4",
    kind: "network",
    severity: "error",
    title: "POST /api/coupons/validate → 500",
    message: "POST /api/coupons/validate failed with HTTP 500 Internal Server Error (312ms)",
    source: "src/couponApi.ts:19",
    statusCode: 500,
  },
  {
    id: "d5",
    kind: "a11y",
    severity: "warning",
    title: "名前なしのアイコンボタン",
    message: "数量変更ボタンに aria-label または可視ラベルがありません",
    selector: "button.qty-step-btn",
    source: "src/CartItem.tsx:58",
    rect: { x: 282, y: 214, width: 66, height: 30 },
  },
  {
    id: "d6",
    kind: "console",
    severity: "warning",
    title: "React key 警告",
    message: 'Warning: Each child in a list should have a unique "key" prop in OrderSummary',
    source: "src/OrderSummary.tsx:31",
  },
];

export function buildDiagnosticsPrompt(
  selected: MockDiagnostic[],
  options?: {
    includeAnnotations?: boolean;
    annotations?: MockRectAnnotation[];
    includeScreenshotNote?: boolean;
    extraInstruction?: string;
  },
): string {
  const lines: string[] = [];
  lines.push("# Scope フィードバック — チェックアウト画面");
  lines.push("URL: http://127.0.0.1:5174/checkout");
  if (options?.includeScreenshotNote) {
    lines.push("添付画像: checkout-preview.png（比較スクショ付き）");
  }
  lines.push("");

  if (options?.includeAnnotations && options.annotations?.length) {
    lines.push("## 注釈フィードバック");
    for (const m of options.annotations) {
      lines.push(
        `${m.num}. [四角形 (${m.rect.x}, ${m.rect.y}, ${m.rect.width}×${m.rect.height})] ${m.body}`,
      );
    }
    lines.push("");
  }

  lines.push(`## 自動診断（選択 ${selected.length} 件）`);
  if (selected.length === 0) {
    lines.push("（診断項目が選択されていません）");
  } else {
    selected.forEach((d, idx) => {
      const loc = [d.selector, d.source].filter(Boolean).join(" · ");
      lines.push(
        `${idx + 1}. [${d.severity.toUpperCase()}/${d.kind}] ${d.message}${loc ? ` (${loc})` : ""}`,
      );
    });
  }

  if (options?.extraInstruction?.trim()) {
    lines.push("");
    lines.push("## 追加指示");
    lines.push(options.extraInstruction.trim());
  }

  return lines.join("\n");
}
