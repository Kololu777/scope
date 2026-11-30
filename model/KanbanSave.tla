--------------------------- MODULE KanbanSave ---------------------------
EXTENDS Naturals, Sequences

\* GlobalFeedbackKanban persists each selection locally and posts a separate
\* moveKanban operation. The board store applies each distinct id on arrival.
Lanes == {"todo", "sent", "doing", "done"}
VARIABLES choices, pending, disk
vars == <<choices, pending, disk>>

Init == /\ choices = <<>> /\ pending = {} /\ disk = "todo"
Shown == IF choices = <<>> THEN "todo" ELSE choices[Len(choices)]

Select(s) ==
  /\ Len(choices) < 2 /\ s # Shown
  /\ choices' = Append(choices, s) /\ pending' = pending \cup {Len(choices')}
  /\ UNCHANGED disk

Deliver(i) ==
  /\ i \in pending
  /\ disk' = choices[i] /\ pending' = pending \ {i}
  /\ UNCHANGED choices

Next ==
  \/ \E s \in Lanes : Select(s)
  \/ \E i \in pending : Deliver(i)
  \/ /\ Len(choices) = 2 /\ pending = {} /\ UNCHANGED vars
Spec == Init /\ [][Next]_vars
ValidDelivery == disk = "todo" \/ \E i \in DOMAIN choices : choices[i] = disk
LastChoiceSaved == pending = {} => disk = Shown
=========================================================================
