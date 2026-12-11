# Account balance monitoring

On **Bank Accounts**, each row has a **Balance target** column and **Set balance target** button. The button opens that account's monitoring form without leaving the list. The same form remains available on the account detail page. Users without account-write access can view the form but cannot save changes.

Open an account and use **Balance target & alerts**. Set the minimum balance in the account currency, the verification wait (60–720 seconds), and that account's email recipient(s). Enabling email requires a target and at least one valid recipient. Saving the target and monitoring settings is atomic. Turn email off before clearing the target to disable monitoring. Changes to the verification wait apply to the next browser run; they cannot extend the bank's own OTP/session expiry.

New monitoring settings suppress unchanged threshold breaches by default. Enable **Repeat notifications** to retain per-run reports: an eligible run below target sends a warning; repeat reporting can also send the existing normal balance report when the target is met. The same logical run or parser callback does not send twice. Legacy saved settings without the repeat field retain their previously requested per-run policy until resaved. Email off is explicit and cancels queued alert deliveries. A blank recipient field may use the displayed organisation/user default when that option is selected. Recovery and advanced threshold rules follow their own configured options. See [Banking workbench](BANKING_WORKBENCH.md) for the current UI and approval flow.

The next successful collection downloads the original statement, queues extraction, records dated balances and transactions, and checks the target. A manual statement upload follows the same extraction and alert path. **Statements → Extract pending statements** queues up to 500 pending/unresolved documents per request, with no duplicate active extraction jobs. Review extraction status before retrying unresolved files.

Supported local parsers: text PDF, CSV, XLSX, XLS. Statement Intelligence also accepts PNG/JPEG. Scanned PDFs and images attempt local Tesseract OCR through PyMuPDF with configured English language data. Unsupported layouts or missing language data remain review/OCR states. Uncertain conventional imports stage candidate rows without financial ingestion. Open **Transactions > Review Required**, correct the rows, confirm the account/document and approve validated arithmetic; the old confirmation endpoint cannot bypass this review. Optional external OpenAI/Anthropic processing requires encrypted tenant configuration, enablement and explicit consent for the current provider/model on each document. Local extraction works without an external provider. See [Banking workbench](BANKING_WORKBENCH.md).

Only processed, arithmetically valid statement balances can trigger automatic emails. The latest eligible dated balance is used, with available/current/ledger preferred over statement closing when timestamps tie. Statement closing balances keep their date and source and are never labelled live balances. Email jobs recheck the target, enabled status and selected balance immediately before sending, skipping superseded observations. Demo accounts never send email. One email job per account/snapshot/target is queued to avoid repeated messages from reprocessing. Legacy warning-only jobs remain warning-only. SMTP delivery is at least once: a process interruption after server acceptance can lead to a duplicate on retry; Message-ID stays stable.

Configure outgoing mail on this computer in `backend/.env`:

```dotenv
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_FROM=banking@example.com
SMTP_USERNAME=your-smtp-login
SMTP_PASSWORD=your-mail-provider-app-password
SMTP_SECURITY=starttls
```

Use `SMTP_SECURITY=ssl` with the provider's TLS port for implicit TLS. Restart the backend after changing environment settings. Never enter SMTP passwords in chat or commit them. The account card reports when SMTP configuration is missing; delivery failures appear as **Account balance email** jobs in automation history. No success is reported before the mail server accepts the message. Emails contain the masked account label, balance type/date, balance and target; original statements, screenshots, OTPs and bank passwords are not attached.

**Statement images:** every PDF page can be downloaded as PNG from its statement detail page. An optional bank screen image is saved alongside the original only after a supported reviewed workflow downloads a valid statement and confirms the account identity. Login and OTP forms are excluded. Screenshots are private tenant-scoped files served only through authenticated statement endpoints with `Cache-Control: no-store`.

HDFC login/OTP currently returns to login even in a manual browser, and its authenticated statement selectors remain unverified. Configuring monitoring does not make that bank workflow operational. Live HDFC collection and its screenshot remain unverified until manual access and the statement workflow can be reviewed. Uploaded official statements can exercise the downstream processing independently.

