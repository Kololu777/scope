--------------------------- MODULE PlaywrightEngine ---------------------------
\* Formal specification of Scope's Playwright integration architecture:
\*   1. On-demand Playwright Worker lifecycle (Stopped -> Starting -> Idle <-> Busy -> Crashed)
\*      with bounded page concurrency (<= MaxPages) and automatic idle shutdown
\*   2. Crash safety: Chromium crashes fail active jobs cleanly without leaking page slots
\*   3. Atomic Universal Snapshot persistence (temp file + rename): readers never see partial writes
\*   4. Before/After verification loop & MCP verify_export:
\*      - Frozen Before evidence is immutable once exported
\*      - Verification revisions are strictly monotonic (stale jobs cannot regress verifiedRev)
\*      - Reopening/re-verifying never corrupts status or Before evidence
\*
\* Adversarial behaviors modeled:
\*   - Arbitrary worker crashes during Starting, Idle, or mid-job Busy (up to MaxCrashes)
\*   - Out-of-order completion of concurrent/queued verification jobs (stale rev arrives late)
\*   - User cancellation of queued jobs
\*   - Idle shutdown racing with new job submissions
EXTENDS Naturals, FiniteSets

CONSTANTS
  Jobs,        \* Finite set of job IDs, e.g. {j1, j2}
  MaxPages,    \* Maximum concurrent Playwright pages, e.g. 1
  MaxCrashes   \* Bounded fault injection for liveness checks, e.g. 1

VARIABLES
  \* --- Playwright worker state ---
  workerState,    \* "Stopped" | "Starting" | "Idle" | "Busy" | "Crashed"
  activePages,    \* Nat in 0..MaxPages
  crashCount,     \* Nat in 0..MaxCrashes

  \* --- Job queue & execution state ---
  jobState,       \* [Jobs -> {"Init", "Queued", "Running", "Done", "Failed", "Cancelled"}]
  jobKind,        \* [Jobs -> {"None", "Capture", "Snapshot", "Verify"}]
  jobRev,         \* [Jobs -> 0..Cardinality(Jobs)] (revision tag for Verify/Snapshot jobs)

  \* --- Universal Snapshot atomic storage ---
  snapRev,        \* Monotonic snapshot write counter
  snapVisibleRev, \* Last atomically committed snapshot visible to UI readers
  snapStagingRev, \* Temp file version currently being written (0 if none)

  \* --- Export & Before/After verification state ---
  exportStatus,   \* "None" | "Sent" | "Doing" | "Done"
  beforeHash,     \* 0 before export, 1 once frozen (immutable thereafter)
  verifyRev,      \* Monotonic verification request counter
  verifiedRev     \* Revision of the latest accepted After verification artifact

vars == <<
  workerState, activePages, crashCount,
  jobState, jobKind, jobRev,
  snapRev, snapVisibleRev, snapStagingRev,
  exportStatus, beforeHash, verifyRev, verifiedRev
>>

MaxRev == Cardinality(Jobs)

RunningJobs == {j \in Jobs : jobState[j] = "Running"}
QueuedJobs  == {j \in Jobs : jobState[j] = "Queued"}
PendingJobs == {j \in Jobs : jobState[j] \in {"Queued", "Running"}}

Init ==
  /\ workerState = "Stopped"
  /\ activePages = 0
  /\ crashCount = 0
  /\ jobState = [j \in Jobs |-> "Init"]
  /\ jobKind = [j \in Jobs |-> "None"]
  /\ jobRev = [j \in Jobs |-> 0]
  /\ snapRev = 0
  /\ snapVisibleRev = 0
  /\ snapStagingRev = 0
  /\ exportStatus = "None"
  /\ beforeHash = 0
  /\ verifyRev = 0
  /\ verifiedRev = 0

\* ---------------- Export lifecycle ----------------

\* 1. User exports a review board to MCP/handoff; Before evidence is frozen permanently.
CreateExport ==
  /\ exportStatus = "None"
  /\ exportStatus' = "Sent"
  /\ beforeHash' = 1
  /\ UNCHANGED <<workerState, activePages, crashCount, jobState, jobKind, jobRev,
                 snapRev, snapVisibleRev, snapStagingRev, verifyRev, verifiedRev>>

\* 2. Agent picks up export (get_export with autoMarkDoing).
AgentMarkDoing ==
  /\ exportStatus = "Sent"
  /\ exportStatus' = "Doing"
  /\ UNCHANGED <<workerState, activePages, crashCount, jobState, jobKind, jobRev,
                 snapRev, snapVisibleRev, snapStagingRev, beforeHash, verifyRev, verifiedRev>>

