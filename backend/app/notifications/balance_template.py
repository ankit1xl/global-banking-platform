"""Escaped, self-contained HTML email with table layouts for desktop and mobile mail clients."""
from html import escape
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


def balance_html(account, balance, *, below_target, alert_name=None, severity=None):
    def safe(value):
        return escape(str(value), quote=True)

    try:
        zone = ZoneInfo(account.timezone or "UTC")
    except ZoneInfoNotFoundError:
        zone = ZoneInfo("UTC")
    checked = balance.as_of.astimezone(zone).strftime("%d %b %Y, %I:%M %p %Z")
    amount = f"{balance.amount:,.2f}"
    target = f"{account.low_balance_threshold:,.2f}"
    gap = abs(balance.amount - account.low_balance_threshold)
    currency = safe(balance.currency)
    institution = getattr(account, "institution", None)
    bank_name = getattr(institution, "name", "Bank account")
    bank = safe(bank_name)
    initials = safe(''.join(part[0] for part in bank_name.split()[:3]).upper())
    country_code = getattr(account, "country_code", "") or ""
    try:
        import pycountry
        country = pycountry.countries.get(alpha_2=country_code)
        country_name = country.name if country else country_code
    except ImportError:
        country_name = country_code
    account_type = safe((getattr(account, "account_type", "") or "Account").replace('_', ' ').title())
    holder = safe(getattr(account, "holder_name", "") or account.nickname)
    title = "Your balance needs attention." if below_target else "Your balance is on track."
    if alert_name:
        title = str(alert_name)
    status = (f"{severity or 'Balance alert'} ? {alert_name}".upper()) if alert_name else ("BELOW YOUR TARGET" if below_target else "TARGET MET")
    accent, tint = ("#c2413b", "#fff1ee") if below_target else ("#147d64", "#eaf8f2")
    gap_label = "Amount below target" if below_target else "Amount above target"
    coverage = max(0, min(100, int(balance.amount / account.low_balance_threshold * 100))) if account.low_balance_threshold else 100
    source = {"browser": "Observed on your bank website", "provider": "Verified bank connection",
              "statement": "Validated bank statement"}.get(balance.source, "Verified balance record")
    note = ("This is the statement closing balance for the date shown, not a live balance."
            if balance.balance_type == "statement_closing" else
            "This report reflects the verified balance at the time shown. Your balance may have changed since then.")
    action = ("Review this account and restore the balance to your minimum target."
              if below_target else "Your recorded balance meets the minimum target you set. No low-balance action is needed.")
    if alert_name:
        action = "Your named alert rule matched this verified balance. Review the account and the source evidence."
        gap_label = "Difference from rule amount"
    return f'''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>{safe(title)}</title></head>
<body style="margin:0;padding:0;background:#edf1f6;color:#17263b;font-family:'Segoe UI',Arial,Helvetica,sans-serif;-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">{safe(status)} &bull; {currency} {amount} &bull; {safe(account.nickname)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#edf1f6"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="620" cellspacing="0" cellpadding="0" style="width:100%;max-width:620px">
<tr><td style="padding:0 8px 18px;font-size:12px;font-weight:800;letter-spacing:3px;color:#263b56">MERIDIAN <span style="font-weight:400;letter-spacing:1px;color:#7c8899"> / BANKING INTELLIGENCE</span></td></tr>
<tr><td style="background:#10243d;border-radius:20px 20px 0 0;padding:32px 28px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td style="color:#aebdd0;font-size:11px;letter-spacing:2px">AUTOMATED ACCOUNT MONITOR</td><td align="right" style="color:#aebdd0;font-size:11px">BALANCE ALERT</td></tr></table>
<p style="margin:26px 0 14px"><span style="display:inline-block;background:{tint};color:{accent};border-radius:6px;padding:8px 12px;font-size:10px;font-weight:800;letter-spacing:1.5px">{safe(status)}</span></p>
<!--bank-logo--><div style="margin:0 0 16px;color:#fff;font-size:20px;font-weight:800">{initials}</div><p style="margin:0 0 16px;color:#fff;font-size:28px;font-weight:800">{bank}</p>
<h1 style="margin:0;color:#ffffff;font-size:32px;line-height:1.25;font-weight:700;letter-spacing:-0.8px">{safe(title)}</h1>
<p style="margin:14px 0 0;color:#b7c7da;font-size:14px;line-height:1.7">{bank}<br><strong style="color:#ffffff">{safe(account.nickname)}</strong> &nbsp;&bull;&nbsp; {safe(account.account_number_masked)}</p><p style="color:#b7c7da;font-size:13px">{holder} &bull; {account_type} &bull; {safe(country_name)}<br>Account time zone: {safe(str(zone))}</p>
</td></tr>
<tr><td style="background:#ffffff;padding:28px;border-left:1px solid #dfe5ed;border-right:1px solid #dfe5ed">
<p style="margin:0 0 8px;color:#6b7b91;font-size:11px;font-weight:700;letter-spacing:1.5px">{safe(balance.balance_type.replace('_', ' ').upper())} BALANCE</p>
<p style="margin:0;color:#10243d;font-size:38px;font-weight:750;line-height:1.2;letter-spacing:-1px">{currency} {amount}</p>
<p style="margin:9px 0 24px;color:#7c8899;font-size:12px">Verified &bull; {safe(checked)}</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e3e9f0;border-radius:12px"><tr>
<td width="50%" valign="top" style="padding:19px 16px;background:#f6f8fb;border-right:1px solid #e3e9f0"><p style="margin:0 0 8px;font-size:11px;color:#6b7b91">MINIMUM TARGET</p><p style="margin:0;font-size:20px;font-weight:700;color:#263b56">{currency} {target}</p></td>
<td width="50%" valign="top" style="padding:19px 16px;background:{tint}"><p style="margin:0 0 8px;font-size:11px;color:{accent}">{gap_label.upper()}</p><p style="margin:0;font-size:20px;font-weight:700;color:{accent}">{currency} {gap:,.2f}</p></td>
</tr></table>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:24px"><tr><td style="font-size:12px;color:#6b7b91">Target coverage</td><td align="right" style="font-size:12px;font-weight:700;color:{accent}">{coverage}%</td></tr></table>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:9px;background:#e9edf3;border-radius:4px"><tr><td width="{max(1, coverage)}%" style="height:7px;background:{accent};font-size:1px;border-radius:4px">&nbsp;</td><td style="font-size:1px">&nbsp;</td></tr></table>
<p style="margin:26px 0 0;padding:18px;border-left:3px solid {accent};background:{tint};font-size:14px;line-height:1.7;color:{accent}"><strong>{'Rule matched' if alert_name else 'Action recommended' if below_target else 'Target achieved'}</strong><br>{action}</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:22px;font-size:12px;line-height:1.7">
<tr><td style="padding:10px 0;color:#7c8899;border-bottom:1px solid #edf0f5">Data source</td><td align="right" style="padding:10px 0;color:#263b56;border-bottom:1px solid #edf0f5">{safe(source)}</td></tr>
<tr><td style="padding:10px 0;color:#7c8899">Delivery</td><td align="right" style="padding:10px 0;color:#263b56">Automatic after a verified bank check</td></tr>
</table>
<p style="margin:18px 0 0;color:#7c8899;font-size:12px;line-height:1.8">{safe(note)} Open <strong>Automation &rarr; Saved bank screenshots</strong> in your banking app to review the captured evidence and original statement.</p>
</td></tr>
<tr><td style="padding:22px 28px;background:#f7f9fc;border:1px solid #dfe5ed;border-radius:0 0 20px 20px;color:#7c8899;font-size:11px;line-height:1.8">Sent automatically by Meridian account monitoring.<br>Only masked account details are included. Bank passwords, OTPs and statement files are never attached. A verified account screenshot is included only when it belongs to this collection run.</td></tr>
<tr><td align="center" style="padding:20px 12px;color:#8995a6;font-size:10px;letter-spacing:1px">MONITOR &nbsp;&bull;&nbsp; VERIFY &nbsp;&bull;&nbsp; STAY INFORMED</td></tr>
</table></td></tr></table></body></html>'''
