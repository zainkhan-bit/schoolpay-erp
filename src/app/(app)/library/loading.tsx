/** Skeleton shown while a workspace page's records load (UX priority: loading state). */
export default function Loading() {
  return (
    <div role="status" aria-live="polite" className="animate-pulse">
      <span className="sr-only">Loading your workspace…</span>
      <div className="mb-6 border-b border-line pb-6">
        <div className="h-3 w-40 rounded bg-line" />
        <div className="mt-3 h-8 w-72 rounded bg-line" />
        <div className="mt-3 h-3 w-96 max-w-full rounded bg-line" />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <div key={i} className="h-[104px] rounded-16 border border-line bg-paper" />)}
      </div>
      <div className="mt-6 space-y-3 rounded-16 border border-line bg-paper p-6">
        {[0, 1, 2, 3, 4].map((i) => <div key={i} className="h-10 rounded bg-canvas" />)}
      </div>
    </div>
  );
}
