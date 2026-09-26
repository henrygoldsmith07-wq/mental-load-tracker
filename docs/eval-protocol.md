# Noticed weekly-review evaluation protocol (`noticed-review-v4`)

**Frozen before data collection. Amendments require a new study version.**

- **Question.** Does using the insight-rich weekly review improve partners' awareness of what the other is carrying?
- **Unit of analysis.** One person on one device. Device-local records are individual outcomes, never household outcomes.
- **Intervention.** INSIGHT receives the factual recap plus inferred patterns, conversation starters, invisible-work memory and quiet forecast. CONTROL receives the factual recap and the same measurement battery without those inferred insight surfaces.
- **Baseline & timing.** For enrolled households, the awareness probe and self-reports are collected before the insight surfaces render. The control arm never receives those insight surfaces. A device is never assigned to a study arm until it explicitly opts in.
- **Primary outcome.** Pre-reveal awareness-probe accuracy across all answered probes, comparing early and late windows (minimum 4 answered probes, at least 2 per window). Skipped, not-offered and not-opened weeks remain distinct and are excluded from the accuracy denominator. Chance is approximately 1/3 for three-option probes; a single correct week is not evidence.
- **Secondary outcomes.** Self-reported clarity and follow-through (0–3 ordinal; reported as category movement, not percentages).
- **Analysis.** Objective awareness, subjective clarity and subjective follow-through are reported separately. Disagreement remains visible. Personal longitudinal summaries require at least 6 answered weeks before describing a pattern.
- **Missing data.** `answered`, `skipped`, `notOffered` and `notOpened` are preserved distinctly; nothing is imputed.
- **Versioning.** Every submitted record stores `studyVersion`, `pulseQuestionVersion` and `patternEngineVersion`; exports preserve the version recorded with each week.
- **Privacy.** Research export contains versions, week states, 0–3 values and pseudonymous study identifiers only. It excludes item text, names, emails and household text. Data never leaves the device without explicit manual export.
- **Causal limits.** Ordinary longitudinal use cannot establish causation. The optional household-level randomized comparison is implemented, but it is not evidence of efficacy until real participants have completed the protocol and the predefined analysis has been run.

## Randomized controlled layer

- **Arms.** INSIGHT: factual recap plus inferred review surfaces. CONTROL: factual recap only. Both arms receive the same pre-reveal awareness probe and self-reports.
- **Enrolment.** Explicit device consent is required before the household assignment endpoint is called. The household arm is generated once and remains immutable; each consenting device keeps its own pseudonymous participant id.
- **Unit of analysis.** Participant-device observations, with partners within a household treated as correlated.
- **Estimand.** Difference between arms in change of pre-reveal awareness accuracy over time (late-window minus early-window accuracy in INSIGHT minus CONTROL), with household-aware clustering.
- **Privacy join keys.** Exports may contain pseudonymous participant id, household study id and arm only. Raw household ids, names, emails and responsibility text are forbidden.

Local personal summaries remain descriptive. Claims that Noticed improves awareness require completed human evaluation, not unit tests or internal instrumentation alone.
