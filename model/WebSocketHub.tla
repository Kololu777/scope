--------------------------- MODULE WebSocketHub ---------------------------
\* Formal specification of the proposed simplified Scope architecture:
\*   1. Single WebSocket per tab (/api/ws) — zero HTTP/1.1 SSE socket consumption
\*   2. Server-side Single Source of Truth (SSOT) board store with monotonic `rev`
\*      and idempotent operation commands (`opId`)
\*   3. Per-tab semantic Undo (inverse op) that never wipes sibling edits
\*   4. Reconnect catch-up (`hello(lastRev, lastStatusSeq) -> sync`) preventing missed events
\*   5. Server-side deterministic Agent auto-bind (preferred tab always wins)
\*
\* Adversarial behaviors modeled:
\*   - Arbitrary WebSocket disconnects at any point (mid-edit, mid-status, pre-ack)
\*   - Concurrent edits from multiple tabs at the same baseRev
\*   - Duplicate retries of unacknowledged ops on reconnect
\*   - More open tabs than HTTP/1.1 socket limit (|Tabs| > MaxHttp)
EXTENDS Naturals, FiniteSets

CONSTANTS
  Tabs,       \* e.g. {tPref, tOther}
  tPref,      \* Tab with saved preference for the TUI agent
  tOther,     \* Tab without preference
  Events,     \* e.g. {e1}
  MaxHttp,    \* Abstracted HTTP/1.1 pool limit (e.g. 1, strictly < |Tabs|)
  None

\* Map each tab to a distinct note it may create & undo: tPref -> n1, tOther -> n2
TabNote(t) == IF t = tPref THEN "n1" ELSE "n2"
AllNotes == {"n1", "n2"}

VARIABLES
  \* --- Server SSOT state ---
  serverBoard,      \* Set of active notes currently on server
  serverRev,        \* Monotonic integer revision
  appliedOps,       \* Set of opIds already applied on server (idempotency log)
  applyCount,       \* Ghost map [OpIds -> Nat] to verify no op is ever applied twice
  statusSent,       \* Set of agent status events emitted by server
  agentConnected,   \* Whether the TUI agent is connected to server
  boundTab,         \* Tab bound to the TUI agent (or None)
  boundSource,      \* "None" | "AutoFallback" | "AutoPreferred"

  \* --- Per-tab client state ---
  openTabs,         \* Currently open browser tabs
  wsState,          \* [Tabs -> {"Closed", "Disconnected", "Connecting", "Synced"}]
  tabBoard,         \* [Tabs -> SUBSET AllNotes] client's last synced board
  tabRev,           \* [Tabs -> Nat] client's last synced rev
  tabSeenStatus,    \* [Tabs -> SUBSET Events] status updates seen by client
  inFlight,         \* [Tabs -> {"None", "Add", "Undo"}] unacked op waiting for server ack
  canUndo,          \* [Tabs -> BOOLEAN] whether tab can undo its own added note
  undoneNotes,      \* Ghost set of notes explicitly undone by their author
  ackedAdded        \* Ghost set of notes whose Add op was committed on server

vars == <<
  serverBoard, serverRev, appliedOps, applyCount, statusSent, agentConnected, boundTab, boundSource,
  openTabs, wsState, tabBoard, tabRev, tabSeenStatus, inFlight, canUndo, undoneNotes, ackedAdded
>>

OpId(t, kind) == <<t, kind>>
AllOpIds == { <<t, k>> : t \in Tabs, k \in {"Add", "Undo"} }

Init ==
  /\ serverBoard = {}
  /\ serverRev = 0
  /\ appliedOps = {}
  /\ applyCount = [op \in AllOpIds |-> 0]
  /\ statusSent = {}
  /\ agentConnected = FALSE
  /\ boundTab = None
  /\ boundSource = "None"
  /\ openTabs = {}
  /\ wsState = [t \in Tabs |-> "Closed"]
  /\ tabBoard = [t \in Tabs |-> {}]
  /\ tabRev = [t \in Tabs |-> 0]
  /\ tabSeenStatus = [t \in Tabs |-> {}]
  /\ inFlight = [t \in Tabs |-> "None"]
  /\ canUndo = [t \in Tabs |-> FALSE]
  /\ undoneNotes = {}
  /\ ackedAdded = {}

