# Frozen v6 validation choices

The 1,000-shoe screen on seeds 9,610,000–9,610,999 compared seven settings to v4 combined. `lowerFloor` (2,500–6,000 bankroll window) and `broadWindow` (2,500–6,500) each produced 228 target finishes versus 223 for v4, with five candidate-only hits and no control-only hits. Their mean scores decreased by 37.30 and 36.80 chips, respectively; mean action times remained below two milliseconds. Both satisfy the predeclared positive-screen and usable-latency rule and are frozen.

The other variants are rejected for target screening: `belowTarget` tied these five hits but added more search and lowered mean by 69.53 chips; `highWindow` tied v4; the 0.01 and 0.03 minimum-margin variants lost three target finishes each; `broadMargin01` gained two but had higher latency and a lower mean than the selected variants.

Validate only `combined`, `lowerFloor`, and `broadWindow` on paired seeds 9,630,000–9,639,999. Report simultaneous intervals across all seven screened variants as a conservative family control. If one has a positive adjusted lower bound, it becomes a target-objective research candidate, with mean-score loss disclosed. If both are indistinguishable at the target, use mean score and latency as secondary choices. If uncertain, preserve v4 until an independent larger confirmation. No deployment.
