# Expense Management - implementation and validation

Implemented in the existing Global Banking Platform on 12 December 2026.

## Access and interface

- `/expenses`: Overview, Transactions, Categories, Monthly Comparison, Budgets, Reports & Sharing.
- `/expenses/reports`: direct report generation and sharing route.
- `/expenses/reports/ID`: interactive visual preview of one generated report (KPI tiles, spending/category/trend charts, largest expenses, coverage, source details) with download and sharing.
- `/api/v1/expenses/shared/view/TOKEN`: the **web report link**. Opens the animated HTML dashboard report directly in any browser, without a login, for every report format (HTML reports serve their stored file; other formats render the same stored preview facts). Served with a strict CSP (`default-src 'none'`, inline script/style only), `no-referrer`, `no-store`, and framed-in denied. Each view is logged as an access event.
- Share links are returned as absolute URLs on `PUBLIC_APP_URL`, so recipients on other devices can open them. For LAN testing set `PUBLIC_APP_URL` to the machine's private address (plain HTTP is accepted for loopback and private-network IPs only; production still requires HTTPS) and bind the server with `HOST=0.0.0.0`. The share dialog offers Copy, WhatsApp, Email and the device share sheet, and warns when the link still points at localhost.
- `/expenses/shared#TOKEN`: portal page for shareable links. No login is required; the page shows the same visual preview plus the file download. The token is a URL fragment, never sent in the initial HTTP request or referrer, and is posted in the request body.
- Main navigation: Expense Management under Insights.

All views query the real backend. Production verification added no dummy financial records, budgets or shares and initiated no expense emails or external AI requests.

## Financial rules

The existing transaction, account, statement and category tables are reused. Only real, non-demo records contribute. Provider records from sandbox/demo connections remain unverified; approved arithmetically validated statements also qualify. Pending records are visible separately. Credits never become expenditure. Explicitly linked refunds are tracked separately and reduce net expenditure only when selected. Refund links require a verified original debit in the same currency and cannot exceed its debit cumulatively.

Internal transfers are excluded by default when a unique verified matching credit exists on an accessible own account with the same reference, amount and currency within three days. Ambiguous/cross-currency transfers are not guessed: a reviewer can classify them explicitly. Account-scoped budgets can match counterpart credits outside their spending scope while respecting the creator's available account access.

Existing ingestion fingerprints and provider IDs prevent duplicate imports. Expense duplicate review records a canonical matching transaction; confirmed duplicates are excluded without deleting or changing their original bank rows. Possible duplicates remain visible and included until reviewed, preserving legitimate repeated transactions.

All arithmetic uses Decimal. Currencies remain separate; no exchange rate or conversion is silently assumed. Account counts, filters and source links come from existing records. Statement coverage is measured using approved period intervals; provider counts do not imply continuous coverage. Current-month comparison uses equivalent elapsed days in the previous month and previous year. Percentage change is unavailable when the baseline is zero. Category explanations quote calculated differences rather than inventing causes.

No monthly-summary cache is stored: summaries are derived from current verified records, avoiding stale totals after approval/review. Archived list visibility does not erase original financial records.

## Categorisation and AI

The 17 requested expense categories are seeded as reference categories, retaining existing category names and rules. Custom categories and keywords are editable. ExpenseAssignment stores reviewed category, transfer, refund, duplicate, recurring and subscription decisions separately from Transaction.

Local keyword suggestions remain pending until reviewed. The existing configured OpenAI/Anthropic integration is reused for explicitly consented selected-record categorisation. Consent is bound to provider/model and selected IDs. AI receives the selected descriptions, dates, debit amounts/currencies and permitted categories, not bank credentials or account numbers. Responses must refer to supplied transaction/category IDs and quote exact source description text. Unsupported evidence is rejected. Suggestions cannot make unverified transactions confirmed. Approving a suggestion updates its review state.

Recurring candidates use at least three similar recorded amounts with weekly/monthly spacing. Unusual candidates require at least five account/currency observations and a debit above three times the median. Both are labelled review signals. AI can prioritise deterministic monthly-comparison facts after explicit consent; it cannot supply new financial claims. The module remains usable when AI is unavailable.

## Budgets and notification delivery

Monthly budgets support overall, category, bank/account and explicit account scopes in one currency, configurable percentage thresholds, optional linked-refund netting and internal-transfer inclusion. Scope is retained when editing unless deliberately changed. Budgets retain the accounts selected when saved; newly linked accounts require an explicit scope edit.

A background job checks active budgets once per scheduler minute while the server is running; Check budget thresholds now is also available. A unique budget/month/threshold/material-revision key and row locking suppress unchanged alerts. Renaming or pausing/resuming a budget does not reset a financial threshold. Notification preferences and current creator permissions/account access are respected. Optional emails use existing organisation SMTP and persistent provider acknowledgements. Queued mail is never labelled delivered. Paused, superseded, expired-month or inaccessible budget alerts are skipped before SMTP.

