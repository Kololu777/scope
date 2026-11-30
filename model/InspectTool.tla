----------------------------- MODULE InspectTool -----------------------------
EXTENDS Naturals, FiniteSets

\* Models putting Layout Inspect ("inspect") into the bottom Drawing Tools dock
\* with Undo-style disabling (`disabled={!canInspect}`) across multiple candidates,
\* cross-origin bridge probing, iframe navigation, URL edits, snapshot/live toggle,
\* keyboard shortcuts, and mark editing.

CONSTANTS
  Variants,       \* e.g. {A, B}
  MaxEpoch        \* bound on reloads/navigations per variant, e.g. 2

Kinds == {"sameOrigin", "crossBridged", "crossNoBridge", "snapshot"}
ProbeStates == {"loading", "checking", "ready", "unavailable"}
Tools == {"select", "rectangle", "inspect"}

VARIABLES
  mode,           \* "Annotate" | "Interact"
  active,         \* active candidate in Variants
  tool,           \* currently armed tool in Tools
  editing,        \* TRUE when anchored mark editor is open
  kind,           \* [Variants -> Kinds] ground-truth page capability
  epoch,          \* [Variants -> 0..MaxEpoch] monotonic load/nav generation
  probe,          \* [Variants -> ProbeStates] UI-known DOM availability
  inFlight,       \* set of pending bridge probes: [v: Variants, ep: Nat, res: {"ready", "unavailable"}]
  lastInspectOk   \* TRUE unless an inspect click ever fired on a non-inspectable surface

vars == <<mode, active, tool, editing, kind, epoch, probe, inFlight, lastInspectOk>>

\* Ground truth: whether variant v can actually be DOM-inspected right now.
\* Note: even a same-origin or bridged page is not inspectable while still loading.
GroundTruthInspectable(v) ==
  /\ kind[v] \in {"sameOrigin", "crossBridged", "snapshot"}
  /\ probe[v] # "loading"

\* Dock button enablement condition (mirrors `disabled={!canInspect}` like Undo).
CanInspectVariant(v) == probe[v] = "ready"
CanInspect == mode = "Annotate" /\ ~editing /\ CanInspectVariant(active)

\* Helper: automatically disarm "inspect" back to "select" whenever CanInspect becomes FALSE.
NormalizeTool(nextMode, nextActive, nextEditing, nextProbe) ==
  IF tool = "inspect" /\ ~(nextMode = "Annotate" /\ ~nextEditing /\ nextProbe[nextActive] = "ready")
  THEN "select"
  ELSE tool

Init ==
  /\ mode = "Annotate"
  /\ active \in Variants
  /\ tool = "select"
  /\ editing = FALSE
  /\ kind \in [Variants -> Kinds]
  /\ epoch = [v \in Variants |-> 0]
  \* Snapshots are inspectable immediately; live iframes start in "loading" until onLoad.
  /\ probe = [v \in Variants |-> IF kind[v] = "snapshot" THEN "ready" ELSE "loading"]
  /\ inFlight = {}
  /\ lastInspectOk = TRUE

\* Iframe finishes onLoad for variant v (initial load or cross-origin navigation).
IframeLoad(v) ==
  /\ kind[v] # "snapshot"
  /\ probe[v] = "loading"
  /\ LET nextProbe ==
       IF kind[v] = "sameOrigin"
       THEN [probe EXCEPT ![v] = "ready"]
       ELSE [probe EXCEPT ![v] = "checking"]
     IN
       /\ probe' = nextProbe
       /\ inFlight' =
            IF kind[v] = "crossBridged"
            THEN inFlight \cup {[v |-> v, ep |-> epoch[v], res |-> "ready"]}
            ELSE IF kind[v] = "crossNoBridge"
            THEN inFlight \cup {[v |-> v, ep |-> epoch[v], res |-> "unavailable"]}
            ELSE inFlight
       /\ tool' = NormalizeTool(mode, active, editing, nextProbe)
       /\ UNCHANGED <<mode, active, editing, kind, epoch, lastInspectOk>>