\* 3. Agent reports completion (report_feedback_status status="done").
AgentMarkDone ==
  /\ exportStatus \in {"Sent", "Doing"}
  /\ exportStatus' = "Done"
  /\ UNCHANGED <<workerState, activePages, crashCount, jobState, jobKind, jobRev,
                 snapRev, snapVisibleRev, snapStagingRev, beforeHash, verifyRev, verifiedRev>>

\* 4. User reopens a completed export (e.g. after inspecting Before/After diff).
UserReopenExport ==
  /\ exportStatus = "Done"
  /\ exportStatus' = "Doing"
  /\ UNCHANGED <<workerState, activePages, crashCount, jobState, jobKind, jobRev,
                 snapRev, snapVisibleRev, snapStagingRev, beforeHash, verifyRev, verifiedRev>>

\* ---------------- Job submission & cancellation ----------------

\* 5a. Submit a regular Capture/Matrix/Crawl job.
SubmitCaptureJob(j) ==
  /\ jobState[j] = "Init"
  /\ jobState' = [jobState EXCEPT ![j] = "Queued"]
  /\ jobKind' = [jobKind EXCEPT ![j] = "Capture"]
  /\ jobRev' = [jobRev EXCEPT ![j] = 0]
  /\ UNCHANGED <<workerState, activePages, crashCount, snapRev, snapVisibleRev, snapStagingRev,
                 exportStatus, beforeHash, verifyRev, verifiedRev>>

\* 5b. Submit a Universal Snapshot job (writes to temp file, commits atomically).
SubmitSnapshotJob(j) ==
  /\ jobState[j] = "Init"
  /\ snapRev < MaxRev
  /\ jobState' = [jobState EXCEPT ![j] = "Queued"]
  /\ jobKind' = [jobKind EXCEPT ![j] = "Snapshot"]
  /\ jobRev' = [jobRev EXCEPT ![j] = snapRev + 1]
  /\ snapRev' = snapRev + 1
  /\ UNCHANGED <<workerState, activePages, crashCount, snapVisibleRev, snapStagingRev,
                 exportStatus, beforeHash, verifyRev, verifiedRev>>

\* 5c. Submit a Before/After verification job (triggered by Agent verify_export or Done hook).
SubmitVerifyJob(j) ==
  /\ jobState[j] = "Init"
  /\ exportStatus \in {"Sent", "Doing", "Done"}
  /\ verifyRev < MaxRev
  /\ jobState' = [jobState EXCEPT ![j] = "Queued"]
  /\ jobKind' = [jobKind EXCEPT ![j] = "Verify"]
  /\ jobRev' = [jobRev EXCEPT ![j] = verifyRev + 1]
  /\ verifyRev' = verifyRev + 1
  /\ UNCHANGED <<workerState, activePages, crashCount, snapRev, snapVisibleRev, snapStagingRev,
                 exportStatus, beforeHash, verifiedRev>>

\* 6. Cancel a job before it starts running.
CancelQueuedJob(j) ==
  /\ jobState[j] = "Queued"
  /\ jobState' = [jobState EXCEPT ![j] = "Cancelled"]
  /\ UNCHANGED <<workerState, activePages, crashCount, jobKind, jobRev,
                 snapRev, snapVisibleRev, snapStagingRev,
                 exportStatus, beforeHash, verifyRev, verifiedRev>>

\* ---------------- Worker lifecycle & job execution ----------------

\* 7. On-demand launch: worker boots only when at least one job is queued.
WorkerStart ==
  /\ workerState = "Stopped"
  /\ QueuedJobs # {}
  /\ workerState' = "Starting"
  /\ UNCHANGED <<activePages, crashCount, jobState, jobKind, jobRev,
                 snapRev, snapVisibleRev, snapStagingRev,
                 exportStatus, beforeHash, verifyRev, verifiedRev>>

\* 8. Browser launch finishes and worker becomes Idle (ready to accept pages).
WorkerReady ==
  /\ workerState = "Starting"
  /\ workerState' = "Idle"
  /\ UNCHANGED <<activePages, crashCount, jobState, jobKind, jobRev,
                 snapRev, snapVisibleRev, snapStagingRev,
                 exportStatus, beforeHash, verifyRev, verifiedRev>>

