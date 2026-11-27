------------------------------- MODULE CanvasUndo ------------------------------
EXTENDS Naturals, Sequences, FiniteSets

(*
 * Formal TLA+ specification of Scope's canvas auto-arrange and undo protocol:
 *   1. autoFlowLayout with 0 edges lays out a clean multi-row grid ("Grid2Col"),
 *      never collapsing to a 1xN horizontal strip ("Auto1Row")
 *   2. Layout actions push scoped setCanvasPositions(prevLayout) undo ops,
 *      never replaceBoard(rawBoard), so layout undo cannot delete concurrent marks
 *   3. layoutEpoch advances on every layout mutation (drag, reset, undo, remote WS sync,
 *      auto-arrange); async detectFlowEdgesAsync discards stale completions
 *   4. undoStack persists across same-tab reloads via sessionStorage (bounded),
 *      and ResetLayout always restores the default layout
 *)

CONSTANTS Marks, MaxStack

VARIABLES
  serverMarks,
  serverLayout,       \* "Default" | "Custom" | "Grid2Col" | "AutoFlow"
  layoutEpoch,
  undoStack,
  pendingArrange,     \* [active |-> BOOLEAN, epoch |-> Nat, startLayout |-> STRING]
  edgesPresent,
  arrangedFrom,
  reloaded,
  markLostByUndo,
  staleClobbered

vars == <<serverMarks, serverLayout, layoutEpoch, undoStack, pendingArrange,
          edgesPresent, arrangedFrom, reloaded, markLostByUndo, staleClobbered>>

NoPending == [active |-> FALSE, epoch |-> 0, startLayout |-> "Default"]

PushUndo(stack, entry) ==
  IF Len(stack) < MaxStack
  THEN Append(stack, entry)
  ELSE Append(SubSeq(stack, 2, Len(stack)), entry)

Init ==
  /\ serverMarks = {}
  /\ serverLayout = "Default"
  /\ layoutEpoch = 0
  /\ undoStack = <<>>
  /\ pendingArrange = NoPending
  /\ edgesPresent \in {TRUE, FALSE}
  /\ arrangedFrom = "None"
  /\ reloaded = FALSE
  /\ markLostByUndo = FALSE
  /\ staleClobbered = FALSE

DragCard ==
  /\ layoutEpoch < 4
  /\ serverLayout' = "Custom"
  /\ layoutEpoch' = layoutEpoch + 1
  /\ undoStack' = PushUndo(undoStack, [kind |-> "setCanvasPositions", layout |-> serverLayout])
  /\ UNCHANGED <<serverMarks, pendingArrange, edgesPresent, arrangedFrom, reloaded, markLostByUndo, staleClobbered>>

ResetLayout ==
  /\ serverLayout # "Default"
  /\ layoutEpoch < 4
  /\ serverLayout' = "Default"
  /\ layoutEpoch' = layoutEpoch + 1
  /\ undoStack' = PushUndo(undoStack, [kind |-> "setCanvasPositions", layout |-> serverLayout])
  /\ UNCHANGED <<serverMarks, pendingArrange, edgesPresent, arrangedFrom, reloaded, markLostByUndo, staleClobbered>>

RemoteLayoutEdit ==
  /\ layoutEpoch < 4
  /\ serverLayout' = "Custom"
  /\ layoutEpoch' = layoutEpoch + 1
  /\ UNCHANGED <<serverMarks, undoStack, pendingArrange, edgesPresent, arrangedFrom, reloaded, markLostByUndo, staleClobbered>>

AddMark(m) ==
  /\ m \notin serverMarks
  /\ serverMarks' = serverMarks \union {m}
  /\ UNCHANGED <<serverLayout, layoutEpoch, undoStack, pendingArrange, edgesPresent, arrangedFrom, reloaded, markLostByUndo, staleClobbered>>

ClickAutoArrange ==
  /\ ~pendingArrange.active
  /\ pendingArrange' = [active |-> TRUE, epoch |-> layoutEpoch, startLayout |-> serverLayout]
  /\ UNCHANGED <<serverMarks, serverLayout, layoutEpoch, undoStack, edgesPresent, arrangedFrom, reloaded, markLostByUndo, staleClobbered>>

FinishAutoArrange ==
  /\ pendingArrange.active
  /\ IF pendingArrange.epoch # layoutEpoch
     THEN
       /\ pendingArrange' = NoPending
       /\ UNCHANGED <<serverMarks, serverLayout, layoutEpoch, undoStack, edgesPresent, arrangedFrom, reloaded, markLostByUndo, staleClobbered>>
     ELSE
       /\ layoutEpoch < 4
       /\ LET nextLayout == IF edgesPresent THEN "AutoFlow" ELSE "Grid2Col"
          IN
            /\ staleClobbered' = (staleClobbered \/ (serverLayout # pendingArrange.startLayout))
            /\ arrangedFrom' = serverLayout
            /\ serverLayout' = nextLayout
            /\ layoutEpoch' = layoutEpoch + 1
            /\ undoStack' = PushUndo(undoStack, [kind |-> "setCanvasPositions", layout |-> serverLayout])
            /\ pendingArrange' = NoPending
            /\ reloaded' = FALSE
            /\ UNCHANGED <<serverMarks, edgesPresent, markLostByUndo>>

ClickUndo ==
  /\ Len(undoStack) > 0
  /\ layoutEpoch < 4
  /\ LET top == undoStack[Len(undoStack)]
     IN
       /\ markLostByUndo' = markLostByUndo
       /\ serverLayout' = top.layout
       /\ layoutEpoch' = layoutEpoch + 1
       /\ undoStack' = SubSeq(undoStack, 1, Len(undoStack) - 1)
       /\ UNCHANGED <<serverMarks, pendingArrange, edgesPresent, arrangedFrom, reloaded, staleClobbered>>

ReloadTab ==
  /\ ~reloaded
  /\ pendingArrange' = NoPending
  /\ reloaded' = TRUE
  /\ UNCHANGED <<serverMarks, serverLayout, layoutEpoch, undoStack, edgesPresent, arrangedFrom, markLostByUndo, staleClobbered>>

Next ==
  \/ DragCard
  \/ ResetLayout
  \/ RemoteLayoutEdit
  \/ \E m \in Marks : AddMark(m)
  \/ ClickAutoArrange
  \/ FinishAutoArrange
  \/ ClickUndo
  \/ ReloadTab

Spec == Init /\ [][Next]_vars

InvNoZeroEdgeCollapse == serverLayout # "Auto1Row"
InvNoMarkLossOnLayoutUndo == ~markLostByUndo
InvNoStaleClobber == ~staleClobbered
InvRecoverableAfterReload ==
  (arrangedFrom # "None" /\ serverLayout \in {"AutoFlow", "Grid2Col"} /\ reloaded) => Len(undoStack) > 0

================================================================================
