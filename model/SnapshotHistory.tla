------------------------- MODULE SnapshotHistory -------------------------
EXTENDS Naturals, Sequences, FiniteSets
CONSTANTS Assets, None, Depth
VARIABLES files, current, history, undo, redo
vars == <<files, current, history, undo, redo>>
Init == /\ files = Assets /\ current = None /\ history = {} /\ undo = <<>> /\ redo = <<>>
Push(s, v) == IF Len(s) = Depth THEN Append(Tail(s), v) ELSE Append(s, v)
Pop(s) == SubSeq(s, 1, Len(s) - 1)
\* The durable board record remembers every retired snapshot across restarts.
Replace(v) == /\ current' = v /\ history' = history \cup ({current} \ {None}) /\ UNCHANGED files
Change(v) == /\ v # current /\ v \in files \cup {None} /\ Replace(v)
             /\ undo' = Push(undo, current) /\ redo' = <<>>
Undo == /\ Len(undo) > 0 /\ Replace(undo[Len(undo)])
        /\ undo' = Pop(undo) /\ redo' = Push(redo, current)
Redo == /\ Len(redo) > 0 /\ Replace(redo[Len(redo)])
        /\ redo' = Pop(redo) /\ undo' = Push(undo, current)
Prune(v) == /\ v \in files \ (history \cup {current}) /\ files' = files \ {v}
            /\ UNCHANGED <<current, history, undo, redo>>
Next == Undo \/ Redo \/ (\E v \in Assets \cup {None} : Change(v)) \/ (\E v \in Assets : Prune(v))
Spec == Init /\ [][Next]_vars
Restorable == /\ current \in files \cup {None}
              /\ \A i \in 1..Len(undo) : undo[i] \in files \cup {None}
              /\ \A i \in 1..Len(redo) : redo[i] \in files \cup {None}
=============================================================================
