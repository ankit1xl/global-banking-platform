import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AutomaticBankChecks } from '@/features/accounts/AutomaticBankChecks';
import type { Account } from '@/types/api';
import { mockFetch, renderWithProviders, signIn } from './helpers';

describe('Automatic bank checks', () => {
  it('links to the shared schedule setup without enabling automation or starting a check', async () => {
    signIn();
    const fetch = mockFetch({ '/automation': { settings: { master_enabled: false, paused: false } } });
    renderWithProviders(<AutomaticBankChecks account={{ id: 'a1', timezone: 'Asia/Kolkata', sync_schedule: null,
      automation_enabled: false, automation_paused: false } as Account} />);
    expect(screen.getByRole('link', { name: 'Set up or view schedule' })).toHaveAttribute('href', '/automation?account_id=a1');
    expect(screen.getByText('Schedule off')).toBeInTheDocument();
    expect(fetch.mock.calls.filter(([, init]) => init?.method && init.method !== 'GET')).toHaveLength(0);
    expect(screen.getByText(/Saving keeps it stopped/)).toBeInTheDocument();
  });

  it('shows the actual next check only when the account has a started schedule', async () => {
    signIn();
    mockFetch({ '/automation': { settings: { master_enabled: true, paused: false } } });
    renderWithProviders(<AutomaticBankChecks account={{ id: 'a2', timezone: 'Asia/Kolkata', sync_schedule: '5 18 * * *',
      automation_enabled: true, automation_paused: false, automation: { next_sync_at: '2026-11-20T12:35:00Z' } } as Account} />);
    expect(await screen.findByText('Schedule on')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Set up or view schedule' })).toHaveAttribute('href', '/automation?account_id=a2');
  });
});
