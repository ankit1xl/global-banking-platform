# Reconciliation workflow

1. Upload or collect a bank statement. Unlock the PDF once for its account. Extraction retains original values and flags uncertain parsing.
2. Open the statement and verify dates, opening/closing balances and bank rows. A screenshot is supporting evidence; a balance-only image does not supply transaction history.
3. Open the reconciliation result. Statement integrity checks opening + credits - debits against closing. Internal cash-book matching is a separate, optional comparison against your accounting or ERP ledger.
4. Import the cash-book for the same bank account. Import automatically queues checks for validated statements affected by new rows. Alternatively run a fresh check from the detail page. Original runs remain in history.
5. Review suggested pairs, then exceptions. Confirm/reject decisions are audited. Rejection exposes the unmatched sides for further review. A manual pair cannot reuse a side in the same run, must share currency/account, and must fall in the run's date window. Different amounts require a reason and keep an amount-difference exception.
6. Resolve/ignore an exception only with a reason. This records a review decision; it does not change bank data or create a transaction match. Reopen mistakes with a new reason.

## Result meanings

- Bank rows only: verification evidence is missing. Neither statement balances nor a cash-book were checked; the result cannot certify reconciliation.
- Statement integrity: bank statement totals checked; individual bank records are not matched to internal books until those are imported.
- Bank + cash-book: both sets were compared. Suggested matches and unresolved differences still require review. Balance verification may separately be unavailable if no statement figures were supplied.
- A missing balance difference is **not checked**, not zero. Match rate is unavailable when there is no cash-book.

The bank-transactions tab shows current account rows for the run period, with dates, debit/credit, running balance and original statement links. Counts at the top belong to the saved check. When new evidence becomes available, run a fresh check rather than treating old results as current. Manual review counters refresh after decisions. Historical runs that lack both statement and cash-book evidence are presented as incomplete even if an older engine stored "balanced".