\* 9. Worker picks any queued job (models non-deterministic scheduling / out-of-order execution)
\*    while respecting activePages < MaxPages.
WorkerStartJob(j) ==
  /\ workerState \in {"Idle", "Busy"}
  /\ activePages < MaxPages
  /\ jobState[j] = "Queued"
  /\ workerState' = "Busy"
  /\ activePages' = activePages + 1
  /\ jobState' = [jobState EXCEPT ![j] = "Running"]
  /\ snapStagingRev' = IF jobKind[j] = "Snapshot" THEN jobRev[j] ELSE snapStagingRev
  /\ UNCHANGED <<crashCount, jobKind, jobRev, snapRev, snapVisibleRev,
                 exportStatus, beforeHash, verifyRev, verifiedRev>>

\* 10a. Running job completes successfully.
\*      - Snapshot commits atomically only if newer than snapVisibleRev (no stale rollback).
\*      - Verify commits After artifact only if newer than verifiedRev (monotonic).
WorkerCompleteJob(j) ==
  /\ workerState = "Busy"
  /\ jobState[j] = "Running"
  /\ LET nextPages == activePages - 1
     IN /\ activePages' = nextPages
        /\ workerState' = IF nextPages = 0 THEN "Idle" ELSE "Busy"
        /\ jobState' = [jobState EXCEPT ![j] = "Done"]
        /\ snapVisibleRev' =
             IF jobKind[j] = "Snapshot" /\ jobRev[j] > snapVisibleRev
             THEN jobRev[j]
             ELSE snapVisibleRev
        /\ snapStagingRev' = IF jobKind[j] = "Snapshot" THEN 0 ELSE snapStagingRev
        /\ verifiedRev' =
             IF jobKind[j] = "Verify" /\ jobRev[j] > verifiedRev
             THEN jobRev[j]
             ELSE verifiedRev
        /\ UNCHANGED <<crashCount, jobKind, jobRev, snapRev, exportStatus, beforeHash, verifyRev>>

\* 10b. Running job fails cleanly (e.g., navigation timeout / 5xx / invalid URL).
\*      Atomic temp files are discarded; visible snapshot and verifiedRev remain untouched.
WorkerFailJob(j) ==
  /\ workerState = "Busy"
  /\ jobState[j] = "Running"
  /\ LET nextPages == activePages - 1
     IN /\ activePages' = nextPages
        /\ workerState' = IF nextPages = 0 THEN "Idle" ELSE "Busy"
        /\ jobState' = [jobState EXCEPT ![j] = "Failed"]
        /\ snapStagingRev' = IF jobKind[j] = "Snapshot" THEN 0 ELSE snapStagingRev
        /\ UNCHANGED <<crashCount, jobKind, jobRev, snapRev, snapVisibleRev,
                       exportStatus, beforeHash, verifyRev, verifiedRev>>

\* 11. Adversarial Chromium process crash at any active state (up to MaxCrashes).
\*     All currently running jobs fail cleanly, page slots reset to 0, staging discarded.
WorkerCrash ==
  /\ workerState \in {"Starting", "Idle", "Busy"}
  /\ crashCount < MaxCrashes
  /\ workerState' = "Crashed"
  /\ activePages' = 0
  /\ crashCount' = crashCount + 1
  /\ jobState' = [j \in Jobs |-> IF jobState[j] = "Running" THEN "Failed" ELSE jobState[j]]
  /\ snapStagingRev' = 0
  /\ UNCHANGED <<jobKind, jobRev, snapRev, snapVisibleRev,
                 exportStatus, beforeHash, verifyRev, verifiedRev>>

\* 12. Worker supervisor cleans up crashed process handle and returns to Stopped.
WorkerRecover ==
  /\ workerState = "Crashed"
  /\ workerState' = "Stopped"
  /\ UNCHANGED <<activePages, crashCount, jobState, jobKind, jobRev,
                 snapRev, snapVisibleRev, snapStagingRev,
                 exportStatus, beforeHash, verifyRev, verifiedRev>>

\* 13. Idle auto-shutdown: closes Chromium when Idle and no jobs are queued.
WorkerIdleShutdown ==
  /\ workerState = "Idle"
  /\ activePages = 0
  /\ QueuedJobs = {}
  /\ workerState' = "Stopped"
  /\ UNCHANGED <<activePages, crashCount, jobState, jobKind, jobRev,
                 snapRev, snapVisibleRev, snapStagingRev,
                 exportStatus, beforeHash, verifyRev, verifiedRev>>

