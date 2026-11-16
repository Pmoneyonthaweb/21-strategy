# Target-aware action parameter screen

Comparator: the v4 combined research policy. Objective: maximize the probability of a final score at least 5,000, starting at 3,000 chips, with the same four-card finish and 200/350/500 legal bets. No live deployment.

Hypothesis: the current 3,500–6,000-chip eligibility window for exact-current-round actions may exclude valuable late-shoe decisions; alternatively, a small minimum estimated target advantage before replacing the chart may protect against approximate continuation errors. Betting and the four-card final solver remain the v4 combined policy in every variant.

Frozen variants in `v6Params.ts`: bankroll windows 2,500–6,000; 2,500–6,500; 0–6,000; 3,500–8,000; current window with minimum target-probability margins 0.01 and 0.03; and 2,500–6,500 with margin 0.01. Searches remain limited to at most 12 unseen cards and use the same calibrated pooled continuation and node budget. A margin variant uses the chart action when the candidate's estimated target gain over it does not exceed the margin.

Calibration stays at seeds 8,400,000–8,409,999. Screen all variants on paired seeds 9,610,000–9,610,999. Select at most two with a positive screen target difference and no material action-time regression; freeze them before using fresh seeds 9,630,000–9,639,999. Accept a research successor only if its fresh paired target improvement has a positive multiplicity-adjusted 95% lower bound and remains usable at live decision speed. If the fresh result is small and ambiguous, run an independent larger confirmation. Include mean score, median, P10, drawdown, bankroll-out, and paired target intervals. The screen is for selection and is never called validation.
