# Banking workbench implementation

The existing FastAPI/PostgreSQL and React application is extended in place. Existing account records, browser sessions, screenshots, schedules, reconciliation and platform administration remain the system of record. No customer accounts, transactions or balances are seeded by these changes.

## Screens and flows

| Page | Behaviour |
| --- | --- |
| Accounts | Verified totals separated by currency; search, sorting, bank/country/health/currency filters; 10/20/50/100 rows; six-step add workflow; edit preferences; disable with confirmation and retained history; links to transactions, statements and balances. |
| Banks & Connections | Banks Directory and Connection Providers tabs; UAE selected initially; actual methods, configuration requirements and account counts. Directory presence is not a working API connection. |
| Automation | Overview, Balance Targets & Alerts, Bank Schedules, Saved Bank Screenshots, Recent Activity. Existing Run Now, Open Bank Browser, user MFA/QR approval, timezone schedules, retries and history remain connected to real backend jobs. |
| Transactions | All Transactions, AI Statement Intelligence, Reconciliation, Duplicate Transactions, Review Required. Duplicate decisions are recorded without deleting financial evidence. |
| Balances | Currency-separated totals, source dates, historical statement labels, account details, previous saved points and multi-account comparison; existing exchange-rate tools remain available separately. |
| Analytics | Date/country/bank/account/currency/direction filters, transaction metrics, seven chart types, calculated findings with evidence and explicitly authorised AI prioritisation. |
| Notifications | User-owned inbox, filters, page/individual/all-matching selection, mark read and confirmed deletion. Another user's inbox cannot be changed. |
| Audit Logs | Search, actor, action, module/date filters and export. Existing archive only changes visibility; immutable audit evidence is preserved. |

The charts cover balance history/comparison, total income versus expenses, monthly credits/debits, cash flow, bank balance distribution, debit category breakdown, and bank synchronisation outcomes. No missing history is filled. Amounts stay in their own currency. Display charts use JavaScript numbers; backend financial calculations and stored values use decimals.

Additional page tabs are **Bank balances & comparison / Balance types & exchange rates** on Balances and **Financial dashboard / Exchange-rate reporting** on Analytics. Notifications has **All / Unread / Read / Preferences**. Existing advanced balance and exchange-rate tools are retained behind their named tabs.

## UAE directory

ADCB; ADIB; Al Hilal Bank; Bank of Baroda (BOB); Citibank N.A.; Commercial Bank of Dubai (CBD); Dubai Islamic Bank (DIB); Emirates Islamic; Emirates NBD; HSBC UAE; Mashreq; RAKBANK; Standard Chartered; Wio Bank PJSC.

These fourteen institutions are seeded idempotently as real directory entries with manual statement upload. Unsupported currencies or API balance capabilities are not invented. An automatic method is only shown as ready when its existing provider is configured; an unverified method is not labelled production verified. Browser automation depends on the existing bank-specific implementation, local browser, credentials and user-approved authentication. The directory does not imply fourteen live bank connectors.

## Documents, review and AI

`statement_analyses` stores account/tenant-scoped uploaded file, queue job, local candidates, source pages/text regions, review and consent metadata. Migration: `20261211_c5d6e7f8a9b0_statement_intelligence.py` (parent `b4c5d6e7f8a9`).

PDF/CSV/XLSX and PNG/JPEG inputs are accepted by Statement Intelligence. Extraction runs in the existing durable queue. PDF text and bounding boxes are retained; scanned pages/images use locally installed Tesseract with English language data. Missing OCR produces an actionable state, never guessed transaction data. Password-protected PDFs must be unlocked before upload. Extraction is bounded to 100 pages and configured upload limits. Original files use authenticated, account-scoped downloads.

Candidates do not enter financial transactions until a permitted reviewer confirms the account/document and approves validated rows. Opening/closing arithmetic, running balances, currency and dates are checked. Uncertain conventional parser imports also stage a review rather than injecting rows into balances. Approval records provenance and creates actual snapshots; rejection retains the document and review record. Same file approvals cannot import transactions twice.

External AI is disabled initially. An organisation settings administrator may choose OpenAI or Anthropic, an available model and a valid API key in AI Statement Intelligence. Keys are encrypted and write-only. External processing must be enabled and the uploader must explicitly consent for that document/provider/model. Saving a key alone does not send documents. Only extracted text is submitted; image vision is not used. Local OCR remains necessary for image-only scans. Provider costs, availability and model access depend on that organisation's provider account.

