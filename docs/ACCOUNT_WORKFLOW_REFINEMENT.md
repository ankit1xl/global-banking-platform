# Account and bank workflows

This update extends the existing banking application and existing real records.

- **Accounts:** compact bank-first table, masked account identity, currency, verified balance, direct balance-target shortcut, health, last sync and grouped Manage account actions.
- **Dashboard:** Run collection now opens an explicit multi-account selector. Bank, account, masked number, country, currency and account type are shown. Only selected IDs are submitted; an empty selection cannot run.
- **Banks & Connections:** Add a bank explains the difference between a bank directory entry and your accounts. Choose a country and optional SWIFT code. Add bank account creates each account separately. After adding a bank, the directory switches to its country. PNG bank logos can be uploaded per institution for this organisation's email branding; absent logos use bank initials, not fabricated official logos.
- **Transactions:** exact repeated imports remain idempotent. Stable provider transaction IDs can merge changed wording; overlapping statements can merge matching bank reference/date/currency/amount/post-transaction balance. Original financial values remain unchanged and merged source references are retained. Repeated equal amounts and identical legitimate lines without a unique bank identifier remain distinct.
- **Balances and Analytics:** both expose multi-account comparison with bank/account/masked number/country/currency labels. Country/bank/currency/date filters apply to actual backend figures. Selecting comparison accounts clears a conflicting single-account filter. Currency totals remain separate.
- **Balance alerts:** each account can store up to 20 named rules with below/above thresholds, enabled state and info/warning/critical/emergency importance. Names and importance are included in queued email metadata. Rules use fresh verified evidence, preserve breach/recovery state and honour repeat/email-off preferences. Disabled/deleted/changed rules cannot deliver stale queued warnings. Existing optional advanced rules remain available.
- **Schedules:** country is visible before account selection; accounts are filtered to that country. Time zones come from that country and the first selected account's preference. Saving keeps bank schedules stopped until Start or a confirmed Check now.
- **Activity:** page/individual/all-matching selection uses the existing reviewed bulk removal flow. Delete from list archives finished entries, supports restoration, and retains financial/audit evidence. Active jobs cannot be silently deleted; the preview explains cancellation and blocked running jobs.
- **Default email:** large bank name, configured logo or initials, account name, holder, masked number, account type, country, account-local timestamp, source, amount and matched alert. A hash-verified PNG screenshot is embedded only when its metadata belongs to the account and the collection job or its scoped parent chain. Missing, changed, oversized or unrelated screenshots are omitted; statement documents/passwords/OTP/login screens are not emailed. Logo assets are embedded as CID images with no external tracking fetches.

Custom rules and bank logo assets use the existing tenant-scoped SystemSetting store; no new schema migration is required. Existing account grants and route permissions apply. No dummy financial data or unattended bank authentication was added. SMTP acceptance is still distinct from inbox delivery.

Tests exercise named multi-level alerts, provider-ID merge versus genuine repeats, same-run screenshot isolation, PNG logo storage/embedding, explicit Dashboard account selection and custom-rule persistence. Existing monitoring, scheduling, email, parser and bulk archive tests are also run. Local execution logs are in ignored `artifacts/refinement-*` files.

The app serves the frontend production build at `http://127.0.0.1:8000`. Existing CMD startup:

```bat
cd /d C:\xampp\htdocs\global-banking-platform\frontend
npm run build
cd /d C:\xampp\htdocs\global-banking-platform\backend
.venv\Scripts\python.exe main.py
```

Bank login/MFA, live SMTP inbox delivery and externally provided official bank logos depend on the user's configured services and authorised bank session.

## Verified results

- Backend monitoring/schedule/email/archive regression: 60 passed.
- Final named-alert, merge, PNG logo/screenshot, parser and SMTP replay checks: 29 passed (pytest exit 0).
- Frontend full run: 96 passed and two load-related timeouts; both affected files passed all 14 cases when rerun serially, including the new Dashboard selection test. The named custom-rule UI test passed in the full run.
- Production build/TypeScript, ESLint, Python Ruff and Alembic schema check passed.
- Desktop/mobile browser validation: 32 page/tab views with no JavaScript/API errors or horizontal page overflow. No live collection or outbound real email was initiated for validation.

Bank transaction values and original raw payloads remain protected by the existing immutable database trigger. Merge provenance is stored separately and exposed on transaction detail. An earlier row-lock/immutable-payload regression found by the new merge test was corrected and passed the final checks above.