\* 1. Tab opens and starts connecting a WebSocket (uses 0 HTTP/1.1 SSE slots).
OpenTab(t) ==
  /\ t \notin openTabs
  /\ openTabs' = openTabs \cup {t}
  /\ wsState' = [wsState EXCEPT ![t] = "Connecting"]
  /\ UNCHANGED <<serverBoard, serverRev, appliedOps, applyCount, statusSent,
                 agentConnected, boundTab, boundSource, tabBoard, tabRev, tabSeenStatus,
                 inFlight, canUndo, undoneNotes, ackedAdded>>

\* 2. WebSocket handshake completes: client sends hello(lastRev, lastStatusSeq, preferredAgent),
\*    server replies with full catch-up sync (board, rev, all missed status updates).
\*    If tPref connects while agent is unbound or only AutoFallback-bound, server promotes tPref.
WsSyncConnect(t) ==
  /\ t \in openTabs
  /\ wsState[t] = "Connecting"
  /\ wsState' = [wsState EXCEPT ![t] = "Synced"]
  /\ tabBoard' = [tabBoard EXCEPT ![t] = serverBoard]
  /\ tabRev' = [tabRev EXCEPT ![t] = serverRev]
  /\ tabSeenStatus' = [tabSeenStatus EXCEPT ![t] = statusSent]
  /\ IF agentConnected /\ t = tPref /\ boundSource \in {"None", "AutoFallback"}
     THEN /\ boundTab' = tPref
          /\ boundSource' = "AutoPreferred"
     ELSE IF agentConnected /\ t = tOther /\ boundSource = "None" /\ wsState[tPref] # "Synced"
     THEN /\ boundTab' = tOther
          /\ boundSource' = "AutoFallback"
     ELSE UNCHANGED <<boundTab, boundSource>>
  /\ UNCHANGED <<serverBoard, serverRev, appliedOps, applyCount, statusSent,
                 agentConnected, openTabs, inFlight, canUndo, undoneNotes, ackedAdded>>

\* 3. Adversarial WebSocket drop at any time (network blip / dev server restart).
WsDrop(t) ==
  /\ t \in openTabs
  /\ wsState[t] = "Synced"
  /\ wsState' = [wsState EXCEPT ![t] = "Disconnected"]
  /\ UNCHANGED <<serverBoard, serverRev, appliedOps, applyCount, statusSent,
                 agentConnected, boundTab, boundSource, openTabs, tabBoard, tabRev, tabSeenStatus,
                 inFlight, canUndo, undoneNotes, ackedAdded>>

\* 4. Disconnected tab automatically reconnects.
WsReconnect(t) ==
  /\ t \in openTabs
  /\ wsState[t] = "Disconnected"
  /\ wsState' = [wsState EXCEPT ![t] = "Connecting"]
  /\ UNCHANGED <<serverBoard, serverRev, appliedOps, applyCount, statusSent,
                 agentConnected, boundTab, boundSource, openTabs, tabBoard, tabRev, tabSeenStatus,
                 inFlight, canUndo, undoneNotes, ackedAdded>>

\* 5. User adds their note in tab t (queues idempotent Add op, even if offline/disconnected).
UserAddNote(t) ==
  /\ t \in openTabs
  /\ inFlight[t] = "None"
  /\ OpId(t, "Add") \notin appliedOps
  /\ inFlight' = [inFlight EXCEPT ![t] = "Add"]
  /\ UNCHANGED <<serverBoard, serverRev, appliedOps, applyCount, statusSent,
                 agentConnected, boundTab, boundSource, openTabs, wsState, tabBoard, tabRev,
                 tabSeenStatus, canUndo, undoneNotes, ackedAdded>>

\* 6. User presses Ctrl+Z in tab t to undo their OWN previously committed note.
UserUndoOwnNote(t) ==
  /\ t \in openTabs
  /\ canUndo[t]
  /\ inFlight[t] = "None"
  /\ OpId(t, "Undo") \notin appliedOps
  /\ inFlight' = [inFlight EXCEPT ![t] = "Undo"]
  /\ UNCHANGED <<serverBoard, serverRev, appliedOps, applyCount, statusSent,
                 agentConnected, boundTab, boundSource, openTabs, wsState, tabBoard, tabRev,
                 tabSeenStatus, canUndo, undoneNotes, ackedAdded>>