## Reports and secure sharing

Report kinds: monthly, annual, bank, account, category, transaction detail and budget versus actual. Formats: HTML (default), PDF, XLSX and CSV.

HTML reports (`app/reports/expense_html.py`) are self-contained animated web pages: gradient header with count-up KPI tiles per currency, animated spending bars, category donut, monthly trend line, budget versus actual, largest expenses, statement coverage and the complete source-detail table (progressively revealed). No external scripts, fonts or styles are loaded, so the file opens offline, attaches to email and respects `prefers-reduced-motion` and print. Report text is rendered via `textContent` and the embedded JSON escapes `</`, so descriptions cannot inject markup. HTML detail reports share the PDF limit of 5,000 records. Downloads are served as attachments (`Content-Disposition`), never inline.

PDF, XLSX and CSV use the existing report renderers/storage/Report model and include filters, period, original currencies, coverage, generation timestamp and source transaction/statement references. Files carry a SHA-256 integrity check. Spreadsheet formula prefixes and PDF markup from descriptions are escaped. PDF detail reports are limited to 5,000 records; narrower filters or Excel/CSV are required beyond that. PDF sections are split to avoid silent renderer truncation.

Every generated report also stores a structured preview companion (`*.preview.json`, SHA-256 checked) holding the same verified facts as the file: per-currency metrics, breakdown by bank/account/category, monthly trend, coverage, budget rows, largest expenses and the first 200 source rows. The HTML preview renders only from this companion, so the picture never diverges from the downloadable file.

Shareable links (changed 12 December 2026): recipients can be anyone, inside or outside the organisation, and opening a link needs no login. Access is controlled by a 256-bit random token (only its hash is stored), the chosen expiry (1-720 hours) and revocation; the organisation must still be active. Recipient addresses are recorded in the sharing history for accountability but are not verified at open time, so the link must be treated like the report itself. Every preview and download is persisted (anonymous or signed-in user, IP, event) and audited, and the public endpoints share the stricter per-IP auth rate limit. The raw link is shown once. Email attachments can be sent to any recipients via durable jobs and existing SMTP. Idempotency IDs prevent duplicate sharing submissions. Sender permissions/account access and revocation are rechecked at execution. Revocation cannot recall downloaded copies or attachments already delivered. Email attachments are capped at 15 MB.

Budget-versus-actual report rows explicitly refer to current calendar-month budgets, even when other report sections use historical filters. Historical budget-limit versions are not reconstructed.

## Permissions and tenant isolation

Existing RBAC is reused:

| Operation | Required permissions |
| --- | --- |
| Read expenses/categories/budgets | transactions:read |
| Category and classification changes, budget management | transactions:write; reviewed financial operations also require transactions:read |
| Generate reports | reports:write + transactions:read |
| List/download reports and use shared links | reports:read + transactions:read |
| Create shares | reports:write + reports:read + transactions:read |
| Revoke shares | reports:write + transactions:read; creator or organisation administrator |

Queries bind tenant IDs and existing account grants. Report downloads explicitly recheck the stored source account scope. Restricted users cannot download wider historical reports. Budget notifications are visible to their intended owner with the necessary account scope. The platform Super Admin remains separate from tenant banking access.

## Database migration

`backend/migrations/versions/20261212_b1aa949d3b29_expense_management.py`

Revision `b1aa949d3b29`, parent `c5d6e7f8a9b0`. Applied to the local application database; Alembic check reported no pending schema changes.

`backend/migrations/versions/20261212_d2bb050e4c3a_public_expense_share_links.py` (revision `d2bb050e4c3a`): `expense_share_access.user_id` becomes nullable for anonymous link opens and an `event` column (preview/download) is added. Applied locally; Alembic check clean.

New tenant-scoped tables:

1. expense_assignments - one overlay per source transaction, with an account index.
2. expense_budgets - monthly limits and explicit account scopes.
3. expense_budget_alerts - unique threshold events.
4. expense_report_shares - recipient/expiry/revocation/delivery metadata, hashed tokens and idempotency keys.
5. expense_share_access - authenticated share access history.

Existing TransactionCategory and Report models are reused. The migration seeds only category reference data for existing organisations. New tenants receive the same defaults through bootstrap_tenant. Original bank transactions and statement business logic are not changed.

## APIs

