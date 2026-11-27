--------------------------- MODULE AutoBindRace ---------------------------
\* Formal model of Scope's multi-tab TUI Agent auto-bind race
\* (pickAutoBindAgent in src/agentBridge.ts:61-77 & /api/agent/bind in scripts/agent-bridge.mjs:432-450).
\*
\* Scenario: Two visible boards (bOther with no saved pref, bPref with saved pref for agent1)
\* are open on the same origin when agent1 connects.
EXTENDS Naturals

CONSTANTS
  bOther,   \* Visible tab for Board A (no saved preference)
  bPref,    \* Visible tab for Board B (explicitly remembered agent1 in localStorage)
  None

Boards == {bOther, bPref}

VARIABLES
  agentConnected,   \* TRUE once TUI connects to server
  boundBoard,       \* Board currently bound on server (or None)
  autoEligible,     \* Server flag: agent.autoBindEligible
  pendingReq        \* Subset of Boards that fired POST /api/agent/bind { auto: true }

vars == <<agentConnected, boundBoard, autoEligible, pendingReq>>

Init ==
  /\ agentConnected = FALSE
  /\ boundBoard = None
  /\ autoEligible = TRUE
  /\ pendingReq = {}

AgentConnects ==
  /\ ~agentConnected
  /\ agentConnected' = TRUE
  /\ UNCHANGED <<boundBoard, autoEligible, pendingReq>>

\* Both boards see unbound = {agent1} and pass pickAutoBindAgent:
\*   - bPref matches its saved AgentPref
\*   - bOther matches the `unbound.length === 1` fallback (agentBridge.ts:76)
BoardRequestsAutoBind(b) ==
  /\ agentConnected
  /\ boundBoard = None
  /\ autoEligible
  /\ b \notin pendingReq
  /\ pendingReq' = pendingReq \cup {b}
  /\ UNCHANGED <<agentConnected, boundBoard, autoEligible>>

\* Server processes whichever POST /api/agent/bind arrives first.
ServerProcessesBind(b) ==
  /\ b \in pendingReq
  /\ pendingReq' = pendingReq \ {b}
  /\ IF boundBoard = None /\ autoEligible
     THEN /\ boundBoard' = b
          /\ autoEligible' = FALSE
     ELSE UNCHANGED <<boundBoard, autoEligible>>
  /\ UNCHANGED <<agentConnected>>

Next ==
  \/ AgentConnects
  \/ (\E b \in Boards : BoardRequestsAutoBind(b))
  \/ (\E b \in Boards : ServerProcessesBind(b))

Spec == Init /\ [][Next]_vars

\* --- Invariant ---
\* When a board with an explicit remembered preference is open, another board without
\* preference should not steal the newly connected agent.
PreferredBoardNotStolen == boundBoard # bOther

=============================================================================
