# Research methods — current implementation

Runtime accepts supported declarative model/search configurations only, never arbitrary uploaded code or source rewriting. All families use repository scoring and no-avoidable-bust safety. Optional AI is absent from the critical path; no paid inference.

| Family | Actual behavior | Limits |
|---|---|---|
| Random | bounded seeded leaf-knob proposals | 20% portfolio proposal floor, not fixed CPU share |
| `bayesian` | Gaussian-kernel noisy-fitness surrogate over 48 proposals + UCB heuristic | **not** a Bayesian posterior, GP or Optuna; legacy API label |
| Evolutionary | top-8 conservative development population, crossover/mutation | no guarantee of improvement |
| Coordinate | one bounded knob around conservative development best | apparent inactivity checked on probes |
| Search | existing node-budget/endgame range/reduction variants | a changed budget is not an equal-compute strength claim |
| Weights | one-feature cross-phase perturbation | parameter search, **not retraining** |
| Training | complete development trajectory collection, independent continuation targets, grouped holdout, residual ridge QR, saved weights/report/data, full-budget screen | noisy policy-conditional safe-greedy labels; not optimal values, TD or RL |
| TD/RL | campaign mode refused | not implemented |

## Actual learning

20 complete source-deck trajectories per scheduler iteration; 50/50 frozen-reference/parent greedy behavior with bounded safe exploration on a subset. Reference data remain in each iteration. The behavior is the declared **greedy projection of the frozen source models**, not the full search policy; do not label these trajectories as production-search trajectories.

Post-action chance states retain counts/board/streak/holds/score plus feature/policy/group/stream lineage. Independent Fisher–Yates shuffles of the observation's remaining multiset generate two continuations per state under a frozen safe greedy reference. Target = future incremental score, no discount, terminal Perfect included. Realized labels have sampling variance; no real test suffix is used. Every source trajectory is independently replay checked.

Whole source decks split 80/20 by deterministic group assignment; neighboring states never split randomly. Fit residuals to parent future values using standardized active columns and Givens QR with ridge pseudo-observations, unpenalized intercept and constant-column handling. Scaling/intercept fold into raw feature weights; preprocessing remains in the report. Six phases retain parent weights where training support is insufficient. NaN/infinite/unreasonable weights fail validation. Parent playing-strength validation metadata is removed from new artifacts.

Reports include holdout bias/MAE/RMSE, parent RMSE, phase/holds/streak/score slices and up to eight noisy action-ranking probes with common random numbers across actions. Lower prediction error is not proof of a stronger policy. Full-budget paired deck evaluation is mandatory before larger development. Scheduler caps iterations 0–10 (default 2), queues training after every three screening observations, and only uses positive-development trained parents for subsequent mixtures. A positive tiny screen can select a parent but never validate it.

## Scheduler and cheap checks

Effective model/search/rules hashes prevent exact and default-equivalent duplicates within a campaign. Candidate metadata names do not create novel behavior. A fixed development probe set uses the same states for reference/challenger, depth 2 / 1000 nodes / endgame disabled. Sixteen or fewer sampled action decisions form a signature. Zero changes skips the expensive screen except every fifth proposal is audited. This is explicitly **low-fidelity apparent inactivity**, not global equivalence. Full trajectory agreement after full-game screening is also diagnostic, not a same-state equivalence proof.

Portfolio: deterministic 20% random proposal floor; then under-sampled families; then positive (mean minus SE) development gain per completed task CPU plus diminishing-return exploration bonus. Missing CPU uses a conservative placeholder. This is a heuristic, not a full multi-armed-bandit probability model or exact CPU-time share allocator. Persistent proposal records/backlog link mechanism, action changes, evidence and next stage. Stagnation/exhaustion preserves B and pauses/diversifies supported regions; there is no guarantee of continual improvement.

Stages: probes → screen → larger development → frozen validation → isolated latency → eligible untouched final. Full replay remains on every evaluated game. No sampled-replay throughput shortcut. Completion/follow-on enqueue is atomic. Transient workers retry twice, repeated failures quarantine, integrity discrepancies pause. Training serializes against evaluation; latency drains all active evaluation and only dispatches one task.

## Next evidence-led work

Evaluate whether the low-budget action filter misses full-budget changes using its audit records; the relationship is not established by smoke tests. Expand data/labels only after pilot diagnostics. No new nonlinear, TD/RL, WASM or GPU system is justified by the current evidence. Historical failed tail-offset/depth ideas should not be repeated without a changed mechanism and fresh development protocol. Historical confirmation outcomes are never fed into the scheduler.
