# Bank directory, logos and connection setup

The fourteen UAE directory banks now ship with local PNG identity assets under `backend/assets/bank-logos`. No upload or runtime internet request is needed for these defaults. `sources.json` records source URLs and SHA-256 values. Sources are Al Etihad Payments' Aani participant directory and the official Bank of Baroda UAE and Standard Chartered media websites. The marks identify the respective banks; no bank partnership or live connection is implied.

The PNGs were inspected visually. The bank branding endpoint serves only whitelisted bundled PNGs. Email templates use the bundled identity asset automatically, with an existing organisation-specific uploaded override retained. Other/custom banks retain the optional upload control. Logos and screenshots are embedded as CID assets in email.

Add account now shows:

1. The selected country by name.
2. One bank option per equivalent name in that country, with existing account count.
3. Existing accounts across the grouped entries, including names, masked numbers, types and currency.
4. Whether a saved bank website profile exists, and whether further setup is needed.
5. Plain-language connection choices. Unconfigured services are not silently selected as the default.

The custom bank-name field appears only for an actual new/custom bank, not when a saved browser bank profile is selected. Selecting a different country clears the old bank/profile selection. The original institution IDs, account history and country boundaries are preserved.

Known matching bank profiles are attached to newly created real accounts automatically. Existing account browser status already resolves matching saved profiles. This reuses the bank's saved URL; it does not require the user to enter it for each account. A saved official login profile is distinct from reviewed statement-retrieval automation. Banks without such a profile continue to show statement upload and an explicit setup-needed message. Adding a bank name or its logo does not enable unsupported collection or bypass QR/OTP/MFA.

Connection Providers now explains upload, bank website and banking-partner routes in plain language, with a next step and setup status. Provider codes, capabilities, references, setup notes and directory refresh controls remain available under administrator details.

Verification: 16 backend cases passed, including all fourteen asset hashes/routes, automatic email branding, profile matching, bank login preservation and existing statement/SMTP cases. Thirteen bank-picker/connection UI cases passed; the final country-picker regression also passed both cases. TypeScript, ESLint, Ruff and production build are checked. Test logs are ignored local `artifacts/bank-*` files. Tests do not initiate a live bank session or send actual SMTP mail.

To refresh the bundled assets as a maintainer (requires internet access):

```bat
cd /d C:\xampp\htdocs\global-banking-platform\backend
.venv\Scripts\python.exe scripts\download_bank_logos.py
```

Review the source manifest and visual output before publishing updated branding. Existing startup/build commands are unchanged.
