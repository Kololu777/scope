import { moveCases } from "./annotationMoveCases";
import type { Config, Mark, Shape } from "../../src/lib/model";

export const liveMoveUrl = "/?review=scope&demo=annotation-move";

const cardLabels: Record<string, string> = {
  concurrent: "BUG #1 · 2タブ同時移動",
  escape: "BUG #2 · ドラッグ中の Esc",
  export: "BUG #3 · 移動後のコメント出力",
  capture: "BUG #4 · 領域外で離した後の追従",
  foreign: "BUG #5 · 別ポインターの中断",
  undo: "正常 · 編集中 Undo",
  margin: "仕様確認 · カード外の余白",
};

export function annotationMoveComparisonBoard(config: Config): Config {
  return {
    ...config,
    project: "注釈の移動デモ",
    viewport: { width: 1080, height: 680 },
    variants: moveCases.map((c) => ({
      id: c.id,
      name: cardLabels[c.id] ?? c.title,
      url: "/?annotation-move-card=" + encodeURIComponent(c.id),
    })),
  };
}
export const liveInstructions: Record<string, string> = {
  concurrent:
    "このタブで枠1の内側をドラッグしたまま、もう一方のタブで枠1-2を移動します。2タブの結果は下の実演でも確認できます。",
  escape:
    "枠の内側を右へドラッグし、押したまま Esc、そのあとにマウスを離してください。コメントピンでも同じ順序で試せます。",
  export:
    "コメントツールで「ワークスペース」の見出しにピンを置いて保存します。注釈を開き直し、「新着」にピンを移して保存し、プロンプト出力の対象を確認してください。",
  capture:
    "下の実演で、枠をドラッグ中にポインターキャプチャを解除し、領域外でボタンを離した後の動きを確認できます。",
  foreign:
    "下の実演で、ピンをつかんだ入力とは別のポインター ID から中断通知を送ったときの動きを確認できます。",
  undo: "注釈を開き、最初の枠だけをドラッグします。入力欄の外で Ctrl+Z を押して保存し、元の位置と3つの枠を確認してください。",
  margin:
    "「キャンバス」に切り替え、四角形ツールを選びます。候補カードの外の余白からドラッグしてください。",
};

export function annotationMoveBoard(config: Config): Config {
  const variants = moveCases.map((c) => ({ id: c.id, name: c.title, url: "/?workspaces" }));
  const initialMarks: Mark[] = [];
  for (const variant of variants) {
    // These cases begin by placing a new pin or drawing in the empty margin.
    if (variant.id === "export" || variant.id === "margin") continue;
    const pin = variant.id === "foreign";
    const start = pin ? { x: 0.24, y: 0.28 } : { x: 0.16, y: 0.2 };
    const extra: Shape[] = [];
    if (variant.id === "concurrent" || variant.id === "undo") {
      extra.push({ kind: "rectangle", start: { x: 0.16, y: 0.68 }, end: { x: 0.34, y: 0.86 } });
    }
    if (variant.id === "undo")
      extra.push({ kind: "rectangle", start: { x: 0.7, y: 0.3 }, end: { x: 0.88, y: 0.48 } });
    initialMarks.push({
      id: "move-sample-" + variant.id,
      num: initialMarks.length + 1,
      variant: variant.id,
      kind: pin ? "comment" : "rectangle",
      color: "#7652df",
      start,
      end: pin ? start : { x: 0.34, y: 0.38 },
      extra,
      body: variant.name,
    });
  }
  return {
    ...config,
    project: "注釈の移動デモ",
    viewport: { width: 1000, height: 600 },
    variants,
    initialMarks,
  };
}
