# Research methods

Common interface: propose(method,parent,sequence,screening observations,seed) → immutable candidate; identity validates model/rules/search bounds. No unrestricted model code, subprocess command or production write is accepted. Conservative fitness is screening mean minus standard error.

| Method | Implemented behavior | Limitations |
|---|---|---|
| Random | seeded bounded leaf-parameter draws | simple reproducible control |
| Model-based (`bayesian`) | Gaussian-kernel noisy fitness surrogate + exploration UCB; picks among 48 proposals | lightweight sequential surrogate, not a full Bayesian posterior, GP or Optuna; name retained in API but UI/docs disclose approximation |
| Evolutionary | top-8 conservative population, crossover, bounded mutation | persistent population reconstructed from screening results; no proven improvement |
| Coordinate | one parameter perturbation around conservative best | policy/leaf scaling, not game score changes |
| Search | 4000/16000 node budgets, 11/13-card endgame and existing exact reductions | uses existing verified algorithms; no new MCTS invented |
| Weights | bounded one-feature cross-phase weight perturbation | parameter search, **not** supervised value retraining |
| TD/RL | explicitly disabled for campaigns | not implemented; deterministic perturbation is not called RL training |

Portfolio cycles methods and retains diversity through candidate identity checks; stagnation (8 nonpositive screens) is logged and regions/methods rotate. New experiments have fresh datasets. Independent campaigns share bounded workers. Screening positive results get a larger independent validation budget; obvious losers/inconclusive results are archived rather than promoted. No inference at interim looks.

Existing historical research opportunities inspected: policy-conditional bias, luck control variate, truncated labels, label precision, root reranker, model capacity, exact endgame speed. Latest independent-close study at 6d3c9dd rejected its candidate after -45.8 [-131.7,+36.3] on 120 paired development games. worker-1 K64 screen inconclusive; worker-4 tail correction failed; worker-5 budget/allocation did not bind B's move choice. These findings argue against blindly adding depth or treating policy-dependent targets as optimal values.

Retraining can later reuse archived maze label generators only in separately registered training partitions. Historical windows-v3 final5 remains incomplete and sealed; this app does not resume it or inspect its partial scores. No advanced algorithm is claimed effective until independently measured. Optional local AI is not integrated; absence cannot affect the working scheduler.
