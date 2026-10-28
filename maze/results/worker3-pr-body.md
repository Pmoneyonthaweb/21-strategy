## Result

The stage-wise absolute-tail diagnostic found a repeatable positive residual—complete B-policy return minus B's model estimate—in the three predeclared bands. The 16-game cluster means were +715.6 early, +668.0 middle and +638.6 late at K64; independent K128 means were +722.5, +645.0 and +611.7. Every adjusted 98.33% cluster-bootstrap interval excluded zero, and all three met the predeclared ≥100-point same-sign gate. This is evidence that B underestimates absolute remaining score relative to its 800-node continuation policy on these conditional held-out states. It is not an optimal-play oracle, action-ranking result, or game-score gain.

## Frozen design and artifact references

- New branch `research/freebuff-maze-worker-3` from `research/maze-loop-automation` at `d57c3bb6078efe1b3ee48f0d48e01f31934a042f`.
- Plan committed before outcome generation (`c26022d`): `maze/scripts/WORKER-3-PLAN.md`.
- B unchanged: `maze-lin-v1c`, source hash `9c3cfc932472a8b2ce5b3c8032b13457d8adf7324ea603a27ee5f1397061a50a`; rules `r130489e2`.
- Candidate games fixed to `200007 + 10*j`, j=0…63, with fixed source card indices 8 / 24 / 35 and remaining bands early 36–51 / middle 20–35 / late 13–19. First 16 eligible source games per band; selected without reference outcomes. Source policy B 800-node π_c; model estimate is `modelFuture(B, state)`.
- Paired return streams from visible counts: K64 seed salt `0x4d415a31`; independent K128 salt `0x4d415a32`; base rollout seed 6100001. All 16 states per stage completed in both streams (9,216 continuations); 506,231ms compute, under 20m cap.
- Manifest `maze/results/worker3/manifest.json`, summary `maze/results/worker3/summary.json`, report `maze/results/worker3/REPORT.md`, and all raw screen/recheck checkpoints are included. The summary verifier checks raw residuals, checkpoint identities and seeds, and reproduces adjusted cluster bootstrap intervals. Provenance caveat: the frozen manifest's summarizer hash and the recorded plan hash do not match the final included versions; the report documents both, plus that a fresh strict resume is not verified. This does not alter the saved raw returns, estimates or summary calculations. No fitting/training, hosted-engine edits, H12, game-score benchmark, PR #10 range use, merge or deployment.

B is still unchanged. The positive result supports only a separate, predeclared follow-up on whether a conservative calibration correction survives new held-out states and fresh-deck evaluation; it does not justify claiming or shipping a score improvement.
