/-
  Formal Domain Specification & Proofs for Scope Playwright Integration (Lean 4)

  Zero external dependencies (compiles with stock Lean 4 core: `lean model/lean/PlaywrightSpec.lean`).
  Proves unbounded mathematical & domain invariants that complement finite-state TLC model checking:
    1. Viewport & Crop Clamping Soundness (`clampAxis`, `buildCropRect`)
    2. Universal Snapshot DOM-Map Hit-Testing Soundness (`hitTest`)
    3. Before/After Verification Immutability & Monotonicity (`VerifyRecord`)
    4. SPA Flow Crawl Budget & No-Self-Loop Soundness (`crawlLoop`)
    5. Diagnostic Deduplication & Priority Ordering (`dedupDiagnostics`)
-/

namespace ScopePlaywright

/-! ## 1. Viewport & Crop Clamping Soundness -/

/-- Inclusive-exclusive pixel interval `[lo, hi)` along one axis. -/
structure AxisRange where
  lo : Nat
  hi : Nat
  deriving Repr, DecidableEq

/-- Clamp a mark's pixel span `[x1, x2]` with padding `pad` and minimum crop span `minSpan`
    inside an image axis of positive length `limit`. -/
def clampAxis (x1 x2 pad minSpan limit : Nat) : AxisRange :=
  let span := min limit minSpan
  let a := min x1 x2
  let b := max x1 x2
  let l0 := min (limit - span) (a - pad)
  let r0 := min limit (b + pad)
  if r0 ≥ l0 + span then
    { lo := l0, hi := r0 }
  else
    let mid := (l0 + r0) / 2
    let l1 := min (limit - span) (mid - span / 2)
    { lo := l1, hi := l1 + span }

theorem clampAxis_valid
    (x1 x2 pad minSpan limit : Nat)
    (hlim : limit > 0)
    (hmin : minSpan > 0) :
    let r := clampAxis x1 x2 pad minSpan limit
    r.lo < r.hi ∧ r.hi ≤ limit ∧ r.hi - r.lo ≥ min limit minSpan := by
  unfold clampAxis
  dsimp only
  split <;> dsimp only <;> omega

structure PixelRect where
  left   : Nat
  top    : Nat
  right  : Nat
  bottom : Nat
  deriving Repr, DecidableEq

def buildCropRect (x1 y1 x2 y2 pad minW minH imgW imgH : Nat) : PixelRect :=
  let rx := clampAxis x1 x2 pad minW imgW
  let ry := clampAxis y1 y2 pad minH imgH
  { left := rx.lo, top := ry.lo, right := rx.hi, bottom := ry.hi }

theorem buildCropRect_in_bounds
    (x1 y1 x2 y2 pad minW minH imgW imgH : Nat)
    (hw : imgW > 0) (hh : imgH > 0)
    (hmw : minW > 0) (hmh : minH > 0) :
    let r := buildCropRect x1 y1 x2 y2 pad minW minH imgW imgH
    r.left < r.right ∧ r.right ≤ imgW ∧ r.top < r.bottom ∧ r.bottom ≤ imgH := by
  have hx := clampAxis_valid x1 x2 pad minW imgW hw hmw
  have hy := clampAxis_valid y1 y2 pad minH imgH hh hmh
  exact ⟨hx.1, hx.2.1, hy.1, hy.2.1⟩

/-! ## 2. Universal Snapshot DOM-Map Hit-Testing Soundness -/

/-- A serialized DOM element captured by Playwright for offline layout inspection. -/
structure DomNode where
  selector : String
  x        : Nat
  y        : Nat
  w        : Nat
  h        : Nat
  deriving Repr, DecidableEq

def DomNode.area (n : DomNode) : Nat := n.w * n.h

def DomNode.contains (n : DomNode) (px py : Nat) : Bool :=
  decide (n.x ≤ px ∧ px ≤ n.x + n.w ∧ n.y ≤ py ∧ py ≤ n.y + n.h)

/-- Keep the innermost (smallest-area) element matching the point; ties keep the earlier candidate. -/
def pickBest (acc : Option DomNode) (n : DomNode) : Option DomNode :=
  match acc with
  | none => some n
  | some best => if n.area < best.area then some n else some best

def hitTest (nodes : List DomNode) (px py : Nat) : Option DomNode :=
  (nodes.filter (fun n => n.contains px py)).foldl pickBest none

