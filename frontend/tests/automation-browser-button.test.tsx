import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import Automation from '@/pages/Automation';
import { mockFetch, renderWithProviders, signIn } from './helpers';

const account = { id: 'a1', nickname: 'HDFC account', account_number_masked: '••••1234', is_demo: false };
const routes = {
  '/automation': { settings: { master_enabled: false, paused: false }, accounts: [account] },
  '/schedules/automation': [], '/schedule-options': { countries: [] }, '/accounts': [account],
  '/jobs': { items: [], total: 0, page: 1, pages: 1 },
  '/accounts/a1': { ...account, currency: 'INR', low_balance_threshold: '25000' },
  '/accounts/a1/monitoring': { verification_wait_seconds: 600, email_enabled: false, recipients: [], capture_statement_screenshot: true, email_configured: false },
  '/accounts/a1/mail-settings': { configured: false, host: '', port: 587, sender: '', username: '', security: 'starttls', password_saved: false },
};

describe('Immediate bank browser button', () => {
  it('opens the bank without a schedule only after the explicit button click', async () => {
    signIn();
    let body: Record<string, unknown> | undefined;
    const fetch = mockFetch({ ...routes,
      '/accounts/a1/browser': { enabled: true, profile_key: 'hdfc_bank', preferred_login_method: 'qr' },
      '/accounts/a1/browser/start': (_url, init) => { body = JSON.parse(String(init?.body)); return { job_id: 'j1', status: 'queued' }; },
      '/jobs/j1': { id: 'j1', status: 'awaiting_user', progress_message: 'Complete bank approval', error_message: null },
    });
    renderWithProviders(<Automation />, { route: '/automation' });
    const button = await screen.findByRole('button', { name: 'Open bank browser now' });
    expect(fetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
    await userEvent.click(button);
    await waitFor(() => expect(body).toEqual({ profile_key: 'hdfc_bank', login_only: true, qr_login: true }));
    expect(body).not.toHaveProperty('password');
    expect(fetch.mock.calls.some(([url]) => String(url).includes('/automation/master'))).toBe(false);
    expect(await screen.findByText('Complete bank approval')).toBeInTheDocument();
  });

  it('shows the actual browser failure and does not automatically launch another attempt', async () => {
    signIn();
    const fetch = mockFetch({ ...routes,
      '/accounts/a1/browser': { enabled: true, profile_key: 'hdfc_bank' },
      '/accounts/a1/browser/start': { job_id: 'j1', status: 'queued' },
      '/jobs/j1': { id: 'j1', status: 'failed', error_message: 'Bank website DNS/network access failed', progress_message: null },
    });
    renderWithProviders(<Automation />);
    await userEvent.click(await screen.findByRole('button', { name: 'Open bank browser now' }));
    expect(await screen.findByText('Bank website DNS/network access failed')).toBeInTheDocument();
    expect(fetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  });
});

it('Run now uses the saved full workflow and keeps target settings on Automation', async () => {
  signIn();
  let submitted: unknown;
  const fetch = mockFetch({ ...routes,
    '/automation/run-now': (_url, init) => { submitted = JSON.parse(String(init?.body)); return { run_id: 'r1', jobs_created: 1, message: 'Bank workflow queued' }; },
  });
  renderWithProviders(<Automation />);
  await userEvent.click(await screen.findByRole('tab', { name: 'Balance Targets & Alerts' }));
  expect(await screen.findByLabelText('Minimum balance target (INR)')).toHaveValue(25000);
  expect(fetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
  await userEvent.click(screen.getByRole('tab', { name: 'Overview' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Run now' }));
  await waitFor(() => expect(submitted).toEqual({ account_ids: ['a1'] }));
  expect(fetch.mock.calls.some(([url]) => String(url).includes('/browser/start'))).toBe(false);
});
