------------------------ MODULE BoardInitialization ------------------------
EXTENDS Naturals, FiniteSets
CONSTANT Notes
VARIABLES phase, waiting, applied, head, rev
vars == <<phase, waiting, applied, head, rev>>

\* One key, one shared cold read. Note 0 represents a previously saved note.
Init == /\ phase = "cold" /\ waiting = {} /\ applied = {} /\ head = {} /\ rev = 0
Request(n) ==
  /\ n \notin waiting
  /\ waiting' = waiting \cup {n}
  /\ phase' = IF phase = "cold" THEN "reading" ELSE phase
  /\ UNCHANGED <<applied, head, rev>>
ReadOrSeed ==
  /\ phase = "reading" /\ phase' = "ready" /\ head' = {0}
  /\ UNCHANGED <<waiting, applied, rev>>
Apply(n) ==
  /\ phase = "ready" /\ n \in waiting
  /\ waiting' = waiting \ {n}
  /\ applied' = applied \cup {n}
  /\ head' = head \cup {n}
  /\ rev' = IF n \in applied THEN rev ELSE rev + 1
  /\ UNCHANGED phase
Next == ReadOrSeed \/ \E n \in Notes : Request(n) \/ Apply(n)
Spec == Init /\ [][Next]_vars /\ WF_vars(ReadOrSeed) /\ \A n \in Notes : WF_vars(Apply(n))
NoLostUpdate == phase = "ready" => head = {0} \cup applied
NoDuplicateRevision == rev = Cardinality(applied)
EventualApply == \A n \in Notes : (n \in waiting) ~> (n \in applied)
=============================================================================
