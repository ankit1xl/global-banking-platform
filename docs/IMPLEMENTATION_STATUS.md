# Implementation status

_Last updated: 12 Dec 2026. Earlier verification figures below describe the original implementation._

## Automation-first connections (12 Dec 2026)

Adding an account now records it; collection starts only after a **connection method** is chosen and
authorised. Four methods are modelled honestly per bank (`backend/app/integrations/methods.py`):
**official bank API**, **Account Aggregator (India, RBI-regulated)**, **permitted browser automation**, and
**manual upload** (always available). Each method reports real availability, status and reason — nothing is
faked as available when it is not.

- **India Account Aggregator adapter implemented** (`backend/app/integrations/providers/india_aa.py`,
  code `india_account_aggregator`) against the Setu AA Gateway consent → data-session → fetch flow. The
  user shares **only a mobile number**; consent is approved by the user in their own AA app. **No
  net-banking password is collected and no OTP/MFA is bypassed.** Current balance and signed
  credit/debit transactions are read through the regulated flow; a pending data session defers the job
  (`DataNotReady`) without consuming a retry. Status: **implemented, unverified** — needs a licensed
  AA/TSP (Setu) sandbox contract and `SETU_AA_*` credentials to run live.
- Health is now honest: an account/connection is `healthy` only after a verified live sync within 48h;
  otherwise degraded/failing/unknown/`not_applicable` (manual-only accounts are `not_applicable`, never
  "healthy"). Migration `b7c8d9e0f1a2` adds the per-account automation columns, `connection_method` /
  `environment`, balance `verification_status`, the single-active-collect-job partial unique index, and a
  **data fix** resetting any unverified `healthy` rows.
- The scheduler only collects accounts whose method is an authorised **remote** method; manual-upload
  accounts are never auto-collected. Per-account cron is supported.
- **HDFC today:** official API = *awaiting bank approval*; browser automation = *not permitted* (no written
  permission on retail NetBanking); the live path is **Account Aggregator**. The existing HDFC account
  (bhushan sakhare, ••••0127, Savings, India, INR) is preserved and sits on manual upload until an AA
  consent is completed. The platform does **not** auto-fill a customer ID/password or drive the HDFC login
  page — that would require storing the primary banking password and bypassing security controls, which is
  refused by design.

New endpoints: `POST /accounts/{id}/automation/action`, `POST /accounts/{id}/sync`,
`GET /accounts/{id}/sync-history`, `GET /accounts/{id}/connection-methods`,
`POST /accounts/{id}/connection-method`, `POST /accounts/{id}/authorize`,
`POST /accounts/{id}/authorize/verify`, `GET /banks/connection-methods`, `POST /webhooks/aa/setu`
(disabled unless `SETU_AA_WEBHOOK_TOKEN` is set).

Verification of this update: backend `pytest` → **85 passed** (includes 18 new automation-first tests using
an in-process Setu fake — no real credentials or network). Frontend `vitest` → **32 passed**; `tsc`
(strict), ESLint and `vite build` all clean. Migration `b7c8d9e0f1a2` applied to `gbp` (backup taken first)
and upgrade/downgrade verified on `gbp_test`.

## Simplified setup and real-data-only operation

The Automation page also has a prominent **Open bank browser now** button. It selects the real account and calls the existing official-browser login API directly; no saved schedule is needed, and it does not enable the master schedule. The selected bank's QR/manual authentication preference is respected. The request's actual progress and failures are shown on the page. **Start** in the schedule table still means start following the saved time, not open a browser immediately. Transient DNS/network failures now have a separate `bank_network_unavailable` error instead of incorrectly marking a bank profile unsafe. Private-address/unreviewed-domain guards remain enforced. Focused browser-button/scheduling UI checks: **7 passed**; browser network/QR regression checks: **3 passed**; typecheck, lint and build passed.

The current local installation uses `system_settings.automation_mode = {"named_only": true}`. Legacy organisation/per-account cron schedules do not automatically collect accounts in this mode. Manual checks remain explicit actions. The existing schedule storage and PostgreSQL queue are unchanged.

