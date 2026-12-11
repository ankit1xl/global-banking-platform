# Add bank details and validation

The Add a bank dialog now collects bank name and country, optional SWIFT/BIC, account currencies, official website, notes and a PNG logo. The currently selected directory country is used initially. Account numbers and balances remain in the separate Add bank account flow.

SWIFT is optional. Blank input saves as null; whitespace and lowercase input are normalised. Invalid input displays a field-specific instruction with an example such as HDFCINBB. Frontend validation prevents submitting an invalid code, shared API error handling translates legacy pattern messages, and the backend returns a human-readable validation detail while preserving the existing 8/11-character rule.

Currencies are normalised and deduplicated. Website input accepts a public HTTPS URL with an optional omitted scheme; credentials, IP addresses and local hostnames are rejected. The website is stored as descriptive information and does not enable or certify an automation profile. Website/notes persist in tenant-scoped SystemSetting metadata and reappear under directory Bank details. This requires no schema migration.

Logo upload follows successful creation. If uploading fails, the dialog explains that the bank was saved and allows retrying the logo or finishing without it. Retrying retains the saved institution ID rather than creating another bank.

Verification: six backend cases and ten frontend cases passed, covering invalid and optional SWIFT, normalisation, persisted details, currencies, website validation, the country/bank picker and existing scheduling validation. Production build, TypeScript, lint, Ruff and Alembic checks are run before completion. No real bank data is created by these tests.
