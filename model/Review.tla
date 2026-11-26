------------------------------ MODULE Review ------------------------------
EXTENDS Naturals
CONSTANTS Variants, Marks, None
VARIABLES mode, draft, notes, preferred

vars == <<mode, draft, notes, preferred>>
Init == /\ mode = "Annotate"
        /\ draft = None
        /\ notes = {}
        /\ preferred = None

Toggle == /\ mode' = IF mode = "Annotate" THEN "Interact" ELSE "Annotate"
          /\ draft' = None
          /\ UNCHANGED <<notes, preferred>>

Begin(v, m) == /\ mode = "Annotate" /\ draft = None
               /\ ~ (\E n \in notes : n[2] = m)
               /\ draft' = <<v, m>>
               /\ UNCHANGED <<mode, notes, preferred>>

Save == /\ mode = "Annotate" /\ draft # None
        /\ notes' = notes \cup {draft}
        /\ draft' = None
        /\ UNCHANGED <<mode, preferred>>

Cancel == /\ draft # None /\ draft' = None
          /\ UNCHANGED <<mode, notes, preferred>>

Remove(n) == /\ notes' = notes \ {n}
             /\ UNCHANGED <<mode, draft, preferred>>

Choose(v) == /\ preferred' = v
             /\ UNCHANGED <<mode, draft, notes>>

Next == Toggle \/ Save \/ Cancel
        \/ (\E v \in Variants, m \in Marks : Begin(v, m))
        \/ (\E n \in notes : Remove(n))
        \/ (\E v \in Variants \cup {None} : Choose(v))

Spec == Init /\ [][Next]_vars
TypeOK == /\ mode \in {"Annotate", "Interact"}
          /\ draft \in (Variants \X Marks) \cup {None}
          /\ notes \subseteq Variants \X Marks
          /\ preferred \in Variants \cup {None}
PassThrough == mode = "Interact" => draft = None
UniqueOwner == \A a,b \in notes : a[2] = b[2] => a[1] = b[1]
=============================================================================
