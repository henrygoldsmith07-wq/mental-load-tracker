"use client";

import type { Membership } from "@/lib/types";

type Props = {
  households: Membership[];
  currentId: string;
  onSelect: (householdId: string) => void;
};

/**
 * Renders nothing until the account belongs to more than one household, so
 * single-household users never see switcher chrome.
 */
export default function HouseholdSwitcher({
  households,
  currentId,
  onSelect,
}: Props) {
  if (households.length <= 1) return null;

  return (
    <label className="flex items-center gap-2 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-950">
      <span className="shrink-0 text-zinc-500 dark:text-zinc-400">
        Household
      </span>
      <select
        value={currentId}
        onChange={(event) => onSelect(event.target.value)}
        aria-label="Switch household"
        data-testid="household-switcher"
        className="min-w-0 flex-1 bg-transparent font-medium outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 dark:focus-visible:outline-zinc-100"
      >
        {households.map((household) => (
          <option key={household.household_id} value={household.household_id}>
            {household.household_name}
          </option>
        ))}
      </select>
    </label>
  );
}