Validation: 108 backend cases passed in the first related-suite run; the bulk-lock failure in that run was fixed. The final extraction/monitoring suite passed 33 cases, including actual local OCR, review confirmation, mismatched-currency rejection, per-account browser wait/screenshot linkage, missing-SMTP failure reporting, and mocked delivery to the configured account recipient. Eight related frontend tests and TypeScript checking passed. All SMTP sends were mocked, browser collection used synthetic data, and no real bank login was submitted during this change.

The subsequent normal-report update passed 14 backend monitoring tests and two frontend monitoring tests, covering below/equal/above target, distinct targets and recipients for two accounts, duplicate suppression, and stale-observation skipping. All delivery checks still use mocked SMTP.

## Per-account sender settings

Account detail > Balance target & alerts > Sender email / SMTP for this account lets an account editor save a separate SMTP host, port, sender, username, app password and TLS mode. Recipients remain account-specific in monitoring settings. Saved SMTP configuration is encrypted with tenant/account-bound AES-GCM; passwords are never returned or included in audit records. Leaving the password blank preserves it only for the same server, port, username and security mode. Changing that identity clears the old password unless a new one is supplied. These settings are loaded at email-job execution time. Existing environment SMTP remains a compatibility fallback only when no account sender has been saved. Saving settings does not prove delivery or automatically resend earlier failed emails; successful delivery requires a mail-server-accepted email job. Browser-observed, account-matched available balances are eligible for the same target checks.

## Scheduled website checks and email presentation

Account detail now leads with the latest bank check, followed by Automatic bank checks and Balance target & alerts. Daily bank check time accepts any time of day, with a separate account time zone. Save & enable automatic checks persists that account's daily cron, enables the shared scheduler and enables the account. It does not open a bank session immediately. Pause this account preserves its saved time. Advanced automation controls are collapsed below the primary flow. Keep the computer awake and the backend/worker running. Bank QR/OTP approvals remain interactive; once approved, a reviewed flow captures the matched balance and statement screen, checks the account target and queues its account-specific email automatically.

Scheduled jobs now include saved manual-import accounts only when they have a matching, verified account-owner observation flow and browser execution is enabled. Unreviewed/import-only, paused, disabled and disconnected accounts are excluded. Per-account and shared schedules use durable slot idempotency; an existing active browser run is reused without resuming a waiting verification. The existing desktop browser lock serializes bank windows. Schedule state exposes the real next run. Existing supported remote-provider collection behavior remains available.

Balance emails include a self-contained HTML alternative with Segoe UI / Arial fallbacks, responsive presentation tables, explicit source/date, target, shortfall or surplus, and amber/green status. User labels are HTML-escaped. Plain text is retained. No web fonts, tracking assets or bank secrets are included. Current templates embed configured bank logos and hash-verified account screenshots only from the matching collection run; see ACCOUNT_WORKFLOW_REFINEMENT.md. Latest email delivery status is displayed from the actual job result; saved SMTP alone is never shown as successful delivery. Synthetic email previews are in docs/previews/balance-warning.html and balance-target-met.html.

Validation: focused scheduler/monitoring/SMTP/template tests passed (35 cases), existing automation suites passed (36 cases), and the final session-capture suite passed (12 cases), including a scheduled QR observation through HTML email acceptance with mocked bank/SMTP. UI tests cover arbitrary account time, schedule activation, saved password privacy and delivery state. TypeScript checking and the production build passed. Desktop/mobile email and synthetic account UI were rendered locally; no real bank authentication or additional real email was initiated for these checks.

### Statement-download evidence

Automated statement downloads attempt a full-page bank screenshot before clicking Download, after matching the selected account. The image is retained only when the downloaded file validates, and is linked to the statement with its hash and collection job. Authentication fields prevent capture; input values are masked. Capture retries once. A missing image is reported in the collection result without discarding a valid statement. The monitoring screenshot toggle applies to balance-only checks; downloads always attempt evidence capture. Open statement details and use **Download bank screen** to retrieve the image.

Automatic real-account balance emails exclude demo snapshots and use the selected bank/provider observation or arithmetically validated statement closing balance. SMTP acceptance is recorded as sent only after the server accepts the recipients; this is not confirmation of inbox delivery. Statement-date balances remain labelled as such.