Next ==
  \/ CreateExport
  \/ AgentMarkDoing
  \/ AgentMarkDone
  \/ UserReopenExport
  \/ (\E j \in Jobs : SubmitCaptureJob(j))
  \/ (\E j \in Jobs : SubmitSnapshotJob(j))
  \/ (\E j \in Jobs : SubmitVerifyJob(j))
  \/ (\E j \in Jobs : CancelQueuedJob(j))
  \/ WorkerStart
  \/ WorkerReady
  \/ (\E j \in Jobs : WorkerStartJob(j))
  \/ (\E j \in Jobs : WorkerCompleteJob(j))
  \/ (\E j \in Jobs : WorkerFailJob(j))
  \/ WorkerCrash
  \/ WorkerRecover
  \/ WorkerIdleShutdown

\* Weak fairness on worker progress, recovery, and idle shutdown (not on crashes/user input).
Fairness ==
  /\ WF_vars(WorkerStart)
  /\ WF_vars(WorkerReady)
  /\ WF_vars(WorkerRecover)
  /\ WF_vars(WorkerIdleShutdown)
  /\ \A j \in Jobs : WF_vars(WorkerStartJob(j))
  /\ \A j \in Jobs : WF_vars(WorkerCompleteJob(j))

Spec == Init /\ [][Next]_vars /\ Fairness

\* ================= SAFETY INVARIANTS =================

TypeOK ==
  /\ workerState \in {"Stopped", "Starting", "Idle", "Busy", "Crashed"}
  /\ activePages \in 0..MaxPages
  /\ crashCount \in 0..MaxCrashes
  /\ jobState \in [Jobs -> {"Init", "Queued", "Running", "Done", "Failed", "Cancelled"}]
  /\ jobKind \in [Jobs -> {"None", "Capture", "Snapshot", "Verify"}]
  /\ jobRev \in [Jobs -> 0..MaxRev]
  /\ snapRev \in 0..MaxRev
  /\ snapVisibleRev \in 0..MaxRev
  /\ snapStagingRev \in 0..MaxRev
  /\ exportStatus \in {"None", "Sent", "Doing", "Done"}
  /\ beforeHash \in {0, 1}
  /\ verifyRev \in 0..MaxRev
  /\ verifiedRev \in 0..MaxRev

\* 1. Page concurrency never exceeds MaxPages and exactly tracks RunningJobs.
BoundedConcurrency ==
  /\ activePages <= MaxPages
  /\ activePages = Cardinality(RunningJobs)

\* 2. Worker state is always consistent with activePages (zero leaked pages on stop/idle/crash).
WorkerPageConsistency ==
  /\ (workerState \in {"Stopped", "Starting", "Idle", "Crashed"}) => (activePages = 0)
  /\ (workerState = "Busy") => (activePages > 0)

\* 3. Frozen Before evidence exists iff an export has been created.
BeforeEvidencePresent ==
  (exportStatus # "None") <=> (beforeHash = 1)

\* 4. Committed verification revision never exceeds issued verification revisions.
VerifyRevBounded ==
  verifiedRev <= verifyRev

\* 5. Atomic snapshot visibility: readers never observe an uncommitted or future revision,
\*    and no staging handle leaks when worker is not Busy.
AtomicSnapshotSafety ==
  /\ snapVisibleRev <= snapRev
  /\ snapStagingRev <= snapRev
  /\ (workerState # "Busy") => (snapStagingRev = 0)

\* ================= ACTION & LIVENESS PROPERTIES =================

\* 6. Once Before evidence is frozen, no action can ever mutate or erase it.
BeforeImmutable ==
  [][beforeHash = 1 => beforeHash' = 1]_vars

\* 7. Accepted After verification revision is monotonically non-decreasing (stale jobs never regress).
VerifiedRevMonotonic ==
  [][verifiedRev' >= verifiedRev]_vars

\* 8. Atomically committed snapshot revision never regresses.
SnapshotRevMonotonic ==
  [][snapVisibleRev' >= snapVisibleRev]_vars

\* 9. Every queued or running job eventually settles to Done, Failed, or Cancelled.
EventualJobSettlement ==
  \A j \in Jobs :
    (jobState[j] \in {"Queued", "Running"}) ~> (jobState[j] \in {"Done", "Failed", "Cancelled"})

\* 10. Whenever the worker is Idle with no pending jobs, it either shuts down to Stopped
\*     or receives new work (never leaks an idle Chromium process forever).
EventualIdleReclaim ==
  (workerState = "Idle" /\ PendingJobs = {}) ~> (workerState = "Stopped" \/ PendingJobs # {})

=============================================================================
