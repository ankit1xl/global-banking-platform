"""Real browser, synthetic intercepted login page; no bank or authentication request."""
import time
from datetime import date
from types import SimpleNamespace
from unittest.mock import MagicMock, Mock

from playwright.sync_api import sync_playwright

from app.core.config import get_settings
from app.integrations.banks import browser_engine
from app.integrations.banks.profiles import HDFC, validate_url


def test_ready_qr_hint_does_not_wait_for_missing_login_card(monkeypatch):
    monkeypatch.setattr(browser_engine, 'validate_url', lambda url, hosts, **_: validate_url(url, hosts))
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=get_settings().browser_channel, headless=True)
        try:
            page = browser.new_page()
            page.route('**/*', lambda route: route.fulfill(content_type='text/html', body=
                '<button onclick="this.dataset.selected=1">Login via QR Code</button>'))
            page.goto(HDFC.login_url)
            started = time.monotonic()
            assert browser_engine.open_bank_qr_login(page, HDFC)
            assert time.monotonic() - started < 5, 'A visible QR option must not incur the old 15-second fallback wait'
            assert page.get_by_role('button').get_attribute('data-selected') == '1'
        finally:
            browser.close()


def test_late_rendering_qr_is_selected_automatically_without_a_second_button_press(monkeypatch):
    page = Mock(url='https://now.hdfc.bank.in/auth/login')
    page.is_closed.return_value = False
    page.title.return_value = 'HDFC'
    logout, statement = Mock(), Mock()
    logout.count.return_value, statement.count.return_value = 1, 0
    page.get_by_role.side_effect = lambda *a, **kw: logout if kw.get('name') == 'Logout' else statement
    driver = MagicMock()
    driver.__enter__.return_value.chromium.launch.return_value.new_context.return_value.new_page.return_value = page
    monkeypatch.setattr('playwright.sync_api.sync_playwright', lambda: driver)
    monkeypatch.setattr(browser_engine, 'get_settings', lambda: SimpleNamespace(
        browser_automation_enabled=True, browser_channel='msedge', browser_login_timeout_seconds=600))
    monkeypatch.setattr(browser_engine, 'validate_url', lambda *a, **kw: None)
    monkeypatch.setattr(browser_engine, 'install_native_domain_guard', lambda *a: None)
    attempts = []

    def open_qr(page, profile, timeout):
        attempts.append(timeout)
        if len(attempts) == 1:
            return False  # Bank scripts have not rendered the control yet.
        page.url = 'https://now.hdfc.bank.in/retail-app/my-accounts/download-statements'
        return True

    monkeypatch.setattr(browser_engine, 'open_bank_qr_login', open_qr)
    capture = Mock(return_value=[('synthetic.csv', b'synthetic')])
    files = browser_engine.retrieve(HDFC, customer_id='', masked_number='XXXX0127',
        date_from=date(2026, 1, 1), date_to=date(2026, 1, 31), progress=Mock(),
        login_only=True, qr_login=True, session_control=capture)
    assert attempts == [1000, 250]
    assert files == [('synthetic.csv', b'synthetic')]
    page.fill.assert_not_called()
