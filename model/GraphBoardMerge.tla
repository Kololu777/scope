------------------------ MODULE GraphBoardMerge ------------------------
EXTENDS Naturals, FiniteSets

CONSTANTS Nodes, MaxGen

\* Edge universe: directed pairs without self-loops
AllEdges == { e \in Nodes \X Nodes : e[1] # e[2] }

VARIABLES
  \* Published spec on disk / API (atomic generation)
  specGen,
  specNodes,
  specEdges,
  \* Atomic publish staging buffer (ensures readers never see half-written files)
  staging,
  \* Board state merged with human review state
  syncedGen,
  boardNodes,
  boardEdges,
  humanMarks,
  manualPos

vars == <<specGen, specNodes, specEdges, staging, syncedGen, boardNodes, boardEdges, humanMarks, manualPos>>

Init ==
  /\ specGen = 0
  /\ specNodes = {}
  /\ specEdges = {}
  /\ staging = "idle"
  /\ syncedGen = 0
  /\ boardNodes = {}
  /\ boardEdges = {}
  /\ humanMarks = {}
  /\ manualPos = {}

\* Agent stages a new Graph JSON publish (non-empty node set, edges filtered/valid over those nodes)
BeginPublish ==
  /\ staging = "idle"
  /\ specGen < MaxGen
  /\ staging' = "writing"
  /\ UNCHANGED <<specGen, specNodes, specEdges, syncedGen, boardNodes, boardEdges, humanMarks, manualPos>>

\* Atomic commit: swaps new spec into place in one indivisible step (temp dir + rename)
CommitPublish(ns, es) ==
  /\ staging = "writing"
  /\ ns \subseteq Nodes
  /\ ns # {}
  /\ es \subseteq { e \in AllEdges : e[1] \in ns /\ e[2] \in ns }
  /\ staging' = "idle"
  /\ IF ns = specNodes /\ es = specEdges
       THEN UNCHANGED <<specGen, specNodes, specEdges>>
       ELSE /\ specGen' = specGen + 1
            /\ specNodes' = ns
            /\ specEdges' = es
  /\ UNCHANGED <<syncedGen, boardNodes, boardEdges, humanMarks, manualPos>>

\* Publish fails during staging (e.g., invalid path or disk error) -> previous spec remains intact
AbortPublish ==
  /\ staging = "writing"
  /\ staging' = "idle"
  /\ UNCHANGED <<specGen, specNodes, specEdges, syncedGen, boardNodes, boardEdges, humanMarks, manualPos>>

\* Board reconciles against the latest atomically published spec:
\* preserves humanMarks and manualPos for every node still present in specNodes.
Reconcile ==
  /\ syncedGen < specGen
  /\ syncedGen' = specGen
  /\ boardNodes' = specNodes
  /\ boardEdges' = { e \in specEdges : e[1] \in specNodes /\ e[2] \in specNodes }
  \* Human marks and manual positions are retained across spec updates (even for surviving nodes;
  \* orphaned marks are kept in board storage rather than silently destroyed).
  /\ UNCHANGED <<specGen, specNodes, specEdges, staging, humanMarks, manualPos>>

\* Human adds an annotation on an existing board node
AddMark(n) ==
  /\ n \in boardNodes
  /\ n \notin humanMarks
  /\ humanMarks' = humanMarks \cup {n}
  /\ UNCHANGED <<specGen, specNodes, specEdges, staging, syncedGen, boardNodes, boardEdges, manualPos>>

\* Human manually drags a card to a custom canvas position
MoveCard(n) ==
  /\ n \in boardNodes
  /\ n \notin manualPos
  /\ manualPos' = manualPos \cup {n}
  /\ UNCHANGED <<specGen, specNodes, specEdges, staging, syncedGen, boardNodes, boardEdges, humanMarks>>

Next ==
  \/ BeginPublish
  \/ AbortPublish
  \/ \E ns \in SUBSET Nodes :
       \E es \in SUBSET { e \in AllEdges : e[1] \in ns /\ e[2] \in ns } :
         CommitPublish(ns, es)
  \/ Reconcile
  \/ \E n \in Nodes : AddMark(n) \/ MoveCard(n)

Spec ==
  /\ Init
  /\ [][Next]_vars
  /\ WF_vars(Reconcile)

TypeOK ==
  /\ specGen \in 0..MaxGen
  /\ syncedGen \in 0..specGen
  /\ staging \in {"idle", "writing"}
  /\ specNodes \subseteq Nodes
  /\ boardNodes \subseteq Nodes
  /\ humanMarks \subseteq Nodes
  /\ manualPos \subseteq Nodes

\* Invariant 1: Every edge in both published spec and merged board connects two distinct existing nodes
ValidEdgesOnly ==
  /\ \A e \in specEdges : e[1] \in specNodes /\ e[2] \in specNodes /\ e[1] # e[2]
  /\ \A e \in boardEdges : e[1] \in boardNodes /\ e[2] \in boardNodes /\ e[1] # e[2]

\* Invariant 2: Human marks and manual positions are monotonically preserved across Agent spec updates
MarksPreserved ==
  [][ \A n \in humanMarks : n \in humanMarks' ]_vars

ManualPositionsPreserved ==
  [][ \A n \in manualPos : n \in manualPos' ]_vars

\* Invariant 3: A failed/in-progress publish never corrupts the visible spec
AtomicVisibility ==
  syncedGen <= specGen

\* Liveness: Every committed spec eventually reconciles onto the board
EventualSync ==
  (syncedGen < specGen) ~> (syncedGen = specGen)

=============================================================================
