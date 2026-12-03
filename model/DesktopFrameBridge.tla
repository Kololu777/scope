------------------------ MODULE DesktopFrameBridge ------------------------
EXTENDS Naturals

CONSTANTS Envs, Origins, Visibilities, TrustLevels

VARIABLES
  env,             \* "electron" or "browser"
  origin,          \* "same", "cross_bridged", "cross_plain"
  frameVis,        \* "visible", "clipped", "missing"
  callerTrust,     \* "trusted" or "untrusted"
  liveState,       \* "initial" or "mutated"
  inflight,        \* 0 or 1
  op,              \* "none", "capture", "inspect"
  capturedState,   \* "none", "initial", "mutated"
  captureOutcome,  \* "none", "ok", "error"
  capturedVis,     \* "none", "visible", "clipped", "missing"
  inspectResult,   \* "none", "ok", "unavailable", "rejected"
  usedPwFallback,  \* BOOLEAN
  promptShown      \* BOOLEAN

vars == <<env, origin, frameVis, callerTrust, liveState, inflight, op,
          capturedState, captureOutcome, capturedVis, inspectResult, usedPwFallback, promptShown>>

Init ==
  /\ env \in Envs
  /\ origin \in Origins
  /\ frameVis \in Visibilities
  /\ callerTrust \in TrustLevels
  /\ liveState = "initial"
  /\ inflight = 0
  /\ op = "none"
  /\ capturedState = "none"
  /\ captureOutcome = "none"
  /\ capturedVis = "none"
  /\ inspectResult = "none"
  /\ usedPwFallback = FALSE
  /\ promptShown = FALSE

\* User interacts with the live iframe (typing, opening modal, scrolling, SPA nav)
UserMutate ==
  /\ inflight = 0
  /\ liveState' = "mutated"
  /\ UNCHANGED <<env, origin, frameVis, callerTrust, inflight, op,
                 capturedState, captureOutcome, capturedVis, inspectResult, usedPwFallback, promptShown>>

\* Start a frame capture (serialized so overlay hiding never collides)
StartCapture ==
  /\ inflight = 0
  /\ inflight' = 1
  /\ op' = "capture"
  /\ UNCHANGED <<env, origin, frameVis, callerTrust, liveState,
                 capturedState, captureOutcome, capturedVis, inspectResult, usedPwFallback, promptShown>>

\* Complete capture according to transport & security dispatch rules:
\* 1. Untrusted caller in Electron -> IPC rejected ("error"), no fallback, no data leak
\* 2. Electron + missing or clipped frame -> fails cleanly ("error"), NEVER falls back to Playwright,
\*    and NEVER treats a partial/clipped slice as a valid full-viewport capture
\* 3. Same-origin + visible -> direct DOM capture (preserves liveState)
\* 4. Electron + trusted + visible -> native capturePage / WebFrameMain (preserves liveState)
\* 5. Browser + bridge + visible -> postMessage bridge capture (preserves liveState)
\* 6. Browser + (missing or plain cross-origin) -> Playwright fallback (reloads initial state)
CompleteCapture ==
  /\ inflight = 1
  /\ op = "capture"
  /\ inflight' = 0
  /\ op' = "none"
  /\ IF env = "electron"
       THEN IF callerTrust = "trusted" /\ frameVis = "visible"
              THEN /\ captureOutcome' = "ok"
                   /\ capturedState' = liveState
                   /\ capturedVis' = "visible"
                   /\ usedPwFallback' = FALSE
                   /\ promptShown' = FALSE
              ELSE /\ captureOutcome' = "error"
                   /\ usedPwFallback' = FALSE
                   /\ promptShown' = FALSE
                   /\ UNCHANGED <<capturedState, capturedVis>>
       ELSE IF frameVis # "missing" /\ (origin = "same" \/ origin = "cross_bridged")
              THEN /\ captureOutcome' = "ok"
                   /\ capturedState' = liveState
                   /\ capturedVis' = frameVis
                   /\ usedPwFallback' = FALSE
                   /\ promptShown' = FALSE
              ELSE /\ captureOutcome' = "ok"
                   /\ capturedState' = "initial"
                   /\ capturedVis' = "visible"
                   /\ usedPwFallback' = TRUE
                   /\ promptShown' = FALSE
  /\ UNCHANGED <<env, origin, frameVis, callerTrust, liveState, inspectResult>>

