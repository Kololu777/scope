--------------------------- MODULE KanbanDrag ---------------------------
EXTENDS TLC

\* One card in four lanes. With no siblings a same-lane drop is a no-op.
\* Retain the top undo/redo entries: each trace undoes at most one drop.
Lanes == {"todo", "sent", "doing", "done"}
VARIABLES phase, lane, atGrab, undoLane, redoLane, beforeDrop, redoBefore, signal
vars == <<phase, lane, atGrab, undoLane, redoLane, beforeDrop, redoBefore, signal>>

Init ==
  /\ phase = "ready" /\ lane = "todo"
  /\ atGrab = "none" /\ undoLane = "none" /\ redoLane = "none"
  /\ beforeDrop = "none" /\ redoBefore = "none" /\ signal = "none"

Select(s) ==
  /\ phase = "ready" /\ s # lane
  /\ phase' = "selected" /\ lane' = s /\ undoLane' = lane
  /\ UNCHANGED <<redoLane, atGrab, beforeDrop, redoBefore, signal>>

UndoSelection ==
  /\ phase = "selected" /\ phase' = "readyAfterUndo"
  /\ lane' = undoLane /\ redoLane' = lane /\ undoLane' = "none"
  /\ UNCHANGED <<atGrab, beforeDrop, redoBefore, signal>>

Grab ==
  /\ phase \in {"ready", "readyAfterUndo", "selected"} /\ phase' = "held"
  /\ atGrab' = lane
  /\ UNCHANGED <<lane, undoLane, redoLane, beforeDrop, redoBefore, signal>>

RemoteMove(s) ==
  /\ phase = "held" /\ s # lane /\ lane' = s
  /\ UNCHANGED <<phase, atGrab, undoLane, redoLane, beforeDrop, redoBefore, signal>>

Cancel(p) ==
  /\ phase = "held" /\ signal' = p
  \* Kanban.tsx onPointerCancel calls end() for either pointer.
  /\ phase' = "cancelled"
  /\ UNCHANGED <<lane, atGrab, undoLane, redoLane, beforeDrop, redoBefore>>

Drop(s) ==
  /\ phase = "held" /\ phase' = "dropped"
  /\ beforeDrop' = lane /\ redoBefore' = redoLane
  \* App.moveFeedback receives the mark captured at pointerdown.
  \* useBoardHistory.dispatch pushes the inverse even when the reducer returns its input.
  /\ lane' = s /\ undoLane' = atGrab /\ redoLane' = "none"
  /\ UNCHANGED <<atGrab, signal>>

UndoDrop ==
  /\ phase = "dropped" /\ phase' = "undone"
  /\ lane' = undoLane /\ undoLane' = "none" /\ redoLane' = lane
  /\ UNCHANGED <<atGrab, beforeDrop, redoBefore, signal>>

Next ==
  \/ \E s \in Lanes : Select(s) \/ RemoteMove(s) \/ Drop(s)
  \/ UndoSelection \/ Grab \/ UndoDrop
  \/ \E p \in {"owner", "foreign"} : Cancel(p)
  \/ /\ phase \in {"cancelled", "undone"} /\ UNCHANGED vars

Spec == Init /\ [][Next]_vars
ValidLane == lane \in Lanes
OwnerCancelEndsDrag == signal = "owner" => phase = "cancelled"
ForeignCancelKeepsDrag == signal = "foreign" => phase = "held"
NoopPreservesRedo == phase = "dropped" /\ lane = beforeDrop => redoLane = redoBefore
UndoRestoresPreDropLane == phase = "undone" => lane = beforeDrop
=========================================================================
