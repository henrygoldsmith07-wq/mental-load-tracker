import { useCallback, useMemo, useState } from "react";
import type { Item } from "@/lib/types";
import { buildWeeklyPersonStats } from "@/lib/personStats.mjs";
import { summarizeWeek } from "@/lib/weekly.mjs";
import { buildMonthlyReview, makeAwarenessQuestion } from "@/lib/patterns.mjs";
import MonthlyPatterns from "@/components/MonthlyPatterns";
import ReviewPulse, { type AwarenessQuiz } from "@/components/ReviewPulse";

const WEEK_LABELS = ["Noticed", "Resolved", "Recurring", "Still open"] as const;

function StatBlock({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
        {label}
      </dt>
      <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

export default function WeeklyDigest({
  items,
  currentName,
  currentUserId,
  householdId,
  userId,
  studyArm = null,
  studyActive = false,
  onPulsePendingChange,
}: {
  items: Item[];
  currentName?: string;
  currentUserId: string;
  householdId: string;
  userId: string;
  studyArm?: "insight" | "control" | null;
  studyActive?: boolean;
  onPulsePendingChange?: (pending: boolean) => void;
}) {
  const summary = summarizeWeek(items);
  const review = useMemo(() => buildMonthlyReview(items), [items]);
  const quiz = useMemo(
    () =>
      makeAwarenessQuestion(
        review,
        currentName ?? null,
        currentUserId,
      ) as AwarenessQuiz,
    [review, currentName, currentUserId],
  );
  const [pulsePending, setPulsePending] = useState(true);
  const handlePulsePendingChange = useCallback(
    (pending: boolean) => {
      setPulsePending(pending);
      onPulsePendingChange?.(pending);
    },
    [onPulsePendingChange],
  );

  if (summary.noticed === 0 && summary.resolved === 0) {
    return null;
  }

  const stats = buildWeeklyPersonStats(items);
  const counts = [
    summary.noticed,
    summary.resolved,
    summary.recurring,
    summary.stillOpen,
  ];
  const topTheme = summary.themes[0];

  return (
    <section className="flex w-full flex-col gap-4 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950">
      <h2 className="text-sm font-semibold text-zinc-500 dark:text-zinc-400">
        This week
      </h2>

      <dl className="flex flex-wrap gap-x-8 gap-y-3">
        {WEEK_LABELS.map((label, index) => (
          <StatBlock key={label} label={label} value={counts[index]} />
        ))}
      </dl>

      {summary.themes.length > 0 && (
        <div className="flex flex-col gap-2 border-t border-zinc-100 pt-4 dark:border-zinc-900">
          <h3 className="text-sm font-semibold text-zinc-500 dark:text-zinc-400">
            Themes
          </h3>
          <ul className="flex flex-col gap-2">
            {summary.themes.map((theme) => (
              <li key={theme.id} className="flex flex-col gap-1">
                <div className="flex items-baseline justify-between text-sm">
                  <span>{theme.label}</span>
                  <span className="tabular-nums text-zinc-500 dark:text-zinc-400">
                    {theme.count}
                  </span>
                </div>
                <div
                  aria-hidden="true"
                  className="h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800"
                >
                  <div
                    className="h-1.5 rounded-full bg-zinc-400 dark:bg-zinc-600"
                    style={{
                      width: `${
                        summary.noticed > 0
                          ? Math.round((theme.count / summary.noticed) * 100)
                          : 0
                      }%`,
                    }}
                  />
                </div>
              </li>
            ))}
          </ul>
          {topTheme && topTheme.count >= 2 && (
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {topTheme.label} carried the largest share of this week&apos;s
              notices.
            </p>
          )}
        </div>
      )}

      {stats.length > 0 && (
        <div className="flex flex-col gap-2 border-t border-zinc-100 pt-4 dark:border-zinc-900">
          <h3 className="text-sm font-semibold text-zinc-500 dark:text-zinc-400">
            By person
          </h3>
          <ul className="flex flex-wrap gap-x-6 gap-y-3">
            {stats.map((s) => (
              <li key={s.key} className="flex items-center gap-3">
                <span
                  className="h-3 w-3 shrink-0 rounded-full"
                  style={{ backgroundColor: s.color }}
                  aria-hidden="true"
                />
                <div className="text-sm">
                  <p className="font-medium">
                    {s.userId === currentUserId ? "You" : s.name}
                  </p>
                  <p className="text-zinc-500 dark:text-zinc-400">
                    noticed {s.noticed} &middot; resolved {s.resolved}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <ReviewPulse
        quiz={quiz}
        onPendingChange={handlePulsePendingChange}
        householdId={householdId}
        userId={userId}
      />

      {/* A pre-reveal probe is only meaningful if inferred insight content is
          genuinely absent before the check-in settles. Control households
          never receive the inferred pattern layer. */}
      {!pulsePending && (!studyActive || studyArm === "insight") && (
        <details className="group">
          <summary className="cursor-pointer text-sm font-medium text-zinc-600 hover:text-zinc-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:text-zinc-300 dark:hover:text-zinc-100 dark:focus-visible:outline-zinc-100">
            This month&apos;s patterns
          </summary>
          <div className="mt-3">
            <MonthlyPatterns items={items} review={review} />
          </div>
        </details>
      )}

      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        No score, no leaderboard — just what showed up this week. No
        assignments, no due dates, no badges.
      </p>
    </section>
  );
}