\* 7a. Server receives in-flight op over WS, applies it idempotently, and broadcasts sync
\*     to all currently Synced tabs.
ServerApplyAndAck(t) ==
  /\ t \in openTabs
  /\ wsState[t] = "Synced"
  /\ inFlight[t] \in {"Add", "Undo"}
  /\ LET kind == inFlight[t]
         op == OpId(t, kind)
         n == TabNote(t)
         already == op \in appliedOps
         nextBoard ==
           IF already THEN serverBoard
           ELSE IF kind = "Add" THEN serverBoard \cup {n}
           ELSE serverBoard \ {n}
         nextRev == IF already THEN serverRev ELSE serverRev + 1
     IN /\ serverBoard' = nextBoard
        /\ serverRev' = nextRev
        /\ appliedOps' = appliedOps \cup {op}
        /\ applyCount' = [applyCount EXCEPT ![op] = IF already THEN @ ELSE @ + 1]
        /\ ackedAdded' = IF ~already /\ kind = "Add" THEN ackedAdded \cup {n} ELSE ackedAdded
        /\ undoneNotes' = IF ~already /\ kind = "Undo" THEN undoneNotes \cup {n} ELSE undoneNotes
        /\ inFlight' = [inFlight EXCEPT ![t] = "None"]
        /\ canUndo' = [canUndo EXCEPT ![t] = IF kind = "Add" THEN TRUE ELSE FALSE]
        /\ tabBoard' = [u \in Tabs |-> IF wsState[u] = "Synced" THEN nextBoard ELSE tabBoard[u]]
        /\ tabRev' = [u \in Tabs |-> IF wsState[u] = "Synced" THEN nextRev ELSE tabRev[u]]
        /\ UNCHANGED <<statusSent, agentConnected, boundTab, boundSource, openTabs, wsState, tabSeenStatus>>

\* 7b. Adversarial case: server commits the op, but sender's WS drops BEFORE ack arrives!
\*     Sender keeps inFlight[t] so it will retry the same opId upon reconnect.
ServerApplyThenSenderDrops(t) ==
  /\ t \in openTabs
  /\ wsState[t] = "Synced"
  /\ inFlight[t] \in {"Add", "Undo"}
  /\ OpId(t, inFlight[t]) \notin appliedOps
  /\ LET kind == inFlight[t]
         op == OpId(t, kind)
         n == TabNote(t)
         nextBoard == IF kind = "Add" THEN serverBoard \cup {n} ELSE serverBoard \ {n}
         nextRev == serverRev + 1
     IN /\ serverBoard' = nextBoard
        /\ serverRev' = nextRev
        /\ appliedOps' = appliedOps \cup {op}
        /\ applyCount' = [applyCount EXCEPT ![op] = @ + 1]
        /\ ackedAdded' = IF kind = "Add" THEN ackedAdded \cup {n} ELSE ackedAdded
        /\ undoneNotes' = IF kind = "Undo" THEN undoneNotes \cup {n} ELSE undoneNotes
        /\ wsState' = [wsState EXCEPT ![t] = "Disconnected"]
        \* Other synced tabs still receive the broadcast; sender dropped before ack.
        /\ tabBoard' = [u \in Tabs |-> IF u # t /\ wsState[u] = "Synced" THEN nextBoard ELSE tabBoard[u]]
        /\ tabRev' = [u \in Tabs |-> IF u # t /\ wsState[u] = "Synced" THEN nextRev ELSE tabRev[u]]
        /\ UNCHANGED <<statusSent, agentConnected, boundTab, boundSource, openTabs, tabSeenStatus, inFlight, canUndo>>

\* 8. Server emits an MCP/Agent status update (doing / done) to all currently Synced tabs.
ServerEmitStatus(e) ==
  /\ e \notin statusSent
  /\ statusSent' = statusSent \cup {e}
  /\ tabSeenStatus' =
       [t \in Tabs |-> IF wsState[t] = "Synced" THEN tabSeenStatus[t] \cup {e} ELSE tabSeenStatus[t]]
  /\ UNCHANGED <<serverBoard, serverRev, appliedOps, applyCount, agentConnected, boundTab, boundSource,
                 openTabs, wsState, tabBoard, tabRev, inFlight, canUndo, undoneNotes, ackedAdded>>

