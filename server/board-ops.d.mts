import type { Board, Mark, Point, Shape, Size, Variant, WorkStatus } from "../src/lib/model";
import type { FeedbackResolution } from "../src/lib/releasedFeedback";
import type { AgentStatusUpdate } from "../src/lib/agentBridge";
import type { BoardOp, ExtraShapesDiff } from "../src/lib/boardOps";

export function reconcileGraphVariants(board: Board, specVariants: Variant[]): Board;

export type OtherWorkspaceChecker = (
  currentKey: string,
  receipt: FeedbackResolution,
  viewport: Size,
) => boolean;

export function statusOf(mark: Mark): WorkStatus;
export function markContentFingerprint(mark: Mark): string;
export function nextMarkNumber(marks: readonly Pick<Mark, "num">[]): number;
export function renumberBodyMarkRefs(body: string, oldNum: number, newNum: number): string;
export function isConnectorShape(shape: Shape): boolean;
export function rayBoxEdge(box: { start: Point; end: Point; kind?: string }, target: Point): Point;
export function connectorEndpoints(
  a: { start: Point; end: Point; kind?: string },
  b: { start: Point; end: Point; kind?: string },
): { start: Point; end: Point };
export function syncMarkConnectors<
  T extends { start: Point; end: Point; kind?: string; extra?: Shape[] },
>(mark: T): T;
export function removeMarkShape(mark: Mark, extraIndex: number): Shape[] | undefined;
export function applyExtraDiff(mark: Mark, diff: ExtraShapesDiff): Shape[] | undefined;
export function matchesFeedbackReceipt(
  mark: Mark,
  receipt: FeedbackResolution,
  viewport: Size,
): boolean;
export function reconcileFeedbackCore(
  board: Board,
  key: string,
  viewport: Size,
  receipts?: FeedbackResolution[],
  project?: string,
  hasOtherMatchingWorkspace?: OtherWorkspaceChecker,
): Board;
export function orderedFeedback(board: Board): Mark[];
export function moveKanbanCard(
  board: Board,
  id: string,
  status: WorkStatus,
  beforeId?: string | null,
): Board;
export function applyAgentUpdatesCore(
  board: Board,
  updates: AgentStatusUpdate[],
  stamp?: () => string,
): Board;
export function applyBoardOperation(
  board: Board,
  op: BoardOp,
  options?: { hasOtherMatchingWorkspace?: OtherWorkspaceChecker },
): Board;
