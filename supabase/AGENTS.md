# FCOS database changes

Use a disposable database or verified non-Production branch to develop migrations. Preserve applied migration SQL and ledger history. Use a reviewed forward migration for corrections. Verify RLS and grants, including the denied path and existing rows, for changed tables or functions. Run `npm run verify:migrations` using the required disposable database inputs, and run the affected migration tests. Confirm no runtime path needs a service credential in the browser.

Direct production SQL, destructive operations, and live migration application require the existing exact authorization. Route migrations through the protected release. A CLI, connector or MCP tool being available does not grant approval. Never substitute a different tool or identity after denial.
