------------------------------ MODULE SsePool ------------------------------
\* Formal model of Scope's browser-to-server SSE connection pool and
\* multi-tab event delivery (src/agentBridge.ts & scripts/agent-bridge.mjs).
\*
\* Compares:
\*   Mode = "PerTab" : every top-level tab opens its own EventSource (pre-fix)
\*   Mode = "Leader" : single origin-wide leader via Web Locks + BroadcastChannel
EXTENDS Naturals, FiniteSets

CONSTANTS
  Tabs,       \* Set of browser tabs on the same origin (e.g. {t1, t2, t3})
  Events,     \* Set of agent status updates emitted by server (e.g. {e1, e2})
  MaxHttp,    \* Browser HTTP/1.1 per-origin socket limit (abstracted, e.g. 2 for Chrome's 6)
  Mode,       \* "PerTab" or "Leader"
  None

VARIABLES
  openTabs,      \* Subset of Tabs currently open
  sseTabs,       \* Subset of openTabs currently holding an open HTTP/1.1 SSE socket
  leader,        \* Tab holding Web Lock (Mode = "Leader"), or None
  statusSent,    \* Subset of Events emitted by server so far
  seen,          \* Function [Tabs -> SUBSET Events] received by each tab
  loadingTab     \* Tab attempting an HTTP/1.1 page/iframe fetch, or None

vars == <<openTabs, sseTabs, leader, statusSent, seen, loadingTab>>

Init ==
  /\ openTabs = {}
  /\ sseTabs = {}
  /\ leader = None
  /\ statusSent = {}
  /\ seen = [t \in Tabs |-> {}]
  /\ loadingTab = None

\* A tab opens and loads initial state via GET /api/agent/status.
\* Requires at least 1 free HTTP/1.1 slot (Cardinality(sseTabs) < MaxHttp).
OpenTab(t) ==
  /\ t \notin openTabs
  /\ loadingTab = None
  /\ IF Cardinality(sseTabs) < MaxHttp
     THEN /\ openTabs' = openTabs \cup {t}
          /\ seen' = [seen EXCEPT ![t] = statusSent]
          /\ sseTabs' = IF Mode = "PerTab" THEN sseTabs \cup {t} ELSE sseTabs
          /\ UNCHANGED <<leader, statusSent, loadingTab>>
     ELSE \* HTTP/1.1 pool is full: tab stalls waiting for a free socket!
          /\ loadingTab' = t
          /\ UNCHANGED <<openTabs, sseTabs, leader, statusSent, seen>>

\* In Leader mode: an open tab acquires navigator.locks("scope.agent.sse.leader.v1").
\* Notice the two-step gap: acquiring the lock happens before EventSource finishes connecting.
AcquireLeader(t) ==
  /\ Mode = "Leader"
  /\ t \in openTabs
  /\ leader = None
  /\ leader' = t
  /\ UNCHANGED <<openTabs, sseTabs, statusSent, seen, loadingTab>>

\* Leader tab opens EventSource("/api/agent/events").
ConnectLeaderSse ==
  /\ Mode = "Leader"
  /\ leader \in openTabs
  /\ leader \notin sseTabs
  /\ Cardinality(sseTabs) < MaxHttp
  /\ sseTabs' = sseTabs \cup {leader}
  /\ UNCHANGED <<openTabs, leader, statusSent, seen, loadingTab>>

\* Server receives POST /api/agent/status and broadcasts to currently connected SSE clients.
\* In Leader mode, the leader relays via BroadcastChannel to all openTabs.
ServerEmit(e) ==
  /\ e \notin statusSent
  /\ statusSent' = statusSent \cup {e}
  /\ seen' =
       [t \in Tabs |->
         IF t \notin openTabs THEN seen[t]
         ELSE IF Mode = "PerTab"
              THEN IF t \in sseTabs THEN seen[t] \cup {e} ELSE seen[t]
              ELSE IF leader \in sseTabs THEN seen[t] \cup {e} ELSE seen[t]]
  /\ UNCHANGED <<openTabs, sseTabs, leader, loadingTab>>

\* A tab closes, releasing its SSE socket and Web Lock (if it was leader).
CloseTab(t) ==
  /\ t \in openTabs
  /\ openTabs' = openTabs \ {t}
  /\ sseTabs' = sseTabs \ {t}
  /\ leader' = IF leader = t THEN None ELSE leader
  /\ UNCHANGED <<statusSent, seen, loadingTab>>

Next ==
  \/ (\E t \in Tabs : OpenTab(t))
  \/ (\E t \in Tabs : AcquireLeader(t))
  \/ ConnectLeaderSse
  \/ (\E e \in Events : ServerEmit(e))
  \/ (\E t \in Tabs : CloseTab(t))

Spec == Init /\ [][Next]_vars

\* --- Invariants ---

\* 1. Opening a new tab should never stall because SSE exhausted the HTTP/1.1 socket pool.
NoSocketStarvation == loadingTab = None

\* 2. Once SSE is connected and active, every open tab should have all emitted status updates.
\*    (Checks whether events can be silently dropped during leader handoff!)
NoMissedStatusAfterHandoff ==
  (Mode = "Leader" /\ leader \in sseTabs) =>
    (\A t \in openTabs : seen[t] = statusSent)

=============================================================================
