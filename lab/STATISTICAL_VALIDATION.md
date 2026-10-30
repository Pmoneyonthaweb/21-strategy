# Statistical validation — October 30 upgrade

## Frozen design and roles

Mean full-game score is the only implemented primary objective. A campaign freezes comparator, practical gain (default 20), sample counts, method, confirmation/training allowances, policy version, evaluator/build-source fingerprint and resource settings at creation. Supported runtime resource changes are visible and recorded; dispatch manifests record the actual machine. Do not interpret time-limited live results as deterministic across machines. Changed evaluator builds refuse frozen work; do not patch a stored hash to force continuation.

Development stages: action probes → screening → larger development → validation → isolated live latency → eligible final. Positive screening means **DEVELOPMENT_WINNER / selection only**, including tiny samples; never established superiority. Candidate proposals and iteration parents use screening only, not validation/final outcomes. A revised candidate informed by held-out results needs fresh held-out data. No automatic source rewriting.

Dataset allocation stores actual shuffled-rank deck-content hashes, seed/generator, role, rules, candidate/comparator/evaluator identities. Content reuse within the current registry is refused. Training source groups are registered before the resulting candidate is screened. Historical manifests are not complete, so **historical independence remains unverified**; distinct seeds alone are not proof. Confirmation retires on first dispatch. Restart can finish only missing pairs for the same frozen experiment; committed rows are unique and cannot be discarded/recounted by normal APIs. Unfinished final outcomes are sealed by API policy, not encrypted from the owner.

## Development inference

Fixed-sample paired percentile bootstrap (10,000 resamples, separate deterministic resampling stream). Report n, SD/SE, mean difference and interval; never promote from interim looks. N<30, unresolved bootstrap tail resolution (`resamples * alpha / 2 < 20`) and nonnegative degenerate samples remain inconclusive. Development bootstrap is descriptive/selection inference, not an anytime-valid or finite-sample coverage guarantee. Tail point diagnostics at development stages are filters, not confirmatory uncertainty bounds.

## Persistent confirmation allowance

Across campaigns in one database, attempt k spends `0.05/[k(k+1)]`. At most **three global attempts**, and each campaign has a frozen allowance 0–3. Spending is transactional at registration and is never refunded on cancel/restart. An additional dataset, campaign or restart does not reset the counter. The default conservative CLI campaign allows **zero** final attempts; development continues when final permission is exhausted. Copying/deleting databases manually is outside this owner-trust enforcement; separate installations do not provide a global external alpha ledger.

Final fixed-sample tests allocate alpha/3 to each required constraint:

1. Mean score gain: one-sided Hoeffding lower bound for paired differences in [-100000,+100000] must exceed practical gain. 100000 is a loose rule-audited score bound (at most 26 two-or-more-card clears plus Perfect). Out-of-range scores pause evaluation.
2. Perfect non-inferiority: candidate-minus-reference Perfect probability lower bound >= -0.01.
3. Lower-tail guard: candidate-minus-reference probability of score <6000 upper bound <= +0.005.

Paired binary bounds count discordant outcomes. They deliberately discard uncertain benefits rather than treating observed ties as certainty. Zero adverse events uses exact one-sided binomial upper bound `1-alpha^(1/N)`; otherwise Hoeffding. Suballocation/union bounds protect the required constraints under independent identically generated deck pairs and fixed plans. This does **not** implement a P10 quantile uncertainty gate: the predeclared lower-tail guard is a threshold-event risk. P10/worst-decile are diagnostics.

The finite mean bound is deliberately very conservative and often impractical. The development normal sample-size estimate is explicitly an approximation, unreliable for tiny/zero-variance pilots, and does not certify feasibility for the finite final gates. No Gaussian shortcut or repeated-bootstrap stopping replaces the final rule. Tiny/degenerate samples cannot authorize final acceptance.

**Automatic assignment remains locked.** Even all implemented final constraints passing yields `MANUAL_RESEARCH_REVIEW_REQUIRED`. No production promotion endpoint. Meaningful coverage/rejection tests, realistic power, historical independence, representative target-machine latency and long-run reliability still require work. The 100-trial deterministic null sanity check reported no false promotions; that is not broad statistical calibration or proof of useful power.

## Historical evidence remains separate

B/C historical 5000-deck paired means: 8858.19 / 8882.19, +24, recorded interval crossing zero. Previous lab reanalysis also crossed zero. Not a new simulation, not pooled with current lab data. D remains an unconfirmed finalist; old final5 stays sealed and untouched. Two-deck new screens and two-deck anchors are engineering checks only.
