# AI model routing

FCOS resolves an actual provider model on the server before each AI request.
`api/_aiModelRouting.js` owns the task policy; `shared/aiModelCatalog.js` owns
the manual selection allowlist and usage pricing. Existing OpenAI credentials
are reused. Provider failures do not silently switch to a weaker model.

| Task | Automatic route |
| --- | --- |
| Simple single-field Dashboard lookup | `gpt-6-luna`, low reasoning |
| Other Dashboard searches | `gpt-6.2-sol`, medium reasoning |
| Email classification | `gpt-6-luna`, low reasoning |
| Email routing recommendations | `gpt-6.2-sol`, medium reasoning |
| Market Assistant | `gpt-6.2-sol`, low reasoning |
| Market image extraction | `gpt-6.1-terra`, medium reasoning |
| Standard market reports | `gpt-6.2-sol`, medium reasoning |
| Standard commentary | `gpt-6.2-sol`, medium reasoning |
| Complex market reports | `gpt-6.3-astra`, high reasoning |
| Commentary with more than 12 context items | `gpt-6.3-astra`, high reasoning |
| Special Terms drafting | `gpt-6.3-astra`, high reasoning |

Market reports use the complex route for more than two context items, prompts
longer than 600 characters or a match against the server's complexity rules.
The server limits manual choices to the shared catalog. Existing permissions
and revision checks still apply. These routes describe the candidate code.
Provider availability and pricing require separate verification.

Each response exposes routing metadata, including the actual model, effort,
task, reason and policy version. Usage records contain actual models, never
`auto`. Dashboard interpretation caches include routing version, setting
revision, current date and selected period. Routing does not change data scope,
validated output contracts, approval requirements or available actions.

Verification covers task selection, conservative complexity detection, manual
overrides, request budgets, actual-model usage and private migration access.
The Settings fixture at `/e2e/fixtures/ai-routing.html` uses synthetic data and
does not make provider calls.
