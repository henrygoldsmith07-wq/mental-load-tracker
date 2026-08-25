# Noticed weekly-review evaluation protocol (`noticed-review-v1`)

**Frozen before data collection. Amendments require a new study version.**

- **Question.** Does using the insight-rich weekly review improve partners' awareness of what the other is carrying?
- **Unit of analysis.** One person on one device. Device-local records are individual outcomes, never household outcomes.
- **Intervention.** The weekly review: factual counts + inferred patterns + conversation starters + upcoming load.
- **Baseline & timing.** Each week, the awareness probe and self-reports are collected BEFORE monthly patterns are revealed (patterns render collapsed until the optional check-in completes or is deferred).
- **Primary outcome.** Pre-reveal awareness-probe accuracy (deterministic ground truth from the partner's recorded activity; skipped/absent excluded from denominators). Chance ≈ 1/3 on three options; single-week correctness is not evidence.
- **Secondary outcomes.** Self-reported clarity and follow-through (0–3 ordinal; reported as category movement, not percentages).
- **Analysis.** Descriptive within-person change across answered weeks; conclusions require ≥6 answered weeks AND movement in both secondary measures; objective and subjective results are always reported separately when they disagree.
- **Missing data.** `answered` / `skipped` / `notOpened` are preserved distinctly; nothing is imputed.
- **Versioning.** Every submitted record stores `studyVersion`, `pulseQuestionVersion`, `patternEngineVersion`; exports preserve per-record versions ("legacy" if unstated) rather than today's constants.
- **Privacy.** Research export contains versions, week states, and 0–3 values only — no item text, names, or identifiers; enforced by poisoning tests. Data never leaves the device without explicit manual export.
- **Causal limits.** Uncontrolled longitudinal data cannot establish causation. A controlled comparison (insight-rich vs factual-recap review, opt-in only) remains future work.
