# Recovery and independent operation

## Pause, stop, shutdown

`node lab/manage.mjs pause` or `stop` prevents new dispatch and lets in-flight pair/training tasks finish; each completed pair is committed. Stop reaches STOPPED after drain. Resume continues missing indices with a new configured session-duration window. `cancel` stops current game experiments and retains committed pairs. `shutdown` closes the owned backend, requeues incomplete work and takes a consistent backup. Auto-resume is opt-in and off in bounded presets.

`manage launch` starts a detached controller with stdin detached and log files under the selected data directory. It does not depend on a browser or AI session. Closing a browser has no stop signal. Closing Freebuff may terminate its own preview process; use a separately launched terminal/CLI for reliable independence. The native wrapper kills its owned backend and relies on recovery; that differs from detached mode. Sleep/resume clock gaps are logged; no computation occurs while asleep. No OS power settings or keep-awake mechanism are changed.

## Single-controller lease

Before opening/recovering the database, the controller atomically creates `controller.lock`, with host/PID/random owner token and heartbeat. A second live controller is refused. A demonstrably dead local PID can be reclaimed with serialized rename. Live/reused PID, foreign host, incomplete/corrupt owner or abandoned reclaim lock fails closed for manual review. This handles PID reuse conservatively (it may block legitimate recovery rather than steal a lock). Local filesystem only, not a network/distributed lock or hostile-owner sandbox. Do not delete a lock while its process may be alive.

## Frozen restart

SQLite WAL + synchronous FULL, primary key (experiment,index), and one transaction per pair retain exactly-once committed pairs. A partial in-memory pair reruns as a whole. On open, interrupted experiments/training requeue. Crash after the final pair but before classification is recovered by classifying the full existing sample, not adding data. Frozen candidate/comparator/evaluator/build fingerprints and deck hash must agree before dispatch/checkpoint. Older build/protocol work is retained but refused for silent resume; export it and review, or run it with its original version. **Never edit stored identities to bypass the check.**

Transient game failures retry at most twice, then QUARANTINED. Scorer/replay/identity errors pause as FAILED; resource pressure becomes RESOURCE_LIMITED. Failed/cancelled experiment Restart retains its plan/dataset/count. Quarantine requires investigation. Training worker termination requeues the same plan with bounded retries; changed evaluator training becomes REVIEW_REQUIRED. No partial weights replace a completed artifact.

## Migration and backup

v1→v2 takes a consistent `VACUUM INTO pre-v2-<time>.sqlite` before schema change. Newer unknown schemas refuse downgrade. Current tables include content registry and training metadata. Constructor failures release the lease.

`node lab/manage.mjs backup` uses SQLite's backup API (not a copied live WAL database), verifies the temporary database, then replaces rolling `backup.sqlite`. Concurrent requests share one in-progress backup. Automatic startup/15-minute/shutdown backups do not replace an independently stored off-disk archive. Backups and evidence count toward the resource storage cap; no raw champion evidence is automatically removed.

Restore only with all writers stopped:

1. Shutdown the backend and confirm its PID exited.
2. Keep existing `research.sqlite`, WAL and SHM together under a different name/directory; do not discard them.
3. Verify the reviewed backup with SQLite integrity checks, then copy it as `research.sqlite` in a **new** data directory.
4. Launch with that `LAB_DATA_DIR`, inspect status and frozen identities, then Resume explicitly.

Exports include frozen manifests, paired traces except sealed incomplete finals, global allowance and completed training content, enabling a later review even if artifact paths are machine-specific. Exported candidate is a review artifact, not a production install.

## Executed and unverified

`node lab/operations.mjs` uses isolated data and a separate port. Executed checks: actual second-controller refusal; real SIGKILL/restart with retained pair; dead-PID lock recovery; opt-in resume remains off; HTTP controls/security; backup independently opened and integrity checked; actual interrupted training requeued identical payload. `upgrade faults` injects allocation/replay failures and a synthetic storage counter; it does not exhaust real RAM/disk. Focused checks inject transactional ENOSPC and verify rollback.

Power loss, OS reboot, actual OOM/disk full, Windows native lifecycle and one-hour/overnight soak remain unverified. The bounded recovery test is not evidence of long unattended reliability.