\* Async bridge probe reply or timeout arrives.
\* Stale replies (m.ep # epoch[m.v]) or replies after switching to snapshot are ignored!
ProbeReply(m) ==
  /\ m \in inFlight
  /\ inFlight' = inFlight \ {m}
  /\ LET valid == m.ep = epoch[m.v] /\ kind[m.v] \in {"crossBridged", "crossNoBridge"} /\ probe[m.v] = "checking"
         nextProbe == IF valid THEN [probe EXCEPT ![m.v] = m.res] ELSE probe
     IN
       /\ probe' = nextProbe
       /\ tool' = NormalizeTool(mode, active, editing, nextProbe)
       /\ UNCHANGED <<mode, active, editing, kind, epoch, lastInspectOk>>

\* Cross-origin or live iframe navigates inside preview, or user edits variant URL to another kind.
\* Bumps epoch[v] and resets probe[v] to "loading" (disarming "inspect" if v is active).
NavigateOrEditUrl(v, newKind) ==
  /\ newKind \in {"sameOrigin", "crossBridged", "crossNoBridge"}
  /\ epoch[v] < MaxEpoch
  /\ LET nextProbe == [probe EXCEPT ![v] = "loading"]
     IN
       /\ kind' = [kind EXCEPT ![v] = newKind]
       /\ epoch' = [epoch EXCEPT ![v] = epoch[v] + 1]
       /\ probe' = nextProbe
       /\ tool' = NormalizeTool(mode, active, editing, nextProbe)
       /\ UNCHANGED <<mode, active, editing, inFlight, lastInspectOk>>

\* User switches variant v to "静止画＋DOM 解析" (snapshot) -> immediately ready.
SwitchToSnapshot(v) ==
  /\ kind[v] # "snapshot"
  /\ epoch[v] < MaxEpoch
  /\ LET nextProbe == [probe EXCEPT ![v] = "ready"]
     IN
       /\ kind' = [kind EXCEPT ![v] = "snapshot"]
       /\ epoch' = [epoch EXCEPT ![v] = epoch[v] + 1]
       /\ probe' = nextProbe
       /\ tool' = NormalizeTool(mode, active, editing, nextProbe)
       /\ UNCHANGED <<mode, active, editing, inFlight, lastInspectOk>>

\* User switches active candidate card (e.g. clicking another card on the canvas).
ActivateVariant(v) ==
  /\ v # active
  /\ active' = v
  /\ tool' = NormalizeTool(mode, v, editing, probe)
  /\ UNCHANGED <<mode, editing, kind, epoch, probe, inFlight, lastInspectOk>>

\* User toggles Annotate <-> Interact mode.
ToggleMode ==
  /\ LET nextMode == IF mode = "Annotate" THEN "Interact" ELSE "Annotate"
         nextEditing == IF nextMode = "Interact" THEN FALSE ELSE editing
     IN
       /\ mode' = nextMode
       /\ editing' = nextEditing
       /\ tool' = NormalizeTool(nextMode, active, nextEditing, probe)
       /\ UNCHANGED <<active, kind, epoch, probe, inFlight, lastInspectOk>>

\* User selects a drawing tool from the dock or via keyboard shortcut (V / R / I).
\* Crucially, BOTH click and keyboard shortcut guard "inspect" on CanInspect!
ChooseTool(t) ==
  /\ mode = "Annotate"
  /\ ~editing
  /\ t \in Tools
  /\ t # tool
  /\ (t = "inspect" => CanInspect)
  /\ tool' = t
  /\ UNCHANGED <<mode, active, editing, kind, epoch, probe, inFlight, lastInspectOk>>

\* User opens or closes the anchored mark editor (e.g. after drawing a rectangle or clicking "この要素に注釈").
OpenEditor ==
  /\ mode = "Annotate"
  /\ ~editing
  /\ editing' = TRUE
  /\ tool' = NormalizeTool(mode, active, TRUE, probe)
  /\ UNCHANGED <<mode, active, kind, epoch, probe, inFlight, lastInspectOk>>

CloseEditor ==
  /\ editing
  /\ editing' = FALSE
  /\ UNCHANGED <<mode, active, tool, kind, epoch, probe, inFlight, lastInspectOk>>

\* User clicks on card v while tool = "inspect".
\* Per-card Overlay guard checks CanInspectVariant(v) even in multi-candidate canvas view!
InspectClick(v) ==
  /\ mode = "Annotate"
  /\ ~editing
  /\ tool = "inspect"
  /\ CanInspectVariant(v)
  /\ active' = v
  /\ lastInspectOk' = (lastInspectOk /\ GroundTruthInspectable(v))
  /\ UNCHANGED <<mode, tool, editing, kind, epoch, probe, inFlight>>

Next ==
  \/ ToggleMode
  \/ OpenEditor
  \/ CloseEditor
  \/ (\E v \in Variants : IframeLoad(v) \/ SwitchToSnapshot(v) \/ ActivateVariant(v) \/ InspectClick(v))
  \/ (\E m \in inFlight : ProbeReply(m))
  \/ (\E v \in Variants, k \in {"sameOrigin", "crossBridged", "crossNoBridge"} : NavigateOrEditUrl(v, k))
  \/ (\E t \in Tools : ChooseTool(t))

\* Fairness for async browser events (iframe load & probe reply/timeout eventually finish).
Fairness ==
  /\ \A v \in Variants : WF_vars(IframeLoad(v))
  /\ WF_vars(\E m \in inFlight : ProbeReply(m))

Spec == Init /\ [][Next]_vars /\ Fairness

-----------------------------------------------------------------------------
\* Safety Invariants

TypeOK ==
  /\ mode \in {"Annotate", "Interact"}
  /\ active \in Variants
  /\ tool \in Tools
  /\ editing \in BOOLEAN
  /\ kind \in [Variants -> Kinds]
  /\ epoch \in [Variants -> 0..MaxEpoch]
  /\ probe \in [Variants -> ProbeStates]
  /\ lastInspectOk \in BOOLEAN

\* 1. Soundness: whenever the dock button is enabled (`CanInspect`),
\*    the active candidate genuinely supports DOM inspection (never enabled on crossNoBridge / loading).
NoFalseEnable ==
  CanInspect => GroundTruthInspectable(active)

\* 2. Per-card soundness: no card is ever marked ready unless its ground truth is inspectable.
NoFalseReady ==
  \A v \in Variants : probe[v] = "ready" => GroundTruthInspectable(v)

\* 3. Undo-like button safety: "inspect" tool can NEVER remain armed when disabled,
\*    in Interact mode, or while editing a mark.
ToolNeverArmedWhenDisabled ==
  tool = "inspect" => CanInspect

\* 4. No failed inspect click ever happens (even across multi-candidate canvas).
InspectClickAlwaysValid ==
  lastInspectOk = TRUE

-----------------------------------------------------------------------------
\* Liveness Properties (under Fairness of IframeLoad and ProbeReply)

\* 5. Every loading/checking candidate eventually resolves to ready or unavailable
\*    (unless replaced by another navigation).
ProbeAlwaysResolves ==
  \A v \in Variants :
    [](probe[v] \in {"loading", "checking"} ~> probe[v] \in {"ready", "unavailable"})

\* 6. If the active candidate stays genuinely inspectable in Annotate mode without editing,
\*    the dock button eventually becomes enabled (never permanently stuck disabled).
InspectableEventuallyEnables ==
  \A v \in Variants :
    []((active = v /\ mode = "Annotate" /\ ~editing /\ kind[v] \in {"sameOrigin", "crossBridged", "snapshot"})
       ~> (CanInspect \/ active # v \/ mode # "Annotate" \/ editing \/ kind[v] = "crossNoBridge"))

=============================================================================
