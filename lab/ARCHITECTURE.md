# Architecture

## Isolation

Separate companion under `lab/` on `research/52-autonomous-lab`, rooted at main `991da58654a025204afe3305139e4d71e0b30ef9`. No merge of historical research branches. Production `src/` and `scripts/` are imported read-only, not patched. Three research JSON models are imported with exact source hashes. Runtime never calls GitHub or a paid/local AI service.

## Process boundaries

React static dashboard → loopback HTTP JSON controller → SQLite owner → bounded Node child-process workers → existing compact simulator / engine. Every replay is rescored through the independent immutable UI game engine. Child process IPC carries only typed candidate configurations, seed/index and traces; no shell commands, model-written code or arbitrary file execution. Bundled backend and workers need only Node 24.15+. Node was chosen over Python because the entire validated engine is TypeScript and Node now supplies SQLite directly: avoids an extra interpreter, cross-language serialization and simulator rewrite.

Tauri v2 wrapper bundles static React, Node sidecar and backend. Rust starts sidecar via its documented API without frontend shell capabilities. Native build is not yet verified. Closing the native window terminates its owned backend; detached Windows launch is the independent background mode. Reopening recovers pair checkpoints.

## Storage / scheduling

Single SQLite writer, WAL, synchronous FULL, foreign keys, per-pair transaction and unique (experiment,index). Schema version 1 migration; unknown future schemas refused. Candidate and fixed sample registered before first dispatch. Final datasets retire at first dispatch; retries can only finish the same frozen experiment. Completion and follow-on scheduling form one transaction. The generator sees only screening summaries, not validation/final outcomes.

Each experiment's seeds are a salted SHA-256 domain-separated stream allocation; unique database seed constraint. This is logical holdout separation, not cryptographic access control against the owner: the PC owner can read the database. Existing historical final deck assets are never imported into generation. Collision checks against every historical deck hash are not yet implemented (documented limitation).

Workers reset endgame solver memo between arms/decks, eliminating legacy cross-deck cache/layout dependence. This intentionally differs from historical worker-block memo persistence, so fresh small runs must not be presented as bit-for-bit reruns of old benchmark layouts.

## Resource controls

Configurable child count and V8 heap cap, OS below-normal priority best effort, post-pair RSS sampling, process.availableMemory() pressure guard, disk/statfs and storage cap, ACPI thermal pause when available. macOS free-page count is not an available-memory estimate, so resource checks use Node's availableMemory rather than os.freemem. CPU target controls dispatch and inter-pair duty cycle, not an exact OS quota. No GPU acceleration or guaranteed process RSS limit. Existing workers may finish a paired game after a safety pause. Worker timeout kills an incomplete pair and records failure; committed pairs remain.

## Security

127.0.0.1 bind, exact Host check, JSON-only mutations, Origin allowlist, frontend shell access disabled, per-launch Tauri API token. No production mutation/deployment endpoints. Filesystem writes limited by application code to data/export/build locations; this is not an OS sandbox. Untrusted AI-generated code execution is disabled. No third-party services or credentials.