\* Start a DOM inspect
StartInspect ==
  /\ inflight = 0
  /\ inflight' = 1
  /\ op' = "inspect"
  /\ UNCHANGED <<env, origin, frameVis, callerTrust, liveState,
                 capturedState, captureOutcome, capturedVis, inspectResult, usedPwFallback, promptShown>>

\* Complete DOM inspect according to transport & IPC origin guard rules:
CompleteInspect ==
  /\ inflight = 1
  /\ op = "inspect"
  /\ inflight' = 0
  /\ op' = "none"
  /\ IF env = "electron"
       THEN IF callerTrust = "untrusted"
              THEN inspectResult' = "rejected"
              ELSE IF frameVis = "missing"
                     THEN inspectResult' = "unavailable"
                     ELSE inspectResult' = "ok"
       ELSE IF frameVis # "missing" /\ (origin = "same" \/ origin = "cross_bridged")
              THEN inspectResult' = "ok"
              ELSE inspectResult' = "unavailable"
  /\ UNCHANGED <<env, origin, frameVis, callerTrust, liveState,
                 capturedState, captureOutcome, capturedVis, usedPwFallback, promptShown>>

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
  /\ frameVis \in Visibilities
  /\ callerTrust \in TrustLevels
  /\ liveState \in {"initial", "mutated"}
  /\ inflight \in {0, 1}
  /\ op \in {"none", "capture", "inspect"}
  /\ capturedState \in {"none", "initial", "mutated"}
  /\ captureOutcome \in {"none", "ok", "error"}
  /\ capturedVis \in {"none", "visible", "clipped", "missing"}
  /\ inspectResult \in {"none", "ok", "unavailable", "rejected"}
  /\ usedPwFallback \in BOOLEAN
  /\ promptShown \in BOOLEAN

\* In Electron, Playwright fallback and OS screen-share prompt are NEVER triggered (even if frame is missing)
NoPlaywrightFallbackInElectron ==
  env = "electron" => (usedPwFallback = FALSE /\ promptShown = FALSE)

\* In Electron, a successful capture NEVER returns a clipped or missing frame
NoCorruptedClippedCapture ==
  (env = "electron" /\ captureOutcome = "ok") => capturedVis = "visible"

\* Untrusted callers in Electron NEVER succeed at inspect or capture
UntrustedIpcAlwaysRejected ==
  (env = "electron" /\ callerTrust = "untrusted") =>
    (/\ inspectResult \in {"none", "rejected"}
     /\ captureOutcome \in {"none", "error"})

\* Stronger: when a trusted visible capture succeeds in Electron while mutated, it captured "mutated"
ElectronMutatedNeverResets ==
  [][ (env = "electron" /\ op = "capture" /\ op' = "none" /\ captureOutcome' = "ok" /\ liveState = "mutated")
        => capturedState' = "mutated" ]_vars

\* In Electron, trusted non-missing DOM inspect always succeeds on all origins
ElectronInspectAlwaysWorks ==
  (env = "electron" /\ callerTrust = "trusted" /\ frameVis # "missing" /\ inspectResult # "none")
    => inspectResult = "ok"

\* Same-origin non-missing frames never trigger Playwright fallback or screen-share prompts
SameOriginAlwaysNative ==
  (origin = "same" /\ frameVis # "missing") => (usedPwFallback = FALSE /\ promptShown = FALSE)

\* Never more than one inflight frame operation
NoOverlap ==
  inflight <= 1

\* Liveness: every started operation eventually completes
EventualCompletion ==
  (inflight = 1) ~> (inflight = 0)

=============================================================================
