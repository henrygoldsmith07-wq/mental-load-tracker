/**
 * The one loading placeholder in the app.
 *
 * Every async screen used to swap a single line of text for its full content,
 * so the page jumped when the data arrived. One skeleton, the same shape
 * language and radius everywhere, reserves the space the content will take.
 */
export default function LoadingSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="flex w-full flex-col gap-3" aria-hidden="true">
      <div className="h-4 w-1/3 animate-pulse rounded bg-zinc-200 dark:bg-zinc-800" />
      {Array.from({ length: rows }, (_, index) => (
        <div
          key={index}
          className="h-14 w-full animate-pulse rounded-xl bg-zinc-200 dark:bg-zinc-800"
        />
      ))}
    </div>
  );
}
