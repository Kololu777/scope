------------------------ MODULE ExportVerification ------------------------
EXTENDS Naturals, FiniteSets
CONSTANTS Exports, Revs
VARIABLES latest, issued, delivered, shown
vars == <<latest, issued, delivered, shown>>
Init == /\ latest = 1 /\ issued = {} /\ delivered = {} /\ shown = <<1,0>>
Reexport == /\ latest < Exports /\ latest' = latest + 1 /\ shown' = <<latest',0>>
            /\ UNCHANGED <<issued, delivered>>
Issue(r) == /\ r \in 1..Revs /\ <<latest,r>> \notin issued
            /\ issued' = issued \cup {<<latest,r>>} /\ UNCHANGED <<latest, delivered, shown>>
\* Both a manual reply and a WebSocket event pass the same guard at board mutation time.
Deliver(p) == /\ p \in issued
              /\ delivered' = delivered \cup {p}
              /\ shown' = IF p[1] = latest /\ p[2] > shown[2] THEN p ELSE shown
              /\ UNCHANGED <<latest, issued>>
Next == Reexport \/ (\E r \in 1..Revs : Issue(r)) \/ (\E p \in issued : Deliver(p))
Spec == Init /\ [][Next]_vars
CorrectExport == shown[1] = latest
LatestDelivered == /\ shown[2] = 0 \/ shown \in delivered
                   /\ \A p \in delivered : p[1] = latest => p[2] <= shown[2]
=============================================================================
