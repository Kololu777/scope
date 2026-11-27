--------------------------- MODULE BoardStorage ---------------------------
\* Formal model of Scope's multi-tab localStorage persistence in src/useBoardHistory.ts.
\*
\* Specifically models:
\*   1. Normal queued writes protected by navigator.locks.request(key, commit)
\*   2. visibilitychange -> hidden / pagehide calling flush() -> commit()
\*      WITHOUT acquiring navigator.locks (src/useBoardHistory.ts:86-93)
\*   3. Local undo stack reset on sibling storage update (src/useBoardHistory.ts:31-34)
EXTENDS Naturals, FiniteSets

CONSTANTS
  Tabs,     \* {t1, t2}
  Notes,    \* {n1, n2}
  None

VARIABLES
  storage,     \* Set of Notes currently stored in localStorage
  lock,        \* Tab holding navigator.locks(key), or None
  pending,     \* [Tabs -> SUBSET Notes] pending local edits not yet committed
  localRead,   \* [Tabs -> SUBSET Notes] board computed inside commit() before setItem()
  pc,          \* [Tabs -> {"Idle", "Scheduled", "LockedRead", "FlushRead"}]
  committed,   \* Ghost set of all Notes that completed commit()
  undoDepth    \* [Tabs -> 0..2] local undo history depth

vars == <<storage, lock, pending, localRead, pc, committed, undoDepth>>

Init ==
  /\ storage = {}
  /\ lock = None
  /\ pending = [t \in Tabs |-> {}]
  /\ localRead = [t \in Tabs |-> {}]
  /\ pc = [t \in Tabs |-> "Idle"]
  /\ committed = {}
  /\ undoDepth = [t \in Tabs |-> 0]

\* User creates/saves a note in tab t.
UserEdit(t, n) ==
  /\ pc[t] = "Idle"
  /\ n \notin storage
  /\ n \notin pending[t]
  /\ \A other \in Tabs : n \notin pending[other]
  /\ pending' = [pending EXCEPT ![t] = @ \cup {n}]
  /\ pc' = [pc EXCEPT ![t] = "Scheduled"]
  /\ undoDepth' = [undoDepth EXCEPT ![t] = IF @ < 2 THEN @ + 1 ELSE @]
  /\ UNCHANGED <<storage, lock, localRead, committed>>

\* Normal path: tab acquires Web Lock and runs read() inside commit().
AcquireLockAndRead(t) ==
  /\ pc[t] = "Scheduled"
  /\ lock = None
  /\ lock' = t
  /\ localRead' = [localRead EXCEPT ![t] = storage \cup pending[t]]
  /\ pc' = [pc EXCEPT ![t] = "LockedRead"]
  /\ UNCHANGED <<storage, pending, committed, undoDepth>>

\* Normal path completes: localStorage.setItem(key, raw) and lock release.
\* Sibling tabs receive StorageEvent -> read() resets their past: [] (undoDepth = 0).
LockedWrite(t) ==
  /\ pc[t] = "LockedRead"
  /\ lock = t
  /\ storage' = localRead[t]
  /\ committed' = committed \cup pending[t]
  /\ pending' = [pending EXCEPT ![t] = {}]
  /\ lock' = None
  /\ pc' = [pc EXCEPT ![t] = "Idle"]
  /\ undoDepth' = [u \in Tabs |-> IF u = t THEN undoDepth[u] ELSE 0]
  /\ UNCHANGED <<localRead>>

\* Bug-prone path (useBoardHistory.ts:86-93):
\* Tab becomes hidden or unloads -> flush() calls commit() WITHOUT acquiring navigator.locks.
UnlockedFlushRead(t) ==
  /\ pc[t] = "Scheduled"
  /\ pending[t] # {}
  /\ localRead' = [localRead EXCEPT ![t] = storage \cup pending[t]]
  /\ pc' = [pc EXCEPT ![t] = "FlushRead"]
  /\ UNCHANGED <<storage, lock, pending, committed, undoDepth>>

UnlockedFlushWrite(t) ==
  /\ pc[t] = "FlushRead"
  /\ storage' = localRead[t]
  /\ committed' = committed \cup pending[t]
  /\ pending' = [pending EXCEPT ![t] = {}]
  /\ pc' = [pc EXCEPT ![t] = "Idle"]
  /\ undoDepth' = [u \in Tabs |-> IF u = t THEN undoDepth[u] ELSE 0]
  /\ UNCHANGED <<localRead, lock>>

Next ==
  \/ (\E t \in Tabs, n \in Notes : UserEdit(t, n))
  \/ (\E t \in Tabs : AcquireLockAndRead(t))
  \/ (\E t \in Tabs : LockedWrite(t))
  \/ (\E t \in Tabs : UnlockedFlushRead(t))
  \/ (\E t \in Tabs : UnlockedFlushWrite(t))

Spec == Init /\ [][Next]_vars

\* --- Invariants ---

\* Every note whose commit() finished must remain in localStorage (no lost updates).
NoLostUpdate == committed \subseteq storage

=============================================================================
