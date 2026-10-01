/**
 * Shared, deliberately simple text matching for Noticed's explainable
 * household-rhythm features. Memory and forecasting must use the same rules
 * so one surface cannot call two captures equivalent while another disagrees.
 */

const STOP_WORDS = new Set([
  "a", "an", "and", "are", "at", "check", "for", "i", "in", "is", "it",
  "my", "need", "needs", "of", "on", "organise", "organize", "please",
  "the", "to", "up", "what", "with", "would", "you",
]);

function singularize(token) {
  if (token.length > 4 && token.endsWith("ies")) return `${token.slice(0, -3)}y`;
  if (token.length > 4 && token.endsWith("s")) return token.slice(0, -1);
  return token;
}

export function topicTokens(text) {
  return Array.from(
    new Set(
      String(text ?? "")
        .toLocaleLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map(singularize)
        .filter((word) => !STOP_WORDS.has(word)),
    ),
  );
}

export function topicSimilarity(left, right) {
  const leftTokens = topicTokens(left);
  const rightTokens = topicTokens(right);
  if (leftTokens.length === 0 || rightTokens.length === 0) return 0;

  const rightSet = new Set(rightTokens);
  const intersection = leftTokens.filter((token) => rightSet.has(token)).length;
  if (intersection === 0) return 0;

  const union = new Set([...leftTokens, ...rightTokens]).size;
  const jaccard = intersection / union;
  const containment = intersection / Math.min(leftTokens.length, rightTokens.length);
  return Math.max(jaccard, containment * 0.9);
}

/**
 * The single similarity threshold used to decide that two captures describe
 * the same responsibility.
 *
 * It lives here, in the lowest-level matcher, so the rhythm engine imports it
 * rather than restating it. The value is unchanged from the original matcher:
 * raising it would split real recurrences, lowering it would merge unrelated
 * chores, and either change would silently move every surface that reads
 * rhythms.
 */
export const TOPIC_MATCH_THRESHOLD = 0.56;

/**
 * Cluster values by a text accessor. The first item in a cluster remains its
 * explainable representative; callers keep ownership of dates and metadata.
 */
export function clusterByTopic(
  values,
  getText = (value) => value?.text,
  threshold = TOPIC_MATCH_THRESHOLD,
) {
  const clusters = [];

  for (const value of Array.isArray(values) ? values : []) {
    const text = String(getText(value) ?? "");
    if (topicTokens(text).length === 0) continue;

    let best = null;
    let bestScore = 0;
    for (const cluster of clusters) {
      const score = topicSimilarity(text, cluster.representative);
      if (score > bestScore) {
        best = cluster;
        bestScore = score;
      }
    }

    if (best && bestScore >= threshold) {
      best.items.push(value);
    } else {
      clusters.push({ representative: text, items: [value] });
    }
  }

  return clusters;
}
