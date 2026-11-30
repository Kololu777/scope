--------------------------- MODULE AnnotationMove ---------------------------
EXTENDS Integers

(*
 A bounded model of one move of an existing annotation on a candidate.
 Coordinates are horizontal displacements from the initial positions. The
 primary part can be a box or a comment pin; secondary is an existing box.
 "group" is the main number pin. Zero represents a release below the
 movement threshold. A remote move of +2 is deliberately distinguishable.

 Replay Overlay.down/move/up and App.updateGeometry / Ctrl+Z as implemented.
 The conditions below state user-observable contracts independently. Terminal
 states stutter. Hit testing, projection, connector geometry, DOM selectors,
 and transport timing are exercised separately in the browser.
*)
VARIABLES phase, mode, part, db, working, heldAt, dx, interrupt, remote
vars == <<phase, mode, part, db, working, heldAt, dx, interrupt, remote>>
Origin == [primary |-> 0, secondary |-> 0, hasSecondary |-> TRUE]
Displayed == IF mode = "editor" THEN working ELSE db

Translate(m, by) ==
    [primary   |-> IF part = "secondary" THEN m.primary ELSE m.primary + by,
     secondary |-> IF part = "primary" THEN m.secondary ELSE m.secondary + by,
     hasSecondary |-> m.hasSecondary]

Init ==
    /\ phase = "ready"
    /\ mode \in {"select", "editor"}
    /\ part \in {"primary", "secondary", "group"}
    /\ db = Origin /\ working = Origin /\ heldAt = Origin
    /\ dx = 0 /\ interrupt = "none" /\ remote = FALSE

Down ==
    /\ phase = "ready" /\ phase' = "held" /\ heldAt' = Displayed
    /\ UNCHANGED <<mode, part, db, working, dx, interrupt, remote>>

Move(d) ==
    /\ phase = "held" /\ dx' = d
    /\ UNCHANGED <<phase, mode, part, db, working, heldAt, interrupt, remote>>

OtherTabMovesSecondary ==
    /\ phase = "held" /\ mode = "select" /\ part = "primary" /\ ~remote
    /\ db' = [db EXCEPT !.secondary = @ + 2] /\ remote' = TRUE
    /\ UNCHANGED <<phase, mode, part, working, heldAt, dx, interrupt>>

Signal(s) ==
    /\ phase = "held" /\ mode = "select" /\ interrupt = "none"
    /\ interrupt' = s
    \* Both pointercancel events enter the same unguarded handler.
    \* Escape clears selection, leaving this select-mode Overlay mounted.
    \* Loss of pointer capture has no handler on this Overlay.
    /\ phase' = IF s \in {"ownerCancel", "foreignCancel"} THEN "cancelled" ELSE phase
    /\ UNCHANGED <<mode, part, db, working, heldAt, dx, remote>>

DismissCommentWithEscape ==
    \* The pin of an existing comment also uses the select overlay in the
    \* editor. Closing it leaves the captured gesture on the mounted overlay.
    /\ phase = "held" /\ mode = "editor" /\ part = "group"
    /\ mode' = "select" /\ interrupt' = "escape"
    /\ UNCHANGED <<phase, part, db, working, heldAt, dx, remote>>

Up ==
    /\ phase = "held" /\ phase' = "released"
    /\ LET result == Translate(heldAt, dx)
       IN /\ db' = IF mode = "select" /\ dx # 0 THEN result ELSE db
          /\ working' = IF mode = "editor" /\ dx # 0 THEN result ELSE working
    /\ UNCHANGED <<mode, part, heldAt, dx, interrupt, remote>>

Undo ==
    /\ phase = "released" /\ dx # 0 /\ ~remote /\ phase' = "undone"
    /\ db' = IF mode = "select" THEN heldAt ELSE db
    \* editDraftGeometry pushes the geometry from before this move.
    \* With one local edit the top of that history is heldAt.
    /\ working' = IF mode = "editor" THEN heldAt ELSE working
    /\ UNCHANGED <<mode, part, heldAt, dx, interrupt, remote>>

FinishEditor(save) ==
    /\ mode = "editor" /\ phase \in {"released", "undone"}
    /\ phase' = IF save THEN "saved" ELSE "discarded"
    /\ db' = IF save THEN working ELSE db
    /\ UNCHANGED <<mode, part, working, heldAt, dx, interrupt, remote>>

Next ==
    \/ Down \/ (\E d \in -1..1 : Move(d)) \/ OtherTabMovesSecondary
    \/ (\E s \in {"ownerCancel", "foreignCancel", "escape", "lostCapture"} : Signal(s))
    \/ DismissCommentWithEscape \/ Up \/ Undo \/ (\E save \in BOOLEAN : FinishEditor(save))
    \/ (phase \in {"cancelled", "saved", "discarded", "released", "undone"} /\ UNCHANGED vars)

Spec == Init /\ [][Next]_vars

PreviewDoesNotWrite == phase = "held" =>
    db = [Origin EXCEPT !.secondary = IF remote THEN 2 ELSE 0]
OwnerCancelRollsBack == interrupt = "ownerCancel" =>
    /\ phase = "cancelled"
    /\ db = [Origin EXCEPT !.secondary = IF remote THEN 2 ELSE 0]
NormalRelease == (phase = "released" /\ interrupt = "none" /\ ~remote) =>
    /\ Displayed.primary = (IF part = "secondary" THEN 0 ELSE dx)
    /\ Displayed.secondary = (IF part = "primary" THEN 0 ELSE dx)
EditorIsolated == (mode = "editor" /\ phase # "saved") => db = Origin
SavePersistsDraft == phase = "saved" => db = working
BoardUndoRestoresGeometry == (mode = "select" /\ phase = "undone") => db = Origin

EscapeRollsBack == (interrupt = "escape" /\ phase = "released") =>
    db = [Origin EXCEPT !.secondary = IF remote THEN 2 ELSE 0]
ForeignCancelKeepsGesture == interrupt = "foreignCancel" => phase # "cancelled"
CaptureLossEndsGesture == interrupt = "lostCapture" => phase # "held"
SeparatePartEditSurvives == (remote /\ phase = "released") => db.secondary = 2
EditorUndoRestoresGeometry == (mode = "editor" /\ phase = "undone") => working = Origin
=============================================================================
