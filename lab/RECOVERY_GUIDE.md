# Recovery guide

## Normal pause / stop

Pause stops dispatch, lets current paired games finish, and persists each complete pair. Stop gracefully drains in-flight work and changes controller to STOPPED; it does not erase queued/running experiment progress. Resume continues missing indices. Stop current experiment kills its workers and records CANCELLED; explicit Restart retains its frozen dataset and committed pairs. No secret data is put into logs.

## Crash / power loss

SQLite WAL + synchronous FULL and primary key (experiment,index) protect committed paired units. On launch, RUNNING → QUEUED. A partial in-memory pair is rerun whole; a committed pair is never inserted twice. If the final committed pair existed but result classification was interrupted, controller classifies it on resume without dispatching more games. Completion and follow-on enqueue are atomic. A final retry retains candidate/dataset/budget; it never grants another look on new final decks.

1. Reopen controller or desktop app.
2. Review Logs/Experiments, then Resume (or opt into automatic resume).
3. Failed worker: inspect recorded error, fix environmental issue, Restart the failed experiment, Resume.
4. Resource pause: free disk/reduce workers/increase appropriate budget and Resume. Thermal support can be absent; do not assume temperature is measured.

No historical research files are deleted. Export includes full configuration, datasets, seeds, decisions and traces for completed experiments; incomplete final traces remain sealed by API policy. Owner-level database access is not sandboxed.

## Backups

Consistent SQLite backup API writes `backup.sqlite` at startup/15-minute intervals/shutdown and on manual request. It is a rolling backup, not a versioned archive. Copy it elsewhere while controller is stopped for durable off-disk backup. On integrity-check failure controller refuses startup. Stop all owned backend processes; rename damaged research.sqlite and its WAL/SHM alongside it, then copy reviewed backup.sqlite to research.sqlite. Never restore a database under an active writer. Do not delete a database to fix an error.

## Verification limits

Acceptance checks cover restart after saved pair, duplicate rejection, integrity, pause/drain/resume/stop, queue continuation, backups and exports. The reliability script adds actual child crash and timeout checks. Abrupt OS power loss, actual disk-full/OOM, Windows reboot/startup, multi-week soak and native installer lifecycle must still be tested on the target PC. Do not claim those passed from a logical transaction test.
