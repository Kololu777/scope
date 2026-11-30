import {
  geminiProposalOptions,
  GeminiProposalView,
  type GeminiProposalId,
} from "./DiagnosticsPromptGemini";
import CodexProposal1, { proposalMeta as codexMeta1 } from "./diagnostics-prompt/CodexProposal1";
import CodexProposal2, { proposalMeta as codexMeta2 } from "./diagnostics-prompt/CodexProposal2";
import CodexProposal3, { proposalMeta as codexMeta3 } from "./diagnostics-prompt/CodexProposal3";
import CodexProposal4, { proposalMeta as codexMeta4 } from "./diagnostics-prompt/CodexProposal4";

export const diagnosticsPromptOptions = [
  ...geminiProposalOptions,
  codexMeta1,
  codexMeta2,
  codexMeta3,
  codexMeta4,
] as const;

export type DiagnosticsPromptOptionId = (typeof diagnosticsPromptOptions)[number]["id"];

export function isDiagnosticsPromptOptionId(value: string): value is DiagnosticsPromptOptionId {
  return diagnosticsPromptOptions.some((o) => o.id === value);
}

export function DiagnosticsPromptSample({ mode }: { mode: DiagnosticsPromptOptionId }) {
  if (mode === "codex-1") return <CodexProposal1 />;
  if (mode === "codex-2") return <CodexProposal2 />;
  if (mode === "codex-3") return <CodexProposal3 />;
  if (mode === "codex-4") return <CodexProposal4 />;
  return <GeminiProposalView mode={mode as GeminiProposalId} />;
}
