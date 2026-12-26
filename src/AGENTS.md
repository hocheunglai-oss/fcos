# FCOS desktop application

For UI edits run the affected `node --test tests/<suite>.test.js` and, when browser behavior changes, `npm run test:e2e -- <spec>`. Use `npm run typecheck` for changed type surfaces and `npm run build` for changes that affect the application build. Keep release checks scoped to what changed.

## Dashboard STEM XLS export format

- Do not change the existing Dashboard STEM XLS export format unless the user explicitly requests a format change.
- Preserve the `.xls` file format, worksheet structure, column labels and order, date and number formatting, styling, and delivery-period/filter filename convention.
- Keep thousands separators for all monetary amounts and quantities. Keep the standalone Currency column removed from the STEM worksheet, while preserving currency identification in amount headers or cell formats and separate currency totals.
- Data, calculation, filtering, and export-completeness fixes must preserve this presentation format.

## Mobile-view development suspended

- Effective 29 September 2026, suspend all mobile-view development until the user explicitly resumes it.
- Focus new UI work on the desktop view. Do not initiate mobile-specific features, layout changes, redesigns, optimisations, or mobile-only bug fixes during this suspension.
- Preserve the existing mobile implementation. Shared functionality may continue to evolve for authorised desktop or backend work; keep existing regression checks and do not intentionally break mobile behaviour.
- Carry this policy into FCOS worktrees and delegated task instructions. Resume mobile-view development only on an explicit subsequent user instruction.