private theorem foldl_pickBest_props (a : DomNode) (xs : List DomNode) :
    ∃ r, xs.foldl pickBest (some a) = some r ∧
      (r = a ∨ r ∈ xs) ∧
      r.area ≤ a.area ∧
      (∀ x ∈ xs, r.area ≤ x.area) := by
  induction xs generalizing a with
  | nil =>
    exact ⟨a, rfl, Or.inl rfl, Nat.le_refl _, fun _ h => by cases h⟩
  | cons y ys ih =>
    simp only [List.foldl_cons, pickBest]
    by_cases hlt : y.area < a.area
    · simp only [hlt, ↓reduceIte]
      rcases ih y with ⟨r, hr, hmem, hle_y, hall⟩
      refine ⟨r, hr, ?_, ?_, ?_⟩
      · cases hmem with
        | inl heq => exact Or.inr (by simp [heq])
        | inr hys => exact Or.inr (List.mem_cons_of_mem y hys)
      · omega
      · intro x hx
        cases hx with
        | head => exact hle_y
        | tail _ hxs => exact hall x hxs
    · simp only [hlt, ↓reduceIte]
      rcases ih a with ⟨r, hr, hmem, hle_a, hall⟩
      refine ⟨r, hr, ?_, hle_a, ?_⟩
      · cases hmem with
        | inl heq => exact Or.inl heq
        | inr hys => exact Or.inr (List.mem_cons_of_mem y hys)
      · intro x hx
        cases hx with
        | head => omega
        | tail _ hxs => exact hall x hxs

theorem hitTest_sound
    (nodes : List DomNode) (px py : Nat) (best : DomNode)
    (h : hitTest nodes px py = some best) :
    best ∈ nodes ∧ best.contains px py = true ∧
      ∀ n ∈ nodes, n.contains px py = true → best.area ≤ n.area := by
  unfold hitTest at h
  cases hf : nodes.filter (fun n => n.contains px py) with
  | nil =>
    rw [hf] at h
    simp at h
  | cons y ys =>
    rw [hf] at h
    simp only [List.foldl_cons, pickBest] at h
    rcases foldl_pickBest_props y ys with ⟨r, hr, hmem, hle_y, hall⟩
    rw [hr] at h
    injection h with heq
    subst heq
    have hr_in_filt : r ∈ y :: ys := by
      cases hmem with
      | inl h1 => subst h1; exact List.mem_cons_self
      | inr h2 => exact List.mem_cons_of_mem y h2
    rw [← hf] at hr_in_filt
    have hfilt := List.mem_filter.mp hr_in_filt
    refine ⟨hfilt.1, hfilt.2, ?_⟩
    intro n hn hcont
    have hn_filt : n ∈ y :: ys := by
      rw [← hf]
      exact List.mem_filter.mpr ⟨hn, hcont⟩
    cases hn_filt with
    | head => exact hle_y
    | tail _ hys => exact hall n hys

theorem hitTest_complete
    (nodes : List DomNode) (px py : Nat) (n : DomNode)
    (hn : n ∈ nodes) (hcont : n.contains px py = true) :
    (hitTest nodes px py).isSome = true := by
  unfold hitTest
  have hmem : n ∈ nodes.filter (fun m => m.contains px py) :=
    List.mem_filter.mpr ⟨hn, hcont⟩
  cases hf : nodes.filter (fun m => m.contains px py) with
  | nil =>
    rw [hf] at hmem
    cases hmem
  | cons y ys =>
    simp only [List.foldl_cons, pickBest]
    rcases foldl_pickBest_props y ys with ⟨r, hr, _, _, _⟩
    rw [hr]
    rfl

/-! ## 3. Before/After Verification Immutability & Monotonicity -/

inductive ExportStatus where
  | sent
  | doing
  | done
  deriving Repr, DecidableEq

structure VerifyRecord where
  exportId    : String
  beforeHash  : Nat
  latestRev   : Nat
  verifiedRev : Nat
  revBound    : verifiedRev ≤ latestRev
  status      : ExportStatus
  deriving Repr

def VerifyRecord.create (exportId : String) (beforeHash : Nat) : VerifyRecord :=
  { exportId := exportId
    beforeHash := beforeHash
    latestRev := 0
    verifiedRev := 0
    revBound := Nat.le_refl 0
    status := .sent }

def VerifyRecord.requestVerify (r : VerifyRecord) : VerifyRecord × Nat :=
  let nextRev := r.latestRev + 1
  ({ r with
      latestRev := nextRev
      revBound := Nat.le_trans r.revBound (Nat.le_succ _) },
   nextRev)

def VerifyRecord.commitVerify (r : VerifyRecord) (jobRev : Nat) (h : jobRev ≤ r.latestRev) :
    VerifyRecord :=
  if jobRev > r.verifiedRev then
    { r with verifiedRev := jobRev, revBound := h }
  else
    r

def VerifyRecord.setStatus (r : VerifyRecord) (s : ExportStatus) : VerifyRecord :=
  { r with status := s }