AI suggestions are separate from local evidence. Referenced quotes must occur on the cited source page. Financial rows still need human review. Analytics AI receives only explicitly authorised calculated facts and returns fact identifiers: the server renders known facts, not invented model claims. Changing filters hides a previous AI result. Provider failure preserves local extraction; it does not report fake AI success.

## Alerts and schedules

New alert settings suppress unchanged breach notifications unless **repeat notifications** is explicitly enabled. Existing saved legacy settings that predate the repeat field retain the earlier requested per-run policy until resaved. Users can turn email off; queued alert jobs are cancelled. A new minimum-balance breach uses the existing formatted balance email with real evidence; SMTP acceptance is reported separately from queue status. Recovery and advanced rules use the configured account/organisation/platform sender fallback. Final inbox delivery depends on the SMTP provider and recipient mailbox.

Named schedule start/stop, timezone, retry delay, attempt count and timeout persist in the existing tables. Manual Run Now uses the same saved retry policy. Scheduling never bypasses bank MFA or guarantees a bank window will immediately finish login. Real screenshots remain protected bank observations; uploaded originals are not described as browser screenshots. Automatic screenshot deletion/retention enforcement is not implemented; the screen states that explicitly.

## API and permissions

New endpoints under `/api/v1`:

- `/statement-intelligence/configuration`, list/upload, `/{id}`, `/{id}/file`, `/{id}/review`, `/{id}/reject`.
- `/financial-workbench` and `/financial-workbench/ai-insights`.
- `/notification-inbox` and `/notification-inbox/bulk`.
- `/transactions/{id}/duplicate-review`.
- `/audit-logs/actors`.

Existing institutions, accounts, transactions, export, monitoring, automation and audit endpoints are extended. Existing permission checks and account grants remain enforced. Statement changes require statement write permission; AI settings require settings management; automation preference edits require automation management. Platform Super Admin remains separate from organisation banking roles.

Quota reservation uses an organisation `FOR NO KEY UPDATE` lock, serialising competing capacity writers without blocking unrelated foreign-key checks. Statement ingestion and approval use the same lock to avoid concurrent duplicate imports.

## Verification and operating limits

Regression coverage includes the existing backend/frontend suites plus `backend/tests/test_banking_redesign.py`, `backend/tests/test_balance_delivery_ack.py` and `frontend/tests/banking-redesign.test.tsx`: real UAE seed/no fake accounts, owner-scoped inbox bulk actions, local candidates without external transfer, approval arithmetic/idempotence, encrypted AI settings, currency-separated actual snapshots, missing OCR behaviour, explicit review approval and automation tab behaviour.

Use the final execution report for actual run counts. Test logs are local ignored artifacts; no production bank login, outbound real email or paid AI call is exercised by automated tests. Live provider certification, MFA completion, external AI quality and recipient inbox delivery require the user's configured services and real authorised bank session.


## Execution results (11 December 2026)

| Check | Result |
| --- | --- |
| Full backend regression | 344 passed; one SMTP acknowledgement regression was identified and corrected. The affected suites are rechecked below. |
| Final affected backend suites | 63 passed in the 64-case broad recheck; the remaining legacy test setup was updated for explicit email opt-out and passed in the final 13-case delivery run (pytest exit code 0). |
| Final delivery regression | 13 passed; actual pytest exit code 0. Covers organisation/account/platform senders, repeat policy, explicit email off and acknowledged-delivery replay. |
| Final targeted banking/SMTP cases | 12 passed, including tenant document isolation, unchanged-breach suppression, email-off behaviour, SMTP replay and threshold/recovery acknowledgement. |
| Frontend regression | 96 passed across 19 files. |
| Frontend final focused checks | 8 banking/automation cases passed; 5 banking/inbox cases passed again after the mobile wrap fix. |
| Desktop/mobile browser | 30 page/tab checks at 1440px and 390px; no JavaScript/API errors and no page overflow. Temporary validation sessions revoked. |
| TypeScript, ESLint, production build | Passed. |
| Python Ruff checks on new/affected services | Passed. |
| Migration validation | Live database at the new head; Alembic reports no new upgrade operations. |
| Running app | API health returns HTTP 200 JSON; production frontend returns HTTP 200 at port 8000. |

