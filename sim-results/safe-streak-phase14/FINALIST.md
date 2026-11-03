# Phase 14 finalist (selected mechanically from the 400-deck screen, VALIDATION 480,000–480,399)

Rule (ACCEPTANCE.md): eligible = 0 avoidable busts, paired mean vs `safectl` ≥ −30, Perfect vs `safectl` ≥ −1.0 pp;
finalist = highest 9,000+ rate among eligible candidates (ties → higher mean).

| candidate | avoidable busts | mean vs control | Perfect vs control | 9,000+ rate | eligible |
|---|---:|---:|---:|---:|---|
| `safectl@tbonus=1500` | 0 | −1.5 | +0.0 pp | **47.3 %** | yes → **FINALIST** |
| `safectl@tbonus=4000` | 0 | −5.5 | −0.2 pp | 47.0 % | yes |
| `safectl@chain=1` | 0 | +14.3 | −0.2 pp | 47.0 % | yes |
| `safectl@p5=700+p521=900` | 0 | +47.4 | +1.5 pp | 47.0 % | yes |
| `safectl@streakw=0.25` | 0 | +30.4 | −0.5 pp | 46.8 % | yes |
| `safectl@tbonus=500` | 0 | −3.3 | +0.0 pp | 45.8 % | yes |
| `safectl@cover=150` | 0 | +46.0 | +1.5 pp | 44.8 % | yes |
| control `safectl` | 0 | — | — | 44.8 % | — |

Screen caveat: 400 decks give ±5 pp Wilson intervals per engine; the differences above between 46.8 % and 47.3 % are
noise. The target-aware candidate is the only one whose 9,000+ gain is clearly separated from zero on the screen
(paired +2.5 pp, 95 % [+1.0, +4.2]) with no measurable mean cost, because it changes decisions only in the last 12
cards and only where they move P(final ≥ 9,000).

Frozen: `safectl@tbonus=1500` = SAFE_CONTROL_SIM_SEARCH + endgameTarget { score: 9000, bonus: 1500 }; model
streak-full-v2 unchanged. Final test: VALIDATION 490,000–490,999, engines `optimal7`, `safectl`, finalist.