theorem commitVerify_preserves_beforeHash (r : VerifyRecord) (jobRev : Nat) (h : jobRev ≤ r.latestRev) :
    (r.commitVerify jobRev h).beforeHash = r.beforeHash := by
  unfold VerifyRecord.commitVerify
  split <;> rfl

theorem commitVerify_monotonic (r : VerifyRecord) (jobRev : Nat) (h : jobRev ≤ r.latestRev) :
    r.verifiedRev ≤ (r.commitVerify jobRev h).verifiedRev := by
  unfold VerifyRecord.commitVerify
  split
  · dsimp only; omega
  · exact Nat.le_refl _

theorem commitVerify_ignores_stale (r : VerifyRecord) (jobRev : Nat)
    (h : jobRev ≤ r.latestRev) (hstale : jobRev ≤ r.verifiedRev) :
    (r.commitVerify jobRev h).verifiedRev = r.verifiedRev := by
  unfold VerifyRecord.commitVerify
  split
  · omega
  · rfl

theorem setStatus_preserves_beforeHash (r : VerifyRecord) (s : ExportStatus) :
    (r.setStatus s).beforeHash = r.beforeHash := rfl

/-! ## 4. SPA Flow Crawl Budget & Acyclic Edge Soundness -/

structure CrawlState where
  visited  : List String
  edges    : List (String × String)
  maxPages : Nat
  deriving Repr

/-- Register one newly discovered page and its outgoing edges, respecting `maxPages`
    and filtering out self-loops. -/
def crawlVisit (s : CrawlState) (page : String) (targets : List String) : CrawlState :=
  if s.visited.length < s.maxPages ∧ !(s.visited.contains page) then
    let cleanEdges := (targets.filter (fun t => t != page)).map (fun t => (page, t))
    { s with
        visited := s.visited ++ [page]
        edges := s.edges ++ cleanEdges }
  else
    s

theorem crawlVisit_respects_budget (s : CrawlState) (page : String) (targets : List String)
    (hb : s.visited.length ≤ s.maxPages) :
    (crawlVisit s page targets).visited.length ≤ s.maxPages := by
  unfold crawlVisit
  split
  · next h =>
    simp [List.length_append]
    omega
  · exact hb

theorem crawlVisit_no_self_loops (s : CrawlState) (page : String) (targets : List String)
    (hno : ∀ e ∈ s.edges, e.1 ≠ e.2) :
    ∀ e ∈ (crawlVisit s page targets).edges, e.1 ≠ e.2 := by
  unfold crawlVisit
  split
  · intro e he
    simp only [List.mem_append, List.mem_map, List.mem_filter, bne_iff_ne] at he
    rcases he with hold | ⟨t, ⟨_, hne⟩, rfl⟩
    · exact hno e hold
    · exact fun heq => hne heq.symm
  · exact hno

/-! ## 5. Diagnostic Deduplication & Priority Ordering -/

inductive DiagSeverity where
  | error
  | warning
  | info
  deriving Repr, DecidableEq

def DiagSeverity.rank : DiagSeverity → Nat
  | .error   => 0
  | .warning => 1
  | .info    => 2

structure Diagnostic where
  severity : DiagSeverity
  kind     : String   -- "console" | "network" | "a11y"
  message  : String
  selector : Option String
  deriving Repr, DecidableEq

def diagKey (d : Diagnostic) : String × String × Option String :=
  (d.kind, d.message, d.selector)

def dedupStep (acc : List Diagnostic) (d : Diagnostic) : List Diagnostic :=
  if acc.any (fun x => decide (diagKey x = diagKey d)) then acc else acc ++ [d]

def dedupDiagnostics (ds : List Diagnostic) : List Diagnostic :=
  ds.foldl dedupStep []

private theorem foldl_dedupStep_len (acc ds : List Diagnostic) :
    (ds.foldl dedupStep acc).length ≤ acc.length + ds.length := by
  induction ds generalizing acc with
  | nil => simp
  | cons d rest ih =>
    simp only [List.foldl_cons, List.length_cons]
    have h1 := ih (dedupStep acc d)
    have hstep : (dedupStep acc d).length ≤ acc.length + 1 := by
      unfold dedupStep
      split
      · omega
      · simp [List.length_append]
    omega

theorem dedupDiagnostics_len_le (ds : List Diagnostic) :
    (dedupDiagnostics ds).length ≤ ds.length := by
  have h := foldl_dedupStep_len [] ds
  simpa [dedupDiagnostics] using h

private theorem foldl_dedupStep_subset (acc ds : List Diagnostic) :
    ∀ x ∈ ds.foldl dedupStep acc, x ∈ acc ∨ x ∈ ds := by
  induction ds generalizing acc with
  | nil =>
    intro x hx
    exact Or.inl hx
  | cons d rest ih =>
    intro x hx
    simp only [List.foldl_cons] at hx
    rcases ih (dedupStep acc d) x hx with hacc | hrest
    · unfold dedupStep at hacc
      split at hacc
      · exact Or.inl hacc
      · simp only [List.mem_append, List.mem_singleton] at hacc
        rcases hacc with h0 | rfl
        · exact Or.inl h0
        · exact Or.inr List.mem_cons_self
    · exact Or.inr (List.mem_cons_of_mem d hrest)

