# Saved bank login and advanced filters

Bank setup shows the selected bank profile's actual saved-login capability. The final Add account step embeds account-specific login setup. A reviewed profile can save an ID and optionally a password with explicit opt-in. Credentials use the existing tenant-bound AES-GCM encrypted store, and are never returned in API responses, queued job payloads or audit metadata. Identity or profile scope changes prevent password reuse. Forget saved login removes both. No OTP or QR token is stored.

Password mode reuses the saved credentials only for reviewed login selectors on the official allowed bank domains. QR mode does not decrypt or submit saved credentials. Bank-required OTP, CAPTCHA, app approval and session expiry still apply. Profiles without reviewed password fields do not offer password saving. Adding a bank directory entry alone does not create a working portal adapter.

Accounts: bank, country, currency, connection status, health, account type, added dates and name/bank/sync/added-date/balance ordering. Added dates refer to this app, not bank account opening dates.

Statements: account, bank, country, currency, processing status, period overlap, source, original filename and format. Export uses the same extra statement filters; original file downloads remain unchanged.

Transactions: country, bank, account, currency, source, verification, booking dates, amounts, direction, category and status. Sorting is available explicitly. Country filtering also applies to table exports.

Banks: existing country, search, method and availability plus supported currency and current-tenant account presence.

Balances and analytics retain country/bank/account/currency/date and multi-account filters, with explicit balance ordering and reset. Different currencies are not converted or totalled together; select one currency when comparing amounts.