- `/automation` now uses one setup flow: select real accounts, choose frequency/time/time zone, **Save**, then explicitly confirm **Start**. Saving or editing a bank schedule stores it stopped. **Check now** also requires confirmation. Technical settings are under **More options**; account detail links to the same setup instead of enabling automation while saving.
- The API defaults new schedules to disabled. A daily schedule no longer fails validation because a previously selected weekly day list was cleared. Validation messages identify the field to fix, rather than showing only “Request validation failed”.
- Automatic collection was switched off on the user's request. At the final database check: **1 real account, 0 visible demo accounts, no next automatic check, 0 running bank jobs**. Ten demo accounts were archived; real account records and SMTP/bank configuration were preserved.
- `ALLOW_DEMO=false` is set locally and is now the default in configuration, the example environment and the setup script. Retained demo accounts, transactions, balances, providers, reports, illustrative FX rates and associated job/notification results are filtered from normal ORM reads and aggregates. Asking for `include_demo=true` does not expose them when demo mode is disabled. Audit history remains preserved.
- The dashboard requests real data, has no demo-loading shortcut, and shows empty states instead of empty balance/activity charts. Demo settings are hidden while demo mode is disabled. The “Bank accounts” figure counts stored accounts and does not imply a verified bank connection.

Verification: **23 backend schedule/data-mode tests passed**, followed by **28 scheduler/safe-setup regression tests passed** (overlapping runs). The final frontend suite passed **76 tests across 13 files**. Typecheck, lint and production build passed. Both `/` and `/automation` returned HTTP 200, and API/database health was `ok` after restart.

## December scheduling, email and access update

The existing `/automation`, `/accounts`, `/reports` and `/settings` pages now include:

- Named multi-account schedules with country/IANA time-zone selection, interval/daily/weekly/monthly/custom cron frequencies, start/end dates, execution windows, pause/enable switches, manual execution and history. The IANA catalogue includes over 150 countries; scheduling uses UTC persistence and local-time calculations. Non-existent DST wall times are skipped; repeated wall times run once. Monthly dates missing from a month are skipped.
- Account editing from both the list and detail page using one shared form. Identifiers remain encrypted and numbers masked; account IDs, snapshots and transactions are preserved. Currency changes are refused when financial history exists. Deletion archives records, retains history and refuses active jobs.
- Organisation SMTP settings, encrypted secrets, connection testing, queued test emails and actual delivery history. Existing per-account senders remain supported; the organisation sender is inherited when no account override exists. Saving SMTP settings never sends email by itself.
- Scheduled email reports with account selection, recipients/CC, time zone, preview/download, send now, attachment format and delivery history. Existing report builders generate actual database attachments. Duplicate-transaction and balance-alert report types have been added.
- A Users table with separate name, email, role, actual last sign-in, status and actions. Editing supports account grants and reduced role permissions, activation/revocation and activity. Invitations use encrypted queued links, hashed single-use tokens and a 48-hour expiry. Role grants cannot exceed the administrator's own permissions. Account-restricted users cannot manage organisation-wide SMTP, users or schedules.
- Stateful balance alert rules with minimum/target/maximum thresholds, change and stale-evidence detection, configurable freshness/cooldown, recovery records, in-app notifications and email delivery history. Enable **Use stateful balance alerts** to use this policy. Existing per-sync balance reports remain available; financial email selection now rejects stale/unverified/future evidence in both modes.

### Persistence and execution

Migrations `e1f2a3b4c5d6` and `f2a3b4c5d6e7` add `schedules`, `schedule_accounts` and `balance_alerts`, their foreign keys, tenant indexes and deduplication constraints. SMTP, alert configuration, invitation state and scheduler heartbeat extend the existing tenant-bound `system_settings`; executions and delivery history extend `automation_jobs`. No second worker or scheduler service is needed.

The existing APScheduler heartbeat takes a PostgreSQL advisory transaction lock. Named schedules persist their next/previous execution, enqueue per-slot idempotent jobs and survive backend restarts. Named account schedules take precedence over the organisation/legacy per-account schedule for those accounts. The organisation master switch and account automation switches still apply to automatic bank collection; report email schedules run independently. Existing account locks, cancellation, authentication pauses and stale-job recovery remain in use. Named schedules support attempt limits, exponential retry delays and per-attempt timeout settings. `/api/v1/scheduler/health` reports a persisted heartbeat, not merely whether a setting is enabled.

SMTP acceptance is recorded only after the provider accepts a message. A stable Message-ID and persisted per-recipient acknowledgements prevent resending already accepted recipients on ordinary partial-delivery retries. SMTP and PostgreSQL cannot provide an atomic commit: an abrupt crash between provider acceptance and acknowledgement persistence can still cause a duplicate submission. Inbox delivery/bounces require provider-specific delivery events; `accepted_by_smtp` is not proof of inbox placement. Cancellation cannot recall an email already submitted.

### Configuration

