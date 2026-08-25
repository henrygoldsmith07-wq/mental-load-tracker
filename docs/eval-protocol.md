# Noticed weekly-review evaluation protocol (`noticed-review-v3`)

**Frozen before data collection. Amendments require a new study version.**

- **Question.** Does using the insight-rich weekly review improve partners' awareness of what the other is carrying?
- **Unit of analysis.** One person on one device. Device-local records are individual outcomes, never household outcomes.
- **Intervention.** The weekly review: factual counts + inferred patterns + conversation starters + upcoming load.
- **Baseline & timing.** Each week, the awareness probe and self-reports are collected BEFORE monthly patterns are revealed (patterns render collapsed until the optional check-in completes or is deferred).
- **Primary outcome.** Pre-reveal awareness-probe accuracy, analysed across ALL answered probes (early vs late window accuracies; min 4 probes, >=2 per window). Self-report volume alone can never satisfy the primary gate., analysed across ALL answered probes (early vs late window accuracies, min 4 probes, >=2 per window). Self-reports alone can never satisfy the primary gate. (deterministic ground truth from the partner's recorded activity; skipped/absent excluded from denominators). Chance ≈ 1/3 on three options; single-week correctness is not evidence.
- **Secondary outcomes.** Self-reported clarity and follow-through (0–3 ordinal; reported as category movement, not percentages).
- **Analysis.** Three separate lanes (objectiveAwareness / subjectiveClarity / subjectiveFollowThrough) with an overall consistency label (consistent | mixed | insufficient); disagreement stays visible. Then descriptive within-person change across answered weeks; conclusions require ≥6 answered weeks AND movement in both secondary measures; objective and subjective results are always reported separately when they disagree.
- **Missing data.** `answered` / `skipped` / `notOpened` are preserved distinctly; nothing is imputed.
- **Versioning.** Every submitted record stores `studyVersion`, `pulseQuestionVersion`, `patternEngineVersion`; exports preserve per-record versions ("legacy" if unstated) rather than today's constants.
- **Privacy.** Research export contains versions, week states, and 0–3 values only — no item text, names, or identifiers; enforced by poisoning tests. Data never leaves the device without explicit manual export.
- **Causal limits.** Uncontrolled longitudinal data cannot establish causation. A controlled comparison (insight-rich vs factual-recap review, opt-in only) remains future work.

## Amendment v3 — randomized controlled layer (frozen)

Adds an opt-in, household-level randomized comparison:

- **Arms.** INSIGHT (full review: counts + patterns + recurrence/concentration insights + conversation starters + upcoming load) vs CONTROL (factual recap only: same counts, same layout/time burden; no longitudinal inference, no insight prompts). The measurement battery is identical in both arms — pre-reveal awareness probe, clarity, follow-through, same timing. Only review content differs.
- **Enrolment.** Explicit consent required; ordinary users are never silently randomised. Assignment is generated once per household and immutable (studyParticipantId, householdStudyId, arm, assignedAt, studyVersion). Both partners share the household arm.
- **Unit of analysis.** Participant-device observations; partners within a household are correlated. Study-level analysis reports households and participants separately with arm sizes.
- **Estimand (predefined).** Difference between arms in change of pre-reveal awareness accuracy over time (late-window minus early-window accuracy in Insight minus Control), with household-aware clustering. The local early/late personal summary is descriptive only and is never the RCT statistic.
- **Privacy join keys.** Exports may contain pseudonymous participantId / householdId / arm only. Forbidden: names, emails, item text, household text, raw responsibility content. Poisoning tests enforce this.

Local language note: the personal six-probe summary is an "improved pattern", not validation; efficacy language belongs to the controlled study above.