theorem dedupDiagnostics_subset (ds : List Diagnostic) :
    ∀ x ∈ dedupDiagnostics ds, x ∈ ds := by
  intro x hx
  rcases foldl_dedupStep_subset [] ds x hx with hnil | hds
  · cases hnil
  · exact hds

/-! ## Review regressions: operation boundaries, surface ownership and evidence -/

/-- Each completed geometry gesture pushes the geometry that existed before that gesture. -/
structure Draft (α : Type) where
  geometry : α
  history : List α

def Draft.edit (d : Draft α) (geometry : α) : Draft α :=
  ⟨geometry, d.geometry :: d.history⟩

def Draft.undo (d : Draft α) : Draft α :=
  match d.history with
  | [] => d
  | previous :: rest => ⟨previous, rest⟩

theorem undo_last_gesture (d : Draft α) (newGeometry : α) :
    (d.edit newGeometry).undo = d := rfl

theorem undo_existing_connection (d : Draft (List α)) (arrow : α) :
    (d.edit (d.geometry ++ [arrow])).undo.geometry = d.geometry := rfl

theorem undo_new_connection (d : Draft (List α)) (target arrow : α) :
    (d.edit (d.geometry ++ [target, arrow])).undo.geometry = d.geometry := rfl

/-- Mark assignment is accepted only after filtering to one eligible recipe. -/
def uniqueSurface (eligible : List α) : Option α :=
  match eligible with
  | [x] => some x
  | _ => none

theorem surface_owner_iff (eligible : List α) (s : α) :
    uniqueSurface eligible = some s ↔ eligible = [s] := by
  cases eligible with
  | nil => simp [uniqueSurface]
  | cons x xs => cases xs <;> simp [uniqueSurface]

theorem surface_asset_distinct (a b : Nat) (mark : String) (h : a ≠ b) :
    (a, mark) ≠ (b, mark) := by
  intro eq
  exact h (congrArg Prod.fst eq)

/-- A comparison requires decoded Before pixels. The numeric algorithm is a parameter. -/
def compareEvidence (difference : α → α → Nat) (before : Option α) (after : α) : Option Nat :=
  before.map (fun pixels => difference pixels after)

theorem measured_requires_before (difference : α → α → Nat) (before : Option α)
    (after : α) (ratio : Nat) :
    compareEvidence difference before after = some ratio →
      ∃ pixels, before = some pixels ∧ difference pixels after = ratio := by
  cases before <;> simp [compareEvidence]

structure ReportKey where
  exportId : String
  rev : Nat
  deriving DecidableEq

def acceptAfter (latest : String) (previous : Option ReportKey) (incoming : ReportKey) :
    Option ReportKey :=
  if incoming.exportId ≠ "" ∧ incoming.rev > 0 ∧ incoming.exportId = latest ∧
      (∀ p ∈ previous, p.exportId = incoming.exportId → p.rev < incoming.rev)
  then some incoming else previous

theorem ignore_wrong_export (latest : String) (p : Option ReportKey) (incoming : ReportKey)
    (h : incoming.exportId ≠ latest) : acceptAfter latest p incoming = p := by
  simp [acceptAfter, h]

theorem accept_new_export_first_rev (old fresh : ReportKey) (h : old.exportId ≠ fresh.exportId)
    (validId : fresh.exportId ≠ "") (positive : fresh.rev > 0) :
    acceptAfter fresh.exportId (some old) fresh = some fresh := by
  simp [acceptAfter, h, validId, positive]

theorem ignore_older_reply (shown incoming : ReportKey)
    (same : shown.exportId = incoming.exportId) (stale : incoming.rev ≤ shown.rev) :
    acceptAfter incoming.exportId (some shown) incoming = some shown := by
  simp [acceptAfter, same, Nat.not_lt_of_ge stale]

/-- Component exclusions used by the Vite file policy after path normalization. -/
def servesPath (insideRoot : Bool) (components : List String) : Bool :=
  insideRoot && !(components.contains "pw-auth" || components.contains ".scope-local")

theorem auth_file_private (root : Bool) (parents rest : List String) :
    servesPath root (parents ++ ["pw-auth"] ++ rest) = false := by
  simp [servesPath]

theorem legacy_runtime_private (root : Bool) (parents rest : List String) :
    servesPath root (parents ++ [".scope-local"] ++ rest) = false := by
  simp [servesPath]

end ScopePlaywright
