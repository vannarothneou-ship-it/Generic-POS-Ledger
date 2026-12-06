export function WorkspacePaused() {
  return (
    <main className="min-h-screen bg-[#f4f6f9] px-4 py-12 text-[#111827] dark:bg-[#0F1115] dark:text-[#F3F4F6] sm:px-6">
      <section
        aria-labelledby="workspace-paused-title"
        className="mx-auto mt-12 max-w-2xl rounded-lg border border-[#dce1e8] bg-white p-6 shadow-sm dark:border-[#262B36] dark:bg-[#161920] sm:p-9"
      >
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#6b7280] dark:text-[#9aa3af]">
          Generic POS Ledger
        </p>
        <h1 id="workspace-paused-title" className="mt-4 text-2xl font-semibold tracking-tight">
          Workspace temporarily unavailable
        </h1>
        <p className="mt-4 text-sm leading-6 text-[#374151] dark:text-[#D1D5DB]">
          The active workspace has been paused while the product direction is reviewed.
        </p>
        <p className="mt-3 text-sm leading-6 text-[#374151] dark:text-[#D1D5DB]">
          Wagering-specific operations are disabled. The previous workspace is not mounted.
        </p>
        <p className="mt-3 text-sm leading-6 text-[#374151] dark:text-[#D1D5DB]">
          Existing local records, retail data, backups, and ledger foundations have not been
          migrated or deleted by this rollback. This screen does not read or write application
          storage.
        </p>
      </section>
    </main>
  );
}
