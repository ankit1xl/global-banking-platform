"""Text-based PDF parser (PyMuPDF).

Strategy 1: PyMuPDF table detection → generic table normaliser.
Strategy 2: line-based extraction for statements drawn without table rulings.
Scanned PDFs are not guessed at: they are routed to OCR (optional) / manual review.
"""
from __future__ import annotations

import re
from typing import Any
from datetime import datetime

import fitz
from app.core.config import get_settings

from app.statements.normalize import NormalizedStatement, detect_header, normalize_table
from app.statements.parsers.base import ParseInput, ParserUnavailable, StatementParser

_LINE_DATE = re.compile(r"^(\d{1,2}[/\-. ](\d{1,2}|[A-Za-z]{3})[/\-. ]\d{2,4}|\d{4}-\d{2}-\d{2})\s+(.*)$")
_AMT = r"\(?-?[\d,]+\.\d{2}\)?(?:\s?(?:Cr|Dr|CR|DR))?"
_TAIL = re.compile(rf"(.*?)\s+({_AMT})(?:\s+({_AMT}))?(?:\s+({_AMT}))?\s*$")


class PdfParser(StatementParser):
    name = "generic_pdf"
    formats = ("pdf",)

    def parse(self, data: ParseInput) -> NormalizedStatement:
        try:
            doc = fitz.open(stream=data.content, filetype="pdf")
        except Exception as exc:
            raise ParserUnavailable("PDF could not be opened", status="failed") from exc
        with doc:
            if doc.needs_pass:
                if not data.password or not doc.authenticate(data.password):
                    raise ParserUnavailable("PDF is password protected", status="needs_review")
            text_chars = sum(len(p.get_text("text").strip()) for p in doc)
            if text_chars < 30:
                # Optional local OCR. No document is sent to an external service.
                try:
                    texts = []
                    for page in doc:
                        textpage = page.get_textpage_ocr(language="eng", dpi=200, full=True,
                            tessdata=str(get_settings().ocr_tessdata_dir))
                        texts.append(page.get_text("text", textpage=textpage))
                    result = self._lines(doc, data, page_texts=texts)
                    if not result.rows:
                        raise ValueError("No reliable OCR transactions")
                    result.warn("local_ocr", "Extracted with local OCR; verify figures against the original statement")
                    return result
                except Exception:
                    raise ParserUnavailable("Scanned PDF needs local Tesseract OCR and manual verification",
                                            status="needs_ocr") from None
            table_rows = self._tables(doc)
            if table_rows and detect_header(table_rows):
                result = normalize_table(table_rows, account_currency=data.account_currency)
                if result.rows:
                    return result
            positioned = self._positioned(doc, data)
            if positioned is not None:
                return positioned
            return self._lines(doc, data)

    @staticmethod
    def _tables(doc: fitz.Document) -> list[list[Any]]:
        rows: list[list[Any]] = []
        header: list[Any] | None = None
        for page in doc:
            try:
                tables = page.find_tables()
            except Exception:
                continue
            for t in tables.tables:
                extracted = t.extract()
                if not extracted:
                    continue
                if header is None:
                    header = extracted[0]
                    rows.extend(extracted)
                else:
                    start = 1 if [str(c).strip() for c in extracted[0]] == [str(c).strip() for c in header] else 0
                    rows.extend(extracted[start:])
        return rows

    @staticmethod
    def _positioned(doc, data):
        """HDFC text exports place each cell on a separate text line; use geometry."""
        rows = [["Date", "Narration", "Reference", "Value date", "Debit", "Credit", "Balance"]]
        for page in doc:
            words = page.get_text("words")
            anchors = []
            for label in ("Date", "Narration", "Chq./Ref.No.", "Value", "Withdrawal", "Deposit", "Closing"):
                matches = [w for w in words if w[4] == label]
                if not matches:
                    anchors = []
                    break
                anchors.append(matches[0])
            if len(anchors) != 7 or max(w[1] for w in anchors) - min(w[1] for w in anchors) > 3:
                return None
            if any(anchors[i][0] >= anchors[i+1][0] for i in range(6)):
                return None
            header_y = max(w[3] for w in anchors)
            boundaries = [anchors[0][2] + 5, anchors[2][0] - 8, anchors[3][0] - 5,
                          anchors[4][0] - 5, anchors[5][0] - 8, anchors[6][0] - 8]
            stops = [w[1] for w in words if w[1] > header_y and w[4] in ("STATEMENT", "Generated", "Page")]
            bottom = min(stops) if stops else page.rect.height
            starts = sorted([w for w in words if header_y < w[1] < bottom
                and (w[0]+w[2])/2 < boundaries[0] and re.fullmatch(r"\d{2}/\d{2}/\d{2,4}", w[4])], key=lambda w:w[1])
            for index, start in enumerate(starts):
                end = starts[index+1][1] - 1 if index+1 < len(starts) else bottom
                cells = [[] for _ in range(7)]
                for word in sorted(words, key=lambda w:(round(w[1], 1), w[0])):
                    if start[1]-1 <= word[1] < end:
                        x = (word[0]+word[2])/2
                        column = sum(x > boundary for boundary in boundaries)
                        cells[column].append(word[4])
                row = [" ".join(cell) for cell in cells]
                # Never infer debit/credit from narration or a missing amount column.
                if not row[1] or not re.fullmatch(_AMT, row[6]) or not (row[4] or row[5]):
                    return None
                if any(value and not re.fullmatch(_AMT, value) for value in row[4:6]):
                    return None
                rows.append(row)
        if len(rows) == 1:
            return None
        text = "\n".join(page.get_text("text") for page in doc)
        summary = re.search(r"STATEMENT\s+SUMMARY\s*:-?\s*Opening Balance\s+Dr Count\s+Cr Count\s+Debits\s+Credits\s+Closing Bal\s+([\d,.]+)\s+(\d+)\s+(\d+)\s+([\d,.]+)\s+([\d,.]+)\s+([\d,.]+)", text)
        if summary:
            rows.insert(1, ["", "Opening balance", "", "", "", "", summary[1]])
            rows.append(["", "Closing balance", "", "", "", "", summary[6]])
        result = normalize_table(rows, account_currency=data.account_currency)
        if summary:
            from app.statements.normalize import parse_amount
            if (result.total_debits != parse_amount(summary[4]) or result.total_credits != parse_amount(summary[5])
                    or sum(r.debit > 0 for r in result.rows) != int(summary[2])
                    or sum(r.credit > 0 for r in result.rows) != int(summary[3])):
                result.arithmetic_valid = False
                result.warn("pdf_summary_mismatch", "Extracted rows do not match the bank statement summary")
        period = re.search(r"From\s*:\s*(\d{2}/\d{2}/\d{4})\s+To\s*:\s*(\d{2}/\d{2}/\d{4})", text)
        if period:
            start, end = (datetime.strptime(period[i], "%d/%m/%Y").date() for i in (1, 2))
            if start <= end and all(start <= r.booking_date <= end for r in result.rows):
                result.period_start, result.period_end = start, end
        if result.running_balance_breaks or result.arithmetic_valid is not True:
            result.warn("pdf_position_review", "PDF column extraction requires review against the original")
        return result

    def _lines(self, doc: fitz.Document, data: ParseInput, *, page_texts=None) -> NormalizedStatement:
        """Fallback: Date  Description  [Debit/Amount]  [Credit]  Balance — the last amount is the balance."""
        header = ["Date", "Description", "Amount", "Balance"]
        rows: list[list[Any]] = [header]
        pre: list[list[Any]] = []
        texts = page_texts if page_texts is not None else (page.get_text("text") for page in doc)
        for text in texts:
            for line in text.splitlines():
                line = line.strip()
                m = _LINE_DATE.match(line)
                if not m:
                    if re.search(r"opening balance|brought forward", line, re.I):
                        pre.append([line])
                    continue
                tail = _TAIL.match(m.group(3))
                if not tail:
                    continue
                amounts = [a for a in tail.groups()[1:] if a]
                desc = tail.group(1)
                if len(amounts) == 1:
                    rows.append([m.group(1), desc, "", amounts[0]])
                    continue
                bal = amounts[-1]
                if len(amounts) == 3:  # debit credit balance
                    debit, credit = amounts[0], amounts[1]
                    amt = f"-{debit}" if debit and debit not in ("0.00",) else credit
                else:
                    amt = amounts[0]
                rows.append([m.group(1), desc, amt, bal])
        result = normalize_table(pre + rows, account_currency=data.account_currency,
                                 column_map={"date": 0, "description": 1, "amount": 2, "balance": 3},
                                 header_index=len(pre))
        # sign inference: when amounts are unsigned use running balance movement
        _infer_signs(result)
        result.warn("pdf_line_mode", "Extracted using line-based PDF parsing; review recommended")
        return result


def _infer_signs(st: NormalizedStatement) -> None:
    from app.statements.normalize import TOLERANCE, finalize

    prev = st.opening_balance
    changed = False
    for r in st.rows:
        if prev is not None and r.running_balance is not None:
            amt = r.amount
            if abs(prev + amt - r.running_balance) > TOLERANCE and abs(prev - amt - r.running_balance) <= TOLERANCE:
                r.debit, r.credit = r.credit, r.debit
                changed = True
            prev = r.running_balance
    if changed:
        st.warnings = [w for w in st.warnings if w["code"] not in ("running_balance_break", "arithmetic_mismatch")]
        st.running_balance_breaks = 0
        st.opening_derived = st.closing_derived = False
        finalize(st)
