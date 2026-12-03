------------------------ MODULE GraphBoardMerge ------------------------
EXTENDS Naturals, FiniteSets

CONSTANTS Nodes, Writers, MaxGen

\* Edge universe: directed pairs without self-loops
AllEdges == { e \in Nodes \X Nodes : e[1] # e[2] }

VARIABLES
  \* Published spec on disk / API (immutable revisions + atomic pointer swap)
  specGen,
  livePresent,
  specNodes,
  specEdges,
  specFiles,
  \* Per-slug serialized lock & staging buffer for concurrent writers
  lockOwner,
  stagedNodes,
  stagedEdges,
  stagedFiles,
  \* Server-side persisted board state (reconciles latest spec before applying ops)
  serverGen,
  serverNodes,
  serverMarks,
  \* Client-side live board state
  clientGen,
  clientNodes,
  clientEdges,
  clientMarks,
  pendingMarks,
  manualPos

vars == <<specGen, livePresent, specNodes, specEdges, specFiles,
          lockOwner, stagedNodes, stagedEdges, stagedFiles,
          serverGen, serverNodes, serverMarks,
          clientGen, clientNodes, clientEdges, clientMarks, pendingMarks, manualPos>>

Init ==
  /\ specGen = 0
  /\ livePresent = FALSE
  /\ specNodes = {}
  /\ specEdges = {}
  /\ specFiles = {}
  /\ lockOwner = "none"
  /\ stagedNodes = {}
  /\ stagedEdges = {}
  /\ stagedFiles = {}
  /\ serverGen = 0
  /\ serverNodes = {}
  /\ serverMarks = {}
  /\ clientGen = 0
  /\ clientNodes = {}
  /\ clientEdges = {}
  /\ clientMarks = {}
  /\ pendingMarks = {}
  /\ manualPos = {}

\* Writer acquires the per-slug lock and snapshots current live files for merge
AcquireLock(w) ==
  /\ lockOwner = "none"
  /\ specGen < MaxGen
  /\ lockOwner' = w
  /\ stagedNodes' = specNodes
  /\ stagedEdges' = specEdges
  /\ stagedFiles' = specFiles
  /\ UNCHANGED <<specGen, livePresent, specNodes, specEdges, specFiles,
                 serverGen, serverNodes, serverMarks,
                 clientGen, clientNodes, clientEdges, clientMarks, pendingMarks, manualPos>>

\* Writer stages a merge (adds its file into its immutable revision directory) and atomically swaps head pointer
CommitPublish(w, ns, es) ==
  /\ lockOwner = w
  /\ ns \subseteq Nodes
  /\ ns # {}
  /\ es \subseteq { e \in AllEdges : e[1] \in ns /\ e[2] \in ns }
  /\ lockOwner' = "none"
  /\ livePresent' = TRUE
  /\ specFiles' = stagedFiles \cup {w}
  /\ stagedNodes' = {}
  /\ stagedEdges' = {}
  /\ stagedFiles' = {}
  /\ IF ns = specNodes /\ es = specEdges /\ w \in specFiles
       THEN UNCHANGED <<specGen, specNodes, specEdges>>
       ELSE /\ specGen' = specGen + 1
            /\ specNodes' = ns
            /\ specEdges' = es
  /\ UNCHANGED <<serverGen, serverNodes, serverMarks,
                 clientGen, clientNodes, clientEdges, clientMarks, pendingMarks, manualPos>>

\* Publish fails during staging -> previous live revision and pointer remain completely intact
AbortPublish(w) ==
  /\ lockOwner = w
  /\ lockOwner' = "none"
  /\ stagedNodes' = {}
  /\ stagedEdges' = {}
  /\ stagedFiles' = {}
  /\ UNCHANGED <<specGen, livePresent, specNodes, specEdges, specFiles,
                 serverGen, serverNodes, serverMarks,
                 clientGen, clientNodes, clientEdges, clientMarks, pendingMarks, manualPos>>

\* Client reconciles against the latest atomically published spec (e.g. on artifact:updated or load)
ClientReconcile ==
  /\ clientGen < specGen
  /\ clientGen' = specGen
  /\ clientNodes' = specNodes
  /\ clientEdges' = { e \in specEdges : e[1] \in specNodes /\ e[2] \in specNodes }
  /\ UNCHANGED <<specGen, livePresent, specNodes, specEdges, specFiles,
                 lockOwner, stagedNodes, stagedEdges, stagedFiles,
                 serverGen, serverNodes, serverMarks,
                 clientMarks, pendingMarks, manualPos>>

\* Human adds a mark on a client node (including one added in a newer specGen not yet seen by server)
ClientAddMark(n) ==
  /\ n \in clientNodes
  /\ n \notin clientMarks
  /\ clientMarks' = clientMarks \cup {n}
  /\ pendingMarks' = pendingMarks \cup {n}
  /\ UNCHANGED <<specGen, livePresent, specNodes, specEdges, specFiles,
                 lockOwner, stagedNodes, stagedEdges, stagedFiles,
                 serverGen, serverNodes, serverMarks,
                 clientGen, clientNodes, clientEdges, manualPos>>

\* Server receives a pending mark op: MUST reconcile latest spec BEFORE applying op,
\* so new nodes are present and ACK never rewinds client or drops marks!
ServerApplyPendingMark(n) ==
  /\ n \in pendingMarks
  /\ serverGen' = specGen
  /\ serverNodes' = specNodes
  /\ serverMarks' = serverMarks \cup {n}
  /\ pendingMarks' = pendingMarks \ {n}
  \* ACK syncs client with reconciled server board (monotonic, never rewinds clientGen or drops marks)
  /\ clientGen' = IF specGen > clientGen THEN specGen ELSE clientGen
  /\ clientNodes' = IF specGen > clientGen THEN specNodes ELSE clientNodes
  /\ clientEdges' = IF specGen > clientGen THEN specEdges ELSE clientEdges
  /\ clientMarks' = clientMarks \cup serverMarks \cup {n}
  /\ UNCHANGED <<specGen, livePresent, specNodes, specEdges, specFiles,
                 lockOwner, stagedNodes, stagedEdges, stagedFiles, manualPos>>

\* Human manually drags a card to a custom canvas position
MoveCard(n) ==
  /\ n \in clientNodes
  /\ n \notin manualPos
  /\ manualPos' = manualPos \cup {n}
  /\ UNCHANGED <<specGen, livePresent, specNodes, specEdges, specFiles,
                 lockOwner, stagedNodes, stagedEdges, stagedFiles,
                 serverGen, serverNodes, serverMarks,
                 clientGen, clientNodes, clientEdges, clientMarks, pendingMarks>>

Next ==
  \/ \E w \in Writers : AcquireLock(w)
  \/ \E w \in Writers : AbortPublish(w)
  \/ \E w \in Writers :
       \E ns \in SUBSET Nodes :
         \E es \in SUBSET { e \in AllEdges : e[1] \in ns /\ e[2] \in ns } :
           CommitPublish(w, ns, es)
  \/ ClientReconcile
  \/ \E n \in Nodes : ClientAddMark(n) \/ ServerApplyPendingMark(n) \/ MoveCard(n)

Spec ==
  /\ Init
  /\ [][Next]_vars
  /\ WF_vars(ClientReconcile)
  /\ \A n \in Nodes : WF_vars(ServerApplyPendingMark(n))

TypeOK ==
  /\ specGen \in 0..MaxGen
  /\ serverGen \in 0..specGen
  /\ clientGen \in 0..specGen
  /\ livePresent \in BOOLEAN
  /\ lockOwner \in Writers \cup {"none"}
  /\ specNodes \subseteq Nodes
  /\ serverNodes \subseteq Nodes
  /\ clientNodes \subseteq Nodes
  /\ specFiles \subseteq Writers
  /\ serverMarks \subseteq Nodes
  /\ clientMarks \subseteq Nodes
  /\ pendingMarks \subseteq Nodes
  /\ manualPos \subseteq Nodes

\* Invariant 1: Every edge in both published spec and client board connects two distinct existing nodes
ValidEdgesOnly ==
  /\ \A e \in specEdges : e[1] \in specNodes /\ e[2] \in specNodes /\ e[1] # e[2]
  /\ \A e \in clientEdges : e[1] \in clientNodes /\ e[2] \in clientNodes /\ e[1] # e[2]

\* Invariant 2: Once published, the live artifact never disappears during an update (zero 404 window)
NoZeroWindow ==
  specGen > 0 => livePresent = TRUE

\* Invariant 3: Pointer visibility is always monotonic and bounded by specGen
AtomicVisibility ==
  /\ serverGen <= specGen
  /\ clientGen <= specGen

\* Temporal 1: Concurrent merge writers never lose previously committed files
NoLostMergedFiles ==
  [][ \A f \in specFiles : f \in specFiles' ]_vars

\* Temporal 2: Server ACK never rewinds client or server generation
NoRewindOnSave ==
  [][ serverGen' >= serverGen /\ clientGen' >= clientGen ]_vars

\* Temporal 3: Human marks and manual positions are monotonically preserved across Agent spec updates & server ACKs
MarksPreserved ==
  [][ (\A n \in clientMarks : n \in clientMarks') /\ (\A n \in serverMarks : n \in serverMarks') ]_vars

ManualPositionsPreserved ==
  [][ \A n \in manualPos : n \in manualPos' ]_vars

\* Liveness: Every committed spec eventually reconciles onto the client board, and pending marks commit on server
EventualSync ==
  /\ (clientGen < specGen) ~> (clientGen = specGen)
  /\ \A n \in Nodes : (n \in pendingMarks) ~> (n \in serverMarks)

=============================================================================
