/**
 * Hand-written declarations for `textSimilarity.mjs`.
 *
 * Exists because AGENTS.md requires every `.mjs` module to ship one, so the
 * `node --test` suites and the TypeScript client share a single
 * implementation rather than two hand-maintained descriptions of it. The
 * rhythm engine's identity rule is built directly on these three functions,
 * so the threshold's home is stated here rather than re-inferred.
 */

/** Comparable topic words: lower-cased, singularised, stop-words removed. */
export function topicTokens(text: unknown): Array<string>;

/**
 * 0 when either side has no topic words; otherwise the greater of the Jaccard
 * ratio and 0.9 × the containment ratio, so a short phrase contained in a
 * longer one still matches without making every pair match.
 */
export function topicSimilarity(left: unknown, right: unknown): number;

/**
 * The single similarity threshold used to decide that two captures describe
 * the same responsibility. It lives in the lowest-level matcher so the rhythm
 * engine imports it rather than restating it.
 */
export const TOPIC_MATCH_THRESHOLD: number;

/**
 * Cluster values by a text accessor. The first item in a cluster remains its
 * explainable representative; callers keep ownership of dates and metadata.
 */
export function clusterByTopic<Value>(
  values: Array<Value> | null | undefined,
  getText?: (value: Value) => unknown,
  threshold?: number,
): Array<{ representative: string; items: Array<Value> }>;
