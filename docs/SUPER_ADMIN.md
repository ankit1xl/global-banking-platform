# SaaS platform administration

Open `/super-admin` after signing in with a platform administrator account. This is separate from a workspace Owner or Admin role. Ordinary tenant APIs cannot grant the platform flag.

Super Admin has a separate platform layout, navigation and profile under `/super-admin/profile`. Organisation banking pages redirect platform administrators back to the platform panel, and organisation management APIs reject platform sessions. Cross-tenant work uses the explicit platform APIs. The internal `platform-administration` container exists only for database ownership and is excluded from customer organisation listings and counts.

The panel provides:

- Live tenant, user, bank, statement and job counts, with no fabricated revenue or combined currency balances.
- Workspace creation, search, profile editing, suspension, archiving and restoration. Creating a workspace emails its owner a verification link and applies the default signup plan. No banking jobs start automatically.
- Explicit tenant data views for users, masked bank accounts, statements, transactions, jobs and audit entries. Original statement downloads and captured bank images check both tenant and resource IDs. Access is audited.
- User roles, activation, session revocation and account link emails. Platform administrator accounts and the last active workspace owner are protected.
- Plan creation/editing, retirement, manual subscription assignment, trial/active/past-due/cancelled states and optional expiry.
- Enforced bank, user seat and original statement storage limits. Blank limits mean unlimited. Invitations reserve seats. Lowering limits preserves records and prevents additional capacity use.
- Registration control, default signup plan, platform name/support contact and encrypted platform SMTP configuration. SMTP passwords are write-only. The connection check authenticates without sending an email.
- An append-only platform audit trail, including tenant data access and configuration changes.

Suspending or archiving revokes sessions, cancels pending jobs and requests cancellation of running work. Resuming permits a fresh login and new jobs; cancelled jobs do not restart. Active platform administrator workspaces cannot be disabled. Inactive/expired subscriptions block business APIs, job claiming and scheduling; the account profile and own subscription API remain accessible. A running network request may finish before its next cancellation checkpoint.

Storage limits cover original statement files only, not screenshots, reports or database size. A duplicate original file does not consume capacity again. Subscription prices are configuration: payment processing, invoices, tax calculation and payment webhooks are not connected, and no charges are collected by this panel.

## Provision a platform administrator

Run from `backend` on the application host:

```powershell
.\.venv\Scripts\python.exe -m app.cli create-platform-admin --email your-owned-email@example.com --name "Platform Administrator"
```

The operator command creates a separate administration workspace and generates a random password, displayed once. It refuses to promote or overwrite an existing account. Change the password under My profile after the first sign-in. For the local demo an operator-provisioned account may be used before configuring an owned email; a real owned address is needed for email-based recovery. Credentials are never written into tracked files or the audit trail.

Apply migrations before restarting API, workers or scheduler:

```powershell
.\.venv\Scripts\python.exe -m alembic upgrade head
```

Use `PUBLIC_APP_URL` for the trusted public origin and `AUTH_SMTP_*` for the initial server sender. An encrypted sender saved in Super Admin overrides account security/default balance mail, without exposing it to tenant administrators. A customer's explicitly configured SMTP sender takes precedence for its banking mail.

Cross-tenant administration is intentionally explicit; it does not impersonate tenant users or expose bank passwords, customer IDs, encrypted credentials, sessions or account tokens.