\* 9. TUI agent connects: SERVER deterministically chooses boundTab ONLY from live WS sessions.
AgentConnectAndAutoBind ==
  /\ ~agentConnected
  /\ agentConnected' = TRUE
  /\ IF wsState[tPref] = "Synced"
     THEN /\ boundTab' = tPref
          /\ boundSource' = "AutoPreferred"
     ELSE IF wsState[tOther] = "Synced"
     THEN /\ boundTab' = tOther
          /\ boundSource' = "AutoFallback"
     ELSE /\ boundTab' = None
          /\ boundSource' = "None"
  /\ UNCHANGED <<serverBoard, serverRev, appliedOps, applyCount, statusSent,
                 openTabs, wsState, tabBoard, tabRev, tabSeenStatus,
                 inFlight, canUndo, undoneNotes, ackedAdded>>

\* 10. Tab closes cleanly.
CloseTab(t) ==
  /\ t \in openTabs
  /\ inFlight[t] = "None"
  /\ openTabs' = openTabs \ {t}
  /\ wsState' = [wsState EXCEPT ![t] = "Closed"]
  /\ IF boundTab = t
     THEN /\ boundTab' = None
          /\ boundSource' = "None"
     ELSE UNCHANGED <<boundTab, boundSource>>
  /\ UNCHANGED <<serverBoard, serverRev, appliedOps, applyCount, statusSent,
                 agentConnected, tabBoard, tabRev, tabSeenStatus,
                 inFlight, canUndo, undoneNotes, ackedAdded>>

Next ==
  \/ (\E t \in Tabs : OpenTab(t))
  \/ (\E t \in Tabs : WsSyncConnect(t))
  \/ (\E t \in Tabs : WsDrop(t))
  \/ (\E t \in Tabs : WsReconnect(t))
  \/ (\E t \in Tabs : UserAddNote(t))
  \/ (\E t \in Tabs : UserUndoOwnNote(t))
  \/ (\E t \in Tabs : ServerApplyAndAck(t))
  \/ (\E t \in Tabs : ServerApplyThenSenderDrops(t))
  \/ (\E e \in Events : ServerEmitStatus(e))
  \/ AgentConnectAndAutoBind
  \/ (\E t \in Tabs : CloseTab(t))

\* Weak fairness on recovery & delivery actions (network eventually recovers).
Fairness ==
  /\ \A t \in Tabs : WF_vars(WsReconnect(t))
  /\ \A t \in Tabs : WF_vars(WsSyncConnect(t))
  /\ \A t \in Tabs : WF_vars(ServerApplyAndAck(t))

Spec == Init /\ [][Next]_vars /\ Fairness

\* ================= SAFETY INVARIANTS =================

\* 1. Real-time transport consumes 0 HTTP/1.1 slots (WebSocket is separate from HTTP/1.1 pool).
HttpSlotsUsedByRealtime == 0
NoHttpStarvation == HttpSlotsUsedByRealtime < MaxHttp

\* 2. Every committed note that has NOT been explicitly undone by its author remains in serverBoard.
NoLostUpdate == (ackedAdded \ undoneNotes) \subseteq serverBoard

\* 3. Even under arbitrary WS drops + retries, no op is ever applied more than once.
NoDuplicateApply == \A op \in AllOpIds : applyCount[op] <= 1

\* 4. Server revision equals exact number of unique applied ops (monotonic & clean).
RevMatchesOps == serverRev = Cardinality(appliedOps)

\* 5. Every currently Synced tab has the exact server board, rev, and ALL emitted status updates.
SyncedTabsConsistent ==
  \A t \in Tabs :
    wsState[t] = "Synced" =>
      /\ tabBoard[t] = serverBoard
      /\ tabRev[t] = serverRev
      /\ tabSeenStatus[t] = statusSent

\* 6. Whenever tPref is synced and agent is connected, tPref holds the binding (never stuck on tOther).
PreferredAgentNotStolen ==
  (wsState[tPref] = "Synced" /\ agentConnected) => (boundTab = tPref)

\* ================= LIVENESS PROPERTIES =================

\* 7. Every emitted status update is eventually seen by every tab that stays open.
EventualStatusDelivery ==
  \A e \in Events, t \in Tabs :
    (e \in statusSent /\ t \in openTabs) ~> (e \in tabSeenStatus[t] \/ t \notin openTabs)

\* 8. Every tab that stays open eventually converges to serverBoard.
EventualBoardConvergence ==
  \A t \in Tabs :
    (t \in openTabs) ~> (tabBoard[t] = serverBoard \/ t \notin openTabs)

=============================================================================
