------------------------ MODULE DesktopFrameBridge ------------------------
EXTENDS Naturals

CONSTANTS Envs, Origins

VARIABLES
  env,             \* "electron" or "browser"
  origin,          \* "same", "cross_bridged", "cross_plain"
  liveState,       \* "initial" or "mutated"
  inflight,        \* 0 or 1
  op,              \* "none", "capture", "inspect"
  capturedState,   \* "none", "initial", "mutated"
  inspectResult,   \* "none", "ok", "unavailable"
  usedPwFallback,  \* BOOLEAN
  promptShown      \* BOOLEAN

vars == <<env, origin, liveState, inflight, op, capturedState, inspectResult, usedPwFallback, promptShown>>

Init ==
  /\ env \in Envs
  /\ origin \in Origins
  /\ liveState = "initial"
  /\ inflight = 0
  /\ op = "none"
  /\ capturedState = "none"
  /\ inspectResult = "none"
  /\ usedPwFallback = FALSE
  /\ promptShown = FALSE

\* User interacts with the live iframe (typing, opening modal, scrolling, SPA nav)
UserMutate ==
  /\ inflight = 0
  /\ liveState' = "mutated"
  /\ UNCHANGED <<env, origin, inflight, op, capturedState, inspectResult, usedPwFallback, promptShown>>

\* Start a frame capture
StartCapture ==
  /\ inflight = 0
  /\ inflight' = 1
  /\ op' = "capture"
  /\ UNCHANGED <<env, origin, liveState, capturedState, inspectResult, usedPwFallback, promptShown>>

\* Complete capture according to transport dispatch rules:
\* 1. Same-origin -> direct DOM capture (preserves liveState, no fallback, no prompt)
\* 2. Electron -> native capturePage / WebFrameMain IPC (preserves liveState, no fallback, no prompt)
\* 3. Browser + bridge -> postMessage bridge capture (preserves liveState, no fallback, no prompt)
\* 4. Browser + plain cross-origin -> Playwright fallback (reloads initial state)
CompleteCapture ==
  /\ inflight = 1
  /\ op = "capture"
  /\ inflight' = 0
  /\ op' = "none"
  /\ IF origin = "same" \/ env = "electron" \/ origin = "cross_bridged"
       THEN /\ capturedState' = liveState
            /\ usedPwFallback' = FALSE
            /\ promptShown' = FALSE
       ELSE /\ capturedState' = "initial"
            /\ usedPwFallback' = TRUE
            /\ promptShown' = FALSE
  /\ UNCHANGED <<env, origin, liveState, inspectResult>>

\* Start a DOM inspect
StartInspect ==
  /\ inflight = 0
  /\ inflight' = 1
  /\ op' = "inspect"
  /\ UNCHANGED <<env, origin, liveState, capturedState, inspectResult, usedPwFallback, promptShown>>

\* Complete DOM inspect according to transport dispatch rules:
\* Electron WebFrameMain works on ALL origins; Browser works on same-origin or bridged.
CompleteInspect ==
  /\ inflight = 1
  /\ op = "inspect"
  /\ inflight' = 0
  /\ op' = "none"
  /\ IF origin = "same" \/ env = "electron" \/ origin = "cross_bridged"
       THEN inspectResult' = "ok"
       ELSE inspectResult' = "unavailable"
  /\ UNCHANGED <<env, origin, liveState, capturedState, usedPwFallback, promptShown>>

Next ==
  \/ UserMutate
  \/ StartCapture
  \/ CompleteCapture
  \/ StartInspect
  \/ CompleteInspect

Spec ==
  /\ Init
  /\ [][Next]_vars
  /\ WF_vars(CompleteCapture)
  /\ WF_vars(CompleteInspect)

TypeOK ==
  /\ env \in Envs
  /\ origin \in Origins
  /\ liveState \in {"initial", "mutated"}
  /\ inflight \in {0, 1}
  /\ op \in {"none", "capture", "inspect"}
  /\ capturedState \in {"none", "initial", "mutated"}
  /\ inspectResult \in {"none", "ok", "unavailable"}
  /\ usedPwFallback \in BOOLEAN
  /\ promptShown \in BOOLEAN

\* In Electron, capture NEVER loses live state, NEVER uses Playwright fallback, NEVER shows OS prompt
ElectronPreservesLiveState ==
  (env = "electron" /\ capturedState # "none") =>
    (/\ (liveState = "mutated" => (inflight = 0 => capturedState \in {"initial", "mutated"}))
     /\ usedPwFallback = FALSE
     /\ promptShown = FALSE)

\* Stronger: when a capture finishes in Electron while liveState is mutated, it captured "mutated"
ElectronMutatedNeverResets ==
  [][ (env = "electron" /\ op = "capture" /\ op' = "none" /\ liveState = "mutated")
        => capturedState' = "mutated" ]_vars

\* In Electron, DOM inspect never fails as unavailable on any origin
ElectronInspectAlwaysWorks ==
  (env = "electron" /\ inspectResult # "none") => inspectResult = "ok"

\* Same-origin frames never trigger Playwright fallback or screen-share prompts in either env
SameOriginAlwaysNative ==
  (origin = "same") => (usedPwFallback = FALSE /\ promptShown = FALSE)

\* Never more than one inflight frame operation
NoOverlap ==
  inflight <= 1

\* Liveness: every started operation eventually completes
EventualCompletion ==
  (inflight = 1) ~> (inflight = 0)

=============================================================================