All endpoints are under `/api/v1/expenses`.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | /facts | KPIs, trends, comparisons, coverage, recurring/unusual signals |
| GET | /transactions | Scoped, paginated expense/source rows; optional credits for refund review |
| GET | /source-transactions | Accessible debit lookup for refund/duplicate review |
| GET | /ai-configuration | Existing provider's non-secret status |
| POST | /suggestions | Local or explicitly consented AI categorisation suggestions |
| POST | /comparison-insights | Consented AI prioritisation of verified comparison facts |
| GET, POST | /categories | Category list/create |
| PUT | /categories/{id} | Edit category metadata/keywords |
| PUT | /transactions/{id}/review | Reviewed overlay; no original bank-value mutation |
| GET, POST | /budgets | List/create budgets |
| PUT, DELETE | /budgets/{id} | Edit/pause budget |
| POST | /budgets/check | Idempotent immediate threshold evaluation |
| GET, POST | /reports | List/generate expense reports |
| GET | /reports/{id}/download | Scoped, integrity-checked original report |
| GET | /reports/{id}/preview | Structured preview data for the visual report |
| GET, POST | /reports/{id}/shares | Share history/explicit share creation |
| DELETE | /shares/{id} | Revoke access/queued delivery |
| GET | /reports/{id}/html | Signed-in web view of any report as the animated HTML document |
| GET | /shared/view/{token} | Public: the web report link; renders the HTML report inline |
| POST | /shared/preview | Public: preview data for a shareable link; token in request body |
| POST | /shared/open | Public: file download for a shareable link; token in request body |

## Changed files

New backend files:

- app/models/expenses.py
- app/api/routes/expenses.py
- app/services/expenses.py
- app/services/expense_review.py
- app/services/expense_budgets.py
- app/services/expense_reports.py
- migrations/versions/20261212_b1aa949d3b29_expense_management.py
- tests/test_expenses.py

Integrated backend files: app/models/__init__.py, app/models/system.py, app/main.py, app/database/session.py, app/services/seed.py, app/services/intelligence.py, app/automation/handlers.py and app/scheduler/scheduler.py.

New frontend files:

- src/pages/Expenses.tsx
- src/services/expenses.ts
- src/features/expenses/ExpenseCharts.tsx
- src/features/expenses/ExpenseTransactions.tsx
- src/features/expenses/ExpenseBudgets.tsx
- src/features/expenses/ExpenseReports.tsx
- tests/expenses.test.tsx

Integrated frontend files: src/app/App.tsx and src/layouts/AppLayout.tsx.

## Verification completed

- 22 expense backend tests passed in the final module run: multiple banks/currencies, month comparisons, verified/pending/sandbox treatment, immutable source overlays, custom categories, refunds, duplicate decisions, AI unavailable/evidence rejection, recurring/unusual signals, budget idempotency/delivery/scope, all three report formats, sharing confirmation/authentication/expiry/revocation/audit, recipient/tenant isolation, role/account grants and formula escaping.
- 80 backend regression tests passed across expenses, SaaS account access, banking workbench, statement parsing and named schedules. Later targeted changes received focused checks, followed by the final 22-test expense run.
- Full frontend suite: 119 tests passed across 25 files. The expense tests were rerun after comparison UI integration: 6 passed.
- Production build, TypeScript typecheck and ESLint all passed; final logs: artifacts/expense-ui-final-checks.log.
- Live read-only browser validation: six tabs at 1440px/light and 390px/dark, 12 successful views, zero JavaScript/API errors, zero page overflow, zero expense POST actions. Category and budget forms were opened and cancelled. Artifact: artifacts/expense-browser-report.json.
- Schema migration applied and Alembic check clean.
- No real external AI request, SMTP delivery, bank authentication, financial fixture creation or share creation was performed in the application database during validation.

## Practical limits

- Analysis rejects an accessible source pool above 50,000 records instead of returning partial totals; a paginated/SQL aggregation implementation is needed for larger organisations. Lookback includes comparison/YTD context, so a narrow display period alone does not always reduce that source pool.
- No implicit or optional FX conversion is implemented: every currency is reported separately, including when exchange rates are missing.
- Transfer matching cannot prove ambiguous, cross-currency or unavailable-counterpart transfers. Review decisions cover those cases.
- Recurring/subscription/anomaly signals require human review and do not claim proof of a merchant contract or fraud.
- AI/email depend on configured providers and explicit user actions/preferences. Automated budget checks require the running worker/scheduler.
- Budget scopes do not silently expand to newly added accounts. Historical budget-limit revisions are not reconstructed for reports.
- Shareable links are bearer links: whoever holds the link can open the report; the web report link carries the token in the URL path, so it also appears in server access logs and browser history until expiry or revocation. Keep expiries short for sensitive reports and revoke when no longer needed. Expiry/revocation cannot undo copies already delivered.
- Reports generated before 12 December 2026 have no preview companion; the preview endpoint asks for the report to be generated again.
