/** Recorded checkpoints of the annotation-move audit. Positions are displacements
 * in px, except for the export case which uses the recorded viewport x. */
export type Scene = {
  x?: number;
  second?: number;
  pointer?: number;
  outside?: boolean;
  dragging?: boolean;
  location?: "ワークスペース" | "新着";
  selector?: "#workspace-heading" | "#workspace-feed-heading";
  exported?: boolean;
  pan?: boolean;
  outline?: boolean;
};

type Step = {
  label: string;
  action: string;
  observed: Scene;
  expected?: Scene;
};

export type MoveCase = {
  id: string;
  title: string;
  question: string;
  type: "issue" | "verified" | "decision";
  rule: string;
  steps: Step[];
};

export const moveCases: MoveCase[] = [
  {
    id: "concurrent",
    title: "2タブで同時に移動",
    question: "後から離したタブは、別の図形の位置まで書き戻す？",
    type: "issue",
    rule: "移動の確定で更新するのは、つかんだ図形の座標だけ。他の図形で確定した変更はそのまま保つ。",
    steps: [
      {
        label: "開始",
        action: "同じ注釈に付いた2つの四角形を、タブAとタブBで開く。",
        observed: {},
      },
      {
        label: "Aで移動",
        action: "タブAで図形1を右へ36 px動かし、押したままにする。",
        observed: { x: 36, dragging: true },
      },
      {
        label: "Bで確定",
        action:
          "録画をタブBに切り替え、図形1-2を右へ48 px動かして確定する。タブAで押している図形1はまだ同期されない。",
        observed: { second: 48 },
      },
      {
        label: "Aで確定",
        action:
          "タブBを見たままタブAで離すと、図形1が動くと同時に、確定済みの図形1-2が左へ戻ってしまう。",
        observed: { x: 36 },
        expected: { x: 36, second: 48 },
      },
    ],
  },
  {
    id: "escape",
    title: "ドラッグ中の Esc",
    question: "Esc を押してから離すと、移動は保存される？",
    type: "issue",
    rule: "Esc でドラッグを終了し、保存済みの位置に戻す。そのあとボタンを離しても新しい移動を確定しない。",
    steps: [
      {
        label: "開始",
        action: "保存済みの注釈をつかむ。コメントの場合は編集画面を開いてピンをつかむ。",
        observed: {},
      },
      {
        label: "移動",
        action: "右へ36 pxドラッグして、ボタンを押したままにする。",
        observed: { x: 36, dragging: true },
      },
      {
        label: "Esc",
        action: "ボタンを押したまま Esc。コメントの編集画面はここで閉じる。",
        observed: { x: 36, dragging: true },
        expected: { pointer: 36 },
      },
      {
        label: "離して再読込",
        action: "ボタンを離して再読み込みすると、取り消したつもりの36 pxが残っている。",
        observed: { x: 36 },
        expected: {},
      },
    ],
  },
  {
    id: "export",
    title: "移動後のコメント出力",
    question: "コメントが指す場所と、出力された対象要素は一致する？",
    type: "issue",
    rule: "保存したピンの位置に合わせて「新着」の見出しを出力する。移動先を特定できない場合は古い対象を外す。",
    steps: [
      {
        label: "開始",
        action: "Scope の一覧で「ワークスペース」の見出しにコメントを置く。",
        observed: { location: "ワークスペース", selector: "#workspace-heading" },
      },
      {
        label: "新着へ移動",
        action: "コメント編集画面でピンを「新着」の見出しまでドラッグする。",
        observed: { location: "新着", dragging: true },
      },
      {
        label: "保存・出力",
        action: "出力の座標は「新着」を指すのに、対象には元の「ワークスペース」の見出しが残る。",
        observed: { location: "新着", selector: "#workspace-heading", exported: true },
        expected: { location: "新着", selector: "#workspace-feed-heading", exported: true },
      },
    ],
  },
  {
    id: "capture",
    title: "領域外でボタンを離す",
    question: "入力の送り先が切れたあと、押していないマウスに図形が付いてくる？",
    type: "issue",
    rule: "ポインターキャプチャを失ったらプレビューを破棄する。ボタンを離したあとのマウス移動では図形は動かない。",
    steps: [
      { label: "開始", action: "保存済みの四角形をつかむ。", observed: {} },
      {
        label: "移動",
        action: "四角形を右へ36 pxドラッグする。",
        observed: { x: 36, dragging: true },
      },
      {
        label: "入力を中断",
        action: "検証ではキャプチャを明示的に解除し、注釈レイヤーの外でボタンを離す。",
        observed: { outside: true, dragging: true },
        expected: {},
      },
      {
        label: "マウスを戻す",
        action: "ボタンを押さずにマウスを戻すと、プレビューが72 px先まで付いてくる。",
        observed: { x: 72, pointer: 72, dragging: true },
        expected: { pointer: 72 },
      },
    ],
  },
  {
    id: "foreign",
    title: "別ポインターの中断",
    question: "別の入力のキャンセルが、操作中のコメントに影響する？",
    type: "issue",
    rule: "ドラッグを中断できるのは、開始したポインターと同じ ID のキャンセルだけ。別の ID の通知は無視する。",
    steps: [
      { label: "開始", action: "ポインター1でコメントのピンをつかむ。", observed: {} },
      {
        label: "移動",
        action: "ポインター1で右へ36 pxドラッグする。",
        observed: { x: 36, dragging: true },
      },
      {
        label: "別の入力を中断",
        action: "検証ではポインター2の pointercancel を送る。ポインター1は押したまま。",
        observed: { pointer: 36 },
        expected: { x: 36, dragging: true },
      },
      {
        label: "確定",
        action: "ポインター1を離すと、そのポインターの移動まで取り消されている。",
        observed: {},
        expected: { x: 36 },
      },
    ],
  },
  {
    id: "undo",
    title: "移動を Undo",
    question: "移動をひとつ戻したとき、以前からある図形も残る？",
    type: "verified",
    rule: "直前の移動だけを取り消す。更新後の実装では、保存・再読み込み後も3図形と元の位置が保たれた。",
    steps: [
      { label: "開始", action: "3つの四角形を持つ保存済みの注釈を編集する。", observed: {} },
      { label: "移動を確定", action: "図形1だけを右に36 px動かす。", observed: { x: 36 } },
      {
        label: "Undo・保存",
        action: "入力欄の外で Ctrl+Z を押し、保存して再読み込み。図形1は元に戻り、3図形とも残る。",
        observed: {},
      },
    ],
  },
  {
    id: "margin",
    title: "カード外の余白",
    question: "四角形ツールで余白をドラッグしたとき、何が動く？",
    type: "decision",
    rule: "既存テストはパンを期待し、README は余白への描画を説明している。どちらを正式な操作とするかは仕様確認が必要。",
    steps: [
      {
        label: "開始",
        action: "キャンバスで四角形ツールを選び、候補カードの外側の余白を押す。",
        observed: {},
      },
      {
        label: "ドラッグ",
        action: "右下へドラッグする。実測ではキャンバスが移動し、README の説明では枠を描く。",
        observed: { pan: true },
        expected: { outline: true, dragging: true },
      },
      {
        label: "離す",
        action:
          "実測では注釈も編集画面も増えない。右側は README が説明する、新規の枠を置く場合の例。",
        observed: { pan: true },
        expected: { outline: true },
      },
    ],
  },
];