1. **Settings → SMTP & email:** obtain your provider's host, port, encryption method and username; create its app password where required. Enter From/Reply-To details, enable email and save. Test the saved connection, then queue a test email and inspect delivery history. No credentials have been invented or live provider delivery claimed.
2. **Accounts → Edit:** confirm the account identity, time zone and target. Connect through the supported bank/provider flow. **Automation → Account schedules → Create schedule:** select accounts, country/time zone, frequency, dates and retry settings. Enable the organisation master and each account's automation. Inspect history and complete official bank authentication when requested.
3. **Accounts → Set balance target:** save the minimum, recipients and email switch. Under **Automatic balance alert rules**, enable stateful alerts, choose target/maximum, freshness period, cooldown, change/stale conditions and recovery notifications. Alert history shows evidence, recipients, delivery and resolution.
4. **Reports → Scheduled email reports:** select the database report type, accounts, format, schedule and recipients/CC. Preview the attachment, then Send now or enable its schedule. Blank report periods use the existing report type's rolling/current period; daily/weekly/monthly summaries follow their local current period. Other report types support explicit start/end dates.
5. **Settings → Users:** Add user creates an account with an initial password; Invite user queues an email activation link. Manage changes account grants and permissions within the selected role. Deactivation revokes sessions and outstanding invitations. A changed invitation email requires resending the invitation.

Bank passwords, PINs and OTPs are no longer persisted by the browser-login API. The migration removes legacy saved bank passwords while preserving encrypted Customer IDs. Enter bank authentication only in the official bank window/app. Existing saved-password tests have been updated to assert rejection of storage and empty password arguments in the browser worker; the original security checks have been retained. Bank-specific retrieval still requires a reviewed supported profile and permission; a visible login window does not prove a successful sync.

### Windows CMD

Production-style local demo (one origin, frontend + API + worker + scheduler):

```cmd
cd /d C:\xampp\htdocs\global-banking-platform
npm run build
scripts\start-browser.cmd
```

Open `http://127.0.0.1:8000`. Keep the backend running; schedules run with the browser closed, but a machine that is shut down cannot execute jobs.

Separate development terminals:

```cmd
cd /d C:\xampp\htdocs\global-banking-platform\backend
.venv\Scripts\alembic.exe upgrade head
.venv\Scripts\python.exe main.py
```

```cmd
cd /d C:\xampp\htdocs\global-banking-platform\frontend
npm run dev
```

Development frontend: `http://127.0.0.1:5173`. API documentation: `http://127.0.0.1:8000/api/docs`.

### API additions and changes

- `GET /api/v1/schedule-options`, `GET /api/v1/scheduler/health`.
- `GET/POST /api/v1/schedules/{automation|report}`, `PUT /api/v1/schedules/{kind}/{id}`, `POST .../{id}/run`, `GET .../{id}/history`, `POST /api/v1/schedules/report/{id}/preview`.
- `GET/PUT /api/v1/settings/email/smtp`, `POST .../test`, `POST .../send-test`, `GET /api/v1/settings/email/history`.
- `POST /api/v1/users/invite`, `POST /api/v1/users/{id}/resend-invitation`, `POST /api/v1/users/invitation/accept`, `GET /api/v1/users/{id}/activity`; expanded user PATCH access validation.
- Expanded account PATCH and monitoring GET/PUT; `GET /api/v1/accounts/{id}/balance-alert-history`; account details expose a change between comparable verified snapshots when available.

### Verification of this update

- Initial full backend run: **290 passed, 1 failed, 1 error** across 292 collected tests. The failure was a duplicate account number in a newly added test fixture; the error was a missing frontend assets directory during a concurrent build. The fixture now uses a distinct account number, and API startup tolerates an absent frontend assets directory. The affected cases passed on rerun.
- Backend regression rerun: **147 passed** across named schedules, browser authentication, monitoring, account mail, automation and statement-session review.
- Final backend integration/security rerun: **45 passed**, including time zones and DST, country catalogue, database persistence, tenant and account isolation, role permissions, invitation acceptance, stale/unverified balance rejection, report delivery, SMTP partial-acceptance retries, existing authentication/security tests, reviewed scheduled observation and the existing end-to-end workflow. These reruns overlap; their counts are not a new full-suite total. The final source was not rerun as one complete backend-suite invocation.
- Frontend: **74 passed** across 13 test files. TypeScript typecheck, ESLint and the production build passed. Regression checks also caught and fixed a modal focus-reset issue and preserved existing wrapped-input label associations while adding automatic labels for direct controls.
- Additional final integration check: **1 passed** for threshold breach → durable email job → SMTP acknowledgement → recovery notification, verifying both emails and their persisted recipient acknowledgements.
- Backend Ruff checks passed. Both migrations are applied to the local application database; `alembic check` reports **No new upgrade operations detected**.
- Local database inspection confirmed **0 legacy saved bank-password fields**. The updated website returned HTTP 200 and `/api/v1/health` returned `status=ok`, `database=true`.
- SMTP tests use mocked transports. No live email provider or real bank retrieval has been asserted as verified by these tests. Existing upstream deprecation warnings remain.

