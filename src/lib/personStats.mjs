// @ts-check

const FALLBACK_COLOR = "#71717a";

/**
 * @typedef {{
 *   created_by?: string | null,
 *   created_at?: string,
 *   noticed_by?: string,
 *   noticed_by_color?: string,
 *   resolved?: boolean,
 *   resolved_at?: string | null,
 *   resolved_by?: string | null,
 *   resolved_by_user_id?: string | null
 * }} PersonStatItem
 */

/**
 * @typedef {{
 *   key: string,
 *   userId: string | null,
 *   name: string,
 *   color: string,
 *   noticed: number,
 *   resolved: number
 * }} PersonStat
 */

/** @param {Date | string | number} value */
function startOfWeek(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - date.getDay());
  return date;
}

/**
 * @param {Date | string | number} left
 * @param {Date | string | number} right
 */
function isSameWeek(left, right) {
  const a = startOfWeek(left);
  const b = startOfWeek(right);
  return Boolean(a && b && a.getTime() === b.getTime());
}

/**
 * Build weekly person stats using stable user ids whenever they exist.
 * Legacy rows without ids still fall back to display names.
 *
 * @param {PersonStatItem[]} items
 * @param {Date} [now]
 * @returns {PersonStat[]}
 */
export function buildWeeklyPersonStats(items, now = new Date()) {
  /** @type {Map<string, PersonStat>} */
  const byIdentity = new Map();
  /** @type {Map<string, { name: string, color: string, createdAt: number }>} */
  const identityByUserId = new Map();

  for (const item of items) {
    if (!item?.created_by || !item.created_at) continue;
    const createdAt = new Date(item.created_at).getTime();
    if (!Number.isFinite(createdAt)) continue;
    const existing = identityByUserId.get(item.created_by);
    if (!existing || createdAt >= existing.createdAt) {
      identityByUserId.set(item.created_by, {
        name: String(item.noticed_by ?? "Household member"),
        color: String(item.noticed_by_color ?? FALLBACK_COLOR),
        createdAt,
      });
    }
  }

  /**
   * @param {string} key
   * @param {string | null} userId
   * @param {string} name
   * @param {string} color
   * @returns {PersonStat}
   */
  function ensure(key, userId, name, color) {
    const existing = byIdentity.get(key);
    if (existing) return existing;
    const created = {
      key,
      userId,
      name,
      color,
      noticed: 0,
      resolved: 0,
    };
    byIdentity.set(key, created);
    return created;
  }

  for (const item of items) {
    if (!item) continue;

    if (item.created_at && isSameWeek(item.created_at, now)) {
      const knownIdentity = item.created_by
        ? identityByUserId.get(item.created_by)
        : null;
      const noticedName =
        knownIdentity?.name ??
        String(item.noticed_by ?? "Household member");
      const noticedColor =
        knownIdentity?.color ??
        String(item.noticed_by_color ?? FALLBACK_COLOR);
      const key = item.created_by
        ? `user:${item.created_by}`
        : `legacy:${noticedName}`;
      ensure(key, item.created_by ?? null, noticedName, noticedColor).noticed += 1;
    }

    if (item.resolved && item.resolved_at && isSameWeek(item.resolved_at, now)) {
      const resolverId = item.resolved_by_user_id ?? null;
      const resolverName = String(item.resolved_by ?? item.noticed_by ?? "Household member");
      const identity = resolverId ? identityByUserId.get(resolverId) : null;
      const resolverColor =
        identity?.color ??
        (resolverId && resolverId === item.created_by
          ? String(item.noticed_by_color ?? FALLBACK_COLOR)
          : FALLBACK_COLOR);
      const key = resolverId ? `user:${resolverId}` : `legacy:${resolverName}`;
      ensure(
        key,
        resolverId,
        identity?.name ?? resolverName,
        resolverColor,
      ).resolved += 1;
    }
  }

  return Array.from(byIdentity.values()).sort(
    (a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key),
  );
}