The full backend suite was not repeated after the final narrow SMTP/alert-state corrections and legacy test setup adjustment; the final affected suites and targeted cases cover those corrections. Deprecation warnings remain in existing third-party dependencies. Validation used synthetic documents and mocked SMTP/AI; it does not certify any external bank login, provider model or recipient inbox delivery.

## Startup from Windows CMD

Use the existing local `.env` and PostgreSQL service; never commit `.env` or financial evidence. Run one app process to avoid duplicate schedulers:

```bat
cd /d C:\xampp\htdocs\global-banking-platform\frontend
npm run build
cd /d C:\xampp\htdocs\global-banking-platform\backend
.venv\Scripts\python.exe -m alembic upgrade head
.venv\Scripts\python.exe main.py
```

Open `http://127.0.0.1:8000`. The API serves the production frontend build and starts the existing worker/scheduler. For frontend development, use a separate CMD window:

```bat
cd /d C:\xampp\htdocs\global-banking-platform\frontend
npm run dev -- --host 127.0.0.1
```

Follow Vite's printed address. Backend startup is still required. Verification commands (run backend tests serially because the fixture resets its dedicated test schema):

```bat
cd /d C:\xampp\htdocs\global-banking-platform\backend
.venv\Scripts\python.exe -m pytest -q
.venv\Scripts\python.exe -m alembic check
cd /d C:\xampp\htdocs\global-banking-platform\frontend
npm test
npm run lint
npm run typecheck
npm run build
```

## Changed files

- `backend/app/api/routes/accounts.py`
- `backend/app/api/routes/automation.py`
- `backend/app/api/routes/exports.py`
- `backend/app/api/routes/financial_workbench.py`
- `backend/app/api/routes/institutions.py`
- `backend/app/api/routes/intelligence.py`
- `backend/app/api/routes/misc.py`
- `backend/app/api/routes/notification_actions.py`
- `backend/app/api/routes/statements.py`
- `backend/app/api/routes/transactions.py`
- `backend/app/automation/browser_completion.py`
- `backend/app/automation/handlers.py`
- `backend/app/balances/service.py`
- `backend/app/integrations/banks/uae.py`
- `backend/app/main.py`
- `backend/app/models/__init__.py`
- `backend/app/models/intelligence.py`
- `backend/app/notifications/email.py`
- `backend/app/schemas/requests.py`
- `backend/app/services/account_mail.py`
- `backend/app/services/balance_alerts.py`
- `backend/app/services/banking.py`
- `backend/app/services/intelligence.py`
- `backend/app/services/monitoring.py`
- `backend/app/services/schedules.py`
- `backend/app/services/seed.py`
- `backend/app/services/tenancy.py`
- `backend/app/statements/pipeline.py`
- `backend/migrations/versions/20261211_c5d6e7f8a9b0_statement_intelligence.py`
- `backend/tests/test_balance_delivery_ack.py`
- `backend/tests/test_banking_redesign.py`
- `backend/tests/test_browser_banking.py`
- `backend/tests/test_monitoring.py`
- `backend/tests/test_run_balance_email.py`
- `docs/ACCOUNT_MONITORING.md`
- `docs/BANKING_WORKBENCH.md`
- `frontend/src/features/accounts/AddAccountModal.tsx`
- `frontend/src/features/accounts/AdvancedAlerts.tsx`
- `frontend/src/features/accounts/EditAccountModal.tsx`
- `frontend/src/features/accounts/MonitoringControls.tsx`
- `frontend/src/features/analytics/FinancialWorkbench.tsx`
- `frontend/src/features/statements/StatementIntelligence.tsx`
- `frontend/src/layouts/AppLayout.tsx`
- `frontend/src/pages/Accounts.tsx`
- `frontend/src/pages/Analytics.tsx`
- `frontend/src/pages/AuditLogs.tsx`
- `frontend/src/pages/Automation.tsx`
- `frontend/src/pages/Balances.tsx`
- `frontend/src/pages/Institutions.tsx`
- `frontend/src/pages/Notifications.tsx`
- `frontend/src/pages/StatementDetail.tsx`
- `frontend/src/pages/Transactions.tsx`
- `frontend/src/services/api.ts`
- `frontend/src/styles/index.css`
- `frontend/src/types/api.ts`
- `frontend/tests/automation-browser-button.test.tsx`
- `frontend/tests/banking-redesign.test.tsx`
- `frontend/tests/country-bank-picker.test.tsx`
- `frontend/tests/monitoring.test.tsx`
- `frontend/tests/pages.test.tsx`