Execution windows currently cover a single local day and must start before they end. Account-restricted users intentionally receive 403 for organisation-wide schedule administration. SMTP crash-window/inbox-delivery limitations and bank authentication requirements are described above.

## Environment found

Windows 10 Pro · Python 3.12.4 · Node 24.14.0 · npm 11.9.0 · Git 2.52 · PostgreSQL 17.10 (service running) ·
**Rust/Cargo not installed** (needed only for the desktop installer).

## Phases

| Phase | State |
|---|---|
| 1 Foundation — structure, config, PostgreSQL role/databases, auth, models, migrations, layout | ✅ done |
| 2 Banking management — countries, institutions, providers, accounts, connections, encrypted credentials | ✅ done |
| 3 Automation engine — queue, worker, scheduler, retries, monitoring UI | ✅ done |
| 4 Statement processing — download/upload, PDF/Excel/CSV extraction, normalisation, duplicates, balances | ✅ done (OCR: see below) |
| 5 Reconciliation — engine, verification, exceptions, decisions, reports | ✅ done |
| 6 Dashboard/analytics/notifications/audit | ✅ done |
| 7 Web + desktop delivery | ✅ web · ⚠️ desktop source complete, installer not built (no Rust) |
| 8 QA | ✅ all suites passing, builds succeed |

## Test results (actually executed)

- Backend: `pytest` → **67 passed**; `ruff --select F,E9` → clean.
- Frontend: `vitest` → **26 passed**; `tsc --noEmit` (strict) → 0 errors; ESLint → clean; `vite build` → success.
- Migrations applied to `gbp` and (per test session) `gbp_test`.
- Live run: 51 automation jobs succeeded on the demo environment; all 36 GET endpoints 200; responsive and
  dark-mode screens inspected.

## Bugs found and fixed during verification

1. Reconciliation auto-confirmed a pairing that only became "unique" after an ambiguous rival was taken —
   ambiguity is now judged against the pre-pass candidate pool.
2. `75.25Cr` amounts weren't parsed (regex word boundary).
3. Failed-login counters/audit rows were rolled back with the 401 response — now committed first.
4. `FOR UPDATE` with eager outer joins (User.role, Statement.file) failed — inner join / narrow lock.
5. Non-IP client hosts crashed INET inserts — validated.
6. Frontend refresh promise could be reused stale; a retried 401 didn't clear the session.
7. `GET /automation` returned 500 (`dict()` on a Result) — found in the browser, fixed, regression test added.
8. Reconciliation reported cash-book entries from the ±tolerance padding (neighbouring periods) as
   unmatched — padding is now candidate-only; regression test added.
9. Balance history plotted £0 before data existed — now a gap.

## Not done / external dependencies

| Item | What is needed |
|---|---|
| Real bank connectivity | Plaid / GoCardless credentials and the verification checklist in BANK_INTEGRATIONS.md. Until then these are **implemented_unverified**. |
| India Account Aggregator | Adapter **implemented** (`india_aa.py`, Setu AA Gateway). Needs a licensed AA/TSP (Setu) sandbox/production contract and `SETU_AA_*` credentials to run live; **implemented_unverified** until then. |
| Bank-portal automation | A bank that explicitly permits it, plus verified selectors; framework is ready. |
| OCR for scanned PDFs | Optional: install Tesseract + `pytesseract`, add an OCR parser with confidence scoring; scanned files are currently routed to *Needs OCR*/manual review. |
| Desktop installer | Install Rust (MSVC) + VS Build Tools, generate icons (`npx tauri icon`), `npm run build` in `desktop/`. Optionally bundle the backend into resources. |
| Exchange-rate feed | Rates are recorded manually (demo seeds illustrative rates). A rates provider can be added as a scheduled job. |
| Browser E2E automation suite | E2E is covered at API level in pytest plus a manual Playwright pass; a scripted Playwright UI suite is a next step. |

## Next steps

1. Obtain sandbox credentials for one aggregator and complete its verification checklist.
2. Build the desktop installer once Rust is installed.
3. Add OCR parser and a scheduled FX-rate import.
4. Script the browser smoke test (setup → demo → run → dashboard) with Playwright for CI.
