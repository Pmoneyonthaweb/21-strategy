# Architecture — 52 Research Lab

Local React dashboard → loopback JSON HTTP → exclusive SQLite/controller owner → bounded Node child-process workers → unchanged TypeScript simulator/search and immutable replay. Production paths are read-only imports. All implementation additions stay under `lab/` on `research/52-autonomous-lab`. No network inference, arbitrary code candidates or paid runtime integration.

## Observation / trust

Private worker holds deck generator seed/order. Policy receives only a fresh/reused copied CompactState: visible board, current rank, observed unseen multiset, holds/lives/streak/score. A deck-independent policy stream cannot reconstruct the private shuffle. Seed/generator identities are recorded in evidence, not supplied as policy arguments. Training labels reshuffle observation-conditioned counts with their own streams. IPC is trusted evaluator work (includes private seed); it is not an adversarial policy sandbox. The computer owner can inspect files. Only supported declarative artifacts/configurations are accepted, not arbitrary executable uploads.

## Reproducibility

Build hashes lab/engine/source/script inputs and embeds a source fingerprint alongside Git commit and dirty flag. Effective candidate hashes normalize parameter ordering/defaults and strip nonbehavior metadata. Frozen experiments include candidate/comparator/evaluator hashes, source/machine, actual deck-content manifest and data role. Changed evaluator builds refuse old work rather than silently changing results. Solver memo resets each arm/deck; existing exact solver uses without-replacement expected continuations, not the known actual suffix. Exact-target objective includes banked-score target distance; budget-truncated root results are not certified exact. Existing engine reductions are reused, not rewritten.

## Storage / lifecycle

SQLite WAL, FULL synchronous, foreign keys; schema v2. v1 migration takes a consistent pre-migration backup. Exclusive local-filesystem lease acquired before DB recovery; live/reused PIDs never stolen. Per-pair unique records, checkpoint validation and completion/follow-on transactions. Interrupted evaluation/training requeue immutable work. Bounded retries/quarantine and integrity/resource pauses preserve evidence. Checked SQLite backup API output atomically replaces rolling backup; exports include paired records, manifests, global confirmation spend and completed training content. No destructive retention policy is enabled.

Current deck registry separates development/validation/latency/final and source training groups; unavailable historical manifests remain explicitly unknown. Global alpha/attempt allowance is database-persistent, not a cross-installation external ledger. Finals retire at first dispatch and APIs seal partial outcomes; manual owner DB access is not blocked.

## Learning / scheduling

Supported random/surrogate/evolutionary/coordinate/search/weight families plus actual residual ridge QR training. Whole-deck holdouts, noisy frozen safe-greedy continuation targets, consistent future-incremental semantics, folded preprocessing, full artifacts and full-game screens. Development probes filter apparent action inactivity with audit floor. Portfolio uses exploration plus development gain/completed CPU heuristic. Training and latency do not contend with evaluation. Frozen B remains champion unless a separate later reviewed decision changes it; auto promotion is locked.

## Resources / operating modes

Balanced/Maximum/Custom settings are backend-enforced dispatch controls; defaults/presets are visible. M1 Balanced 1 worker, Maximum 2; 30-minute session caps and auto-resume off. CPU preference is duty-cycle/best-effort, not an OS hard quota. Per-child V8 heap limits are not hard RSS limits. Controller plus children RSS and available memory/disk are sampled; resource breaches stop new dispatch while active work drains. POSIX owned-child `ps` plus cooperative cumulative CPU includes startup and in-flight work, but the unsampled exit tail remains missing. Windows has only cooperative samples and is unverified. Full process-tree CPU is a labeled lower bound, never wall-time×workers. Temperature is unavailable without a verified CPU-die provider.

Lease/controller/worker heartbeats, last pair, queue ETA, training/evidence backlog, latency by phase and bounded exact-memo footprint are exposed. The fixed solver memo is 32 MiB in the measured configuration; auxiliary partitions/hit/eviction telemetry is not claimed complete.

`manage launch` is detached and independent of the browser/AI session; Freebuff preview and Tauri-owned servers have different lifecycles. Sleep stops computation; clock gaps log interruption. Windows fallback remains documented, not executed. Native packaging and production deployment are outside current readiness.

## HTTP security

Loopback bind, exact Host, Origin allowlist, JSON-only mutations, bounded request bodies, optional launch token and no-store JSON. No shell/production-deploy route. Backups/exports are local files. This is local application discipline, not an OS sandbox or hostile-owner protection.
