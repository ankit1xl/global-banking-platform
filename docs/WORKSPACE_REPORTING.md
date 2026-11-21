# Table exports, balance monitoring and delivery visibility

## Bulk exports

Jobs (including every status tab), Statements, Transactions, Balances and Audit logs have page checkboxes and a bulk toolbar. Select individual rows across pages, or explicitly select all filtered results. Changing filters clears selection; changing pages preserves it. CSV/Excel exports are authenticated, tenant-scoped and use the same account/status/search filters. Explicit IDs export those current records; stale/deleted/foreign IDs fail instead of silently omitting rows. Filtered exports are capped at 10,000 rows and record an audit event. Spreadsheet formula text is escaped. Original job payloads and SMTP secrets are never included.

Statement CSV/Excel contains metadata. Files ZIP contains unmodified originals and available saved bank screens with a manifest. ZIP supports up to 100 statements / 100 MB; saved PDF passwords are not included and protected originals remain protected. Exports fail when a required original is missing or its hash no longer matches.

## Balances

Each balance remains in its own type, currency and timestamp. Minimum targets use the existing verified eligible balance selector, which accepts bank-page observations, provider balances and validated statement closing balances. Statement opening is never an alert input. The page displays the selected comparison source/time, below-target state, unset targets and observations older than 24 hours. Current-target comparison is not proof of a fresh bank connection. Account links open the account's target, recipients and SMTP setup.

## Analytics

Analytics and Balances default to real accounts. An explicit Include demo option displays existing synthetic accounts without deleting them. Legacy API callers retain their previous default; the new pages request real-only data.

The overview explains money in/out/net, presents daily bars, historical balance trends, money-movement/category/bank/currency donuts, monthly activity and cash-book matching rates. Charts use saved records only. The view currency can change without updating organisation settings. If a single bank currency cannot be converted to the reporting currency, the initial analytics view selects that original currency. Missing-rate balance totals and history are unavailable, rather than fabricated zero balances. Rate metadata remains explicit; trend history carries forward recorded end-of-day transaction balances and is not live. Statement-only checks do not contribute to the cash-book match-rate denominator.

## Email activity

Audit logs includes Balance email delivery, account setup readiness and paginated history. Counts describe all recorded balance-email jobs for the selected account, grouped into SMTP accepted, failed, pending/retrying, skipped and cancelled. A successful generic job or saved SMTP configuration is never counted as a delivered balance report. SMTP acceptance does not prove inbox delivery. Rows expose account, timestamps, attempts, result/error and the originating job, without returning passwords or encrypted settings. Setup links open the account's SMTP details. No test mail or balance report is sent merely by viewing these pages.

## Delete selected and restore

The five bulk toolbars offer **Delete selected** to users with the appropriate write/manage permission (audit-list changes require settings management). First select rows or all filtered results. The server previews up to 10,000 exact eligible IDs; the confirmation acts only on that reviewed selection. Source records remain preserved. No permanent deletion is performed.

- Statements use their existing archive timestamp, retaining original files and transactions. They are unavailable for new statement checks while archived.
- Transactions disappear from the default Transactions list; immutable bank values, balances, analytics and reconciliation evidence remain intact.
- Finished jobs can be archived. Queued/retry/waiting jobs are cancelled before archiving. Running jobs are excluded from previews; if a selected job starts running before confirmation, the whole request fails without archiving rows. Restore never requeues cancelled work.
- Balances hides account rows from that list; it does not delete accounts or snapshots, disable monitoring, or stop mail.
- Audit events disappear from the default list only; their immutable original rows are never changed or deleted.

**Show archived** displays removed rows, with **Restore selected** to return them. Switching the archive view clears selection. Jobs switch to All jobs on that change so previously queued jobs can still be found after becoming cancelled. Bulk actions are tenant-scoped, atomic, permission checked and audited. Filters and the archive scope also apply to exports. Existing financial reports can still use preserved bank evidence, so a list removal is not a correction of the bank's transaction history.
