"""Local identity assets; a logo is not evidence of a live bank connection."""
from pathlib import Path
from app.integrations.banks.uae import UAE_BANKS

LOGO_DIR = Path(__file__).resolve().parents[3] / 'assets' / 'bank-logos'
CODES = frozenset(code for code, _ in UAE_BANKS)


def logo_code(institution):
    code = (getattr(institution, 'external_id', '') or '').removeprefix('directory:AE:')
    if institution.country_code == 'AE' and code in CODES:
        return code
    return None


def logo_path(code):
    if code not in CODES:
        return None
    path = LOGO_DIR / f'{code}.png'
    return path if path.is_file() else None


def logo_url(institution):
    code = logo_code(institution)
    return f'/api/v1/banks/branding/{code}/logo' if code and logo_path(code) else institution.logo_url
