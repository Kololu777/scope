/- Status-level abstraction of the inspector drag and gallery HTTP moves.
   The history stores only the inverse for the card being moved. -/
namespace KanbanAudit

-- Destination lane of model.ts / board-store.mjs: remove the moving ID, then insert
-- before the anchor, or append if it is missing. Both reducers ignore a self-anchor.
def insertAtAnchor (id : Nat) (anchor : Option Nat) : List Nat → List Nat
  | [] => [id]
  | x :: xs => if some x = anchor then id :: x :: xs else x :: insertAtAnchor id anchor xs

def place (id : Nat) (anchor : Option Nat) (lane : List Nat) : List Nat :=
  if some id = anchor then lane else insertAtAnchor id anchor (lane.filter (· != id))

private theorem filter_insert (id : Nat) (anchor : Option Nat) (lane : List Nat) :
    (insertAtAnchor id anchor lane).filter (· != id) = lane.filter (· != id) := by
  induction lane with
  | nil => simp [insertAtAnchor]
  | cons x xs ih =>
    by_cases hit : some x = anchor <;> simp [insertAtAnchor, hit, List.filter_cons, ih]

-- Holds for lanes of any length, even when the anchor disappears during a drag.
theorem sibling_order_preserved (id : Nat) (anchor : Option Nat) (lane : List Nat) :
    (place id anchor lane).filter (· != id) = lane.filter (· != id) := by
  unfold place
  split
  · rfl
  · simp [filter_insert, List.filter_filter]

inductive Lane where
  | todo | sent | doing | done
  deriving DecidableEq

structure History where
  lane : Lane
  undo : List Lane
  redo : List Lane
  deriving DecidableEq

-- App.moveFeedback gets grabbed from the drag session. dispatch always records an inverse.
def drop (h : History) (grabbed target : Lane) : History :=
  ⟨target, grabbed :: h.undo, []⟩

def undoLast (h : History) : History :=
  match h.undo with
  | [] => h
  | prev :: rest => ⟨prev, rest, h.lane :: h.redo⟩

-- For any previous history, undo recovers exactly the value captured on pointerdown.
theorem undo_restores_pre_drop_iff (h : History) (grabbed target : Lane) :
    (undoLast (drop h grabbed target)).lane = h.lane ↔ grabbed = h.lane := by
  rfl

theorem concurrent_move_is_lost (h : History) (grabbed target : Lane)
    (changed : grabbed ≠ h.lane) :
    (undoLast (drop h grabbed target)).lane ≠ h.lane := changed

-- In the one-card model, a same-lane drop also leaves ordering untouched.
theorem noop_loses_redo (h : History) (available : h.redo ≠ []) :
    (drop h h.lane h.lane).redo ≠ h.redo := Ne.symm available

-- If commit records the current lane and excludes no-ops, these two invariants hold.
def commit (h : History) (target : Lane) : History :=
  if h.lane = target then h else drop h h.lane target

theorem noop_preserves_history (h : History) : commit h h.lane = h := by simp [commit]

theorem undo_changed_drop (h : History) (target : Lane) (changed : h.lane ≠ target) :
    (undoLast (commit h target)).lane = h.lane := by simp [commit, changed, drop, undoLast]

-- The DOM sends a pointer ID with pointercancel. The current handler ignores it.
def cancel (_owner _event : Nat) : Option Nat := none
def cancelOwned (owner event : Nat) : Option Nat := if owner = event then none else some owner

theorem foreign_cancel_loses_owner (owner event : Nat) (_foreign : owner ≠ event) :
    cancel owner event ≠ some owner := by simp [cancel]

theorem foreign_cancel_keeps_owner_if_checked (owner event : Nat) (foreign : owner ≠ event) :
    cancelOwned owner event = some owner := by simp [cancelOwned, foreign]

-- The server applies moveKanban in delivery order. The initial lane and the number
-- of earlier deliveries are unrestricted. Distinct operation IDs are assumed.
def deliver (initial : Lane) (arrivals : List Lane) : Lane :=
  arrivals.foldl (fun _ status => status) initial

theorem last_delivered_wins (initial last : Lane) (earlier : List Lane) :
    deliver initial (earlier ++ [last]) = last := by simp [deliver, List.foldl_append]

theorem reversed_arrivals_lose_last_choice (initial first last : Lane) (earlier : List Lane)
    (different : first ≠ last) :
    deliver initial (earlier ++ [last, first]) ≠ last := by
  simpa [deliver, List.foldl_append] using different

end KanbanAudit
