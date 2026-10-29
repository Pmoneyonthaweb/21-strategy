# Statistical validation

## Fixed design

An experiment freezes candidate, parent, source commit, method, hypothesis, dataset ID, seed generator/seed, sample size, identity, rules and alpha before running. Each deck yields a baseline/candidate pair on identical ranks. No adaptive stopping within an experiment, no interim promotion. Any worker failure is recorded; only incomplete paired units are recomputed after explicit restart.

Screening → development winner (positive point estimate; **selection only**) → independent validation (CI lower > practical threshold) → separate live-latency gate (p95 ≤78ms, max ≤150ms, source-backed windows-v3 contract) → fresh fixed final → research champion → manual production review. No production deployment path.

Final is reserved for a frozen candidate, retired on first dispatch and never assigned to another candidate. API/export seals unfinished final outcomes. Owner can inspect local SQLite, so sealed means controller policy rather than encryption/OS access isolation. Final statistics do not feed parameter generation. Failed final candidates do not get sample extension. Restart uses exactly the same frozen incomplete experiment, not a second attempt.

## Inference

Paired differences, 10000 deterministic bootstrap resamples, percentile interval. Reports n, mean/median/sample SD, percentiles/min/max/histogram, worst decile, below-6000 share, CI, alpha/confidence, effect size, standard error, paired wins/losses/ties. Each arm records per-decision times, score components, forced/avoidable busts, perfect status, holds, replay and cost.

Minimum practical mean gain defaults 20 points. No statistical promotion with n<30, even a constant positive tiny sample. CI crossing zero = INCONCLUSIVE. Entirely negative interval = REJECTED_WEAKER. Safety or latency failure blocks promotion. Candidate P10 must not fall >100 points; observed below-6000 increase ≤0.5 percentage points. **Tail guardrails currently use point estimates, not uncertainty bounds: this is a conservative release limitation and needs hardened independent-tail inference before production review.** No validated champion has been produced in this session. Automatic assignment is deliberately locked: a final candidate passing current gates becomes MANUAL_RESEARCH_REVIEW_REQUIRED, not champion, until uncertainty-aware tail/Perfect criteria, alpha-resolution safeguards and representative live checks are complete.

Final attempt k spends alpha=0.05/[k(k+1)]; total allocation over infinite attempts ≤0.05 (union bound). Normal confidence intervals and low bootstrap resolution are limitations at extremely small alpha; retire/stop additional promotion attempts before required tail quantiles cannot be resolved. Reused screening observations are explicitly selection-biased; they are never final confirmation.

## Historical evidence

Archived 5000-game C-minus-B score CSV independently recalculated: mean +24.0, bootstrap 95% CI approximately [-2.211,+49.670] using lab RNG seed 20261006. Historical published interval [-1.84025,+50.2005] uses a different bootstrap stream. Both cross zero; **INCONCLUSIVE**, not proof of C superiority. This reanalysis is not a new simulation and is not pooled with new decks.

## Outstanding

Exact overlap checks against every historical deck, uncertainty-aware downside/Perfect guardrails, rare-event bootstrap resolution control, exact seeded historical 1000/5000-game simulator reruns and two-machine replay comparison remain incomplete. Sequential repeated look safeguards prohibit early promotion; no statistical claim that tiny engineering smoke samples establish strength.
