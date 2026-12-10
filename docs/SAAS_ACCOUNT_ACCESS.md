# SaaS account access

The public account flow is **Register → verify email → sign in**. Each registration creates a new organisation and owner. Business records remain scoped to that organisation. New workspaces contain no demo bank data and automation starts off.

| Page | Purpose |
| --- | --- |
| `/register` | Create a private workspace and request verification |
| `/verify-email` | Verify an email link, or request another |
| `/login` | Sign in; registration and password recovery links |
| `/forgot-password` | Request a password reset |
| `/reset-password` | Choose a new password using an emailed link |
| `/profile` | Account email, verification, workspace, role and password change |

The header shows the signed-in email. **My profile & password** is available from the account menu to every signed-in role.

## Operator configuration

Account-security emails use platform SMTP in the server environment. They never read an arbitrary customer's SMTP settings. New workspaces also use this sender for target-balance warnings when they have no custom account, organisation or legacy environment sender. Configure these in ignored `backend/.env`, or deployment secrets:

```dotenv
REGISTRATION_ENABLED=true
PUBLIC_APP_URL=https://banking.example.com
AUTH_SMTP_HOST=smtp.example.com
AUTH_SMTP_PORT=587
AUTH_SMTP_SECURITY=starttls
AUTH_SMTP_FROM=accounts@example.com
AUTH_SMTP_USERNAME=accounts@example.com
AUTH_SMTP_PASSWORD=your-provider-app-password
```

`PUBLIC_APP_URL` is a trusted fixed origin, not a request Host header. Development can use `http://127.0.0.1:8000`. Production requires HTTPS and `COOKIE_SECURE=true`. SMTP supports STARTTLS or SSL/TLS. The background worker must run to deliver mail; account-security email continues when bank automation is paused.

For this local installation, the existing operator sender was copied into the separate ignored platform-email environment. Credentials are never returned by public auth endpoints or stored in source control.

## Security and compatibility

- Verification links expire in 24 hours; password reset links expire in 30 minutes.
- Single-use tokens are purpose-bound, email-bound and organisation-bound. The database stores hashes. Pending mail stores an encrypted payload, erased after SMTP acceptance.
- Links use URL fragments, which the page removes after reading. Generic public responses, IP limits and a persistent 60-second resend cooldown reduce account enumeration and email flooding. Resending replaces prior unused tokens.
- Resetting a password revokes all existing sessions and clears lockout. Changing an email revokes sessions and requires email verification again. Old inbox tokens cannot verify a changed address.
- Existing active users are grandfathered by the migration to preserve access. Fresh public registrations require verification. Organisation invitations keep their existing acceptance flow.

Run `.venv/Scripts/python.exe -m alembic upgrade head` from `backend`. Business data is retained.

This change provides SaaS account access and tenant onboarding. Subscription billing, production hosting and remote customer-facing bank-browser infrastructure are separate capabilities; bank automation still runs on the local desktop.
