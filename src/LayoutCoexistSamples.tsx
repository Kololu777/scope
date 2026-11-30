import { geminiLayoutOptions, GeminiLayoutView, type GeminiLayoutId } from "./LayoutCoexistGemini";
import CodexLayoutProposal1, {
  proposalMeta as codexMeta1,
} from "./layout-coexist/CodexLayoutProposal1";
import CodexLayoutProposal2, {
  proposalMeta as codexMeta2,
} from "./layout-coexist/CodexLayoutProposal2";
import CodexLayoutProposal3, {
  proposalMeta as codexMeta3,
} from "./layout-coexist/CodexLayoutProposal3";
import CodexLayoutProposal4, {
  proposalMeta as codexMeta4,
} from "./layout-coexist/CodexLayoutProposal4";

export const layoutCoexistOptions = [
  ...geminiLayoutOptions,
  codexMeta1,
  codexMeta2,
  codexMeta3,
  codexMeta4,
] as const;

export type LayoutCoexistOptionId = (typeof layoutCoexistOptions)[number]["id"];

export function isLayoutCoexistOptionId(value: string): value is LayoutCoexistOptionId {
  return layoutCoexistOptions.some((o) => o.id === value);
}

export function LayoutCoexistSample({ mode }: { mode: LayoutCoexistOptionId }) {
  if (mode === "codex-1") return <CodexLayoutProposal1 />;
  if (mode === "codex-2") return <CodexLayoutProposal2 />;
  if (mode === "codex-3") return <CodexLayoutProposal3 />;
  if (mode === "codex-4") return <CodexLayoutProposal4 />;
  return <GeminiLayoutView mode={mode as GeminiLayoutId} />;
}
