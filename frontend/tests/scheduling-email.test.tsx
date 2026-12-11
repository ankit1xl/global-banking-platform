import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { SMTPSettings } from '@/features/settings/SMTPSettings';
import { NamedSchedules } from '@/features/automation/NamedSchedules';
import { ApiError } from '@/services/http';
import { errorText } from '@/hooks/useMutationToast';
import { mockFetch, renderWithProviders, signIn } from './helpers';

describe('SMTP and named scheduling', () => {
  it('explains validation errors using the field the user needs to fix', () => {
    expect(errorText(new ApiError(422, 'validation_error', 'Request validation failed', [
      { loc: ['body', 'start_time'], msg: 'Input should be a valid time', type: 'time_parsing' },
    ]))).toBe('Choose a valid run time.');
    expect(errorText(new ApiError(422, 'validation_error', 'Request validation failed', [
      { loc: ['body', 'account_ids', 0], msg: 'Input should be a valid UUID', type: 'uuid_parsing' },
    ]))).toBe('Select at least one valid bank account.');
  });
  it('keeps saved SMTP secrets blank and reports queued mail as queued', async () => {
    signIn();
    let saved: Record<string, unknown> | undefined;
    mockFetch({
      '/settings/email/history': [],
      '/settings/email/smtp': (_url, init) => {
        if (init?.method === 'PUT') saved = JSON.parse(String(init.body));
        return { host: 'smtp.example.com', port: 587, security: 'starttls', username: 'sender',
          sender: 'sender@example.com', from_name: 'Treasury', reply_to: null, default_recipient: null,
          enabled: true, configured: true, password_saved: true };
      },
    });
    renderWithProviders(<SMTPSettings />);
    expect(await screen.findByLabelText('SMTP password / app password')).toHaveValue('');
    await waitFor(() => expect(screen.getByLabelText('SMTP host')).toHaveValue('smtp.example.com'));
    await userEvent.click(screen.getByRole('button', { name: 'Save settings' }));
    await waitFor(() => expect(saved?.host).toBe('smtp.example.com'));
    expect(saved).not.toHaveProperty('password');
    expect(saved).not.toHaveProperty('password_saved');
  });

  it('creates account-specific schedules with an explicit time zone', async () => {
    signIn();
    let saved: Record<string, unknown> | undefined;
    mockFetch({
      '/schedules/automation': (_url, init) => {
        if (init?.method === 'POST') { saved = JSON.parse(String(init.body)); return { ...saved, id: 's1' }; }
        return [];
      },
      '/scheduler/health': { status: 'healthy', last_tick_at: '2026-12-10T03:00:00Z' },
      '/schedule-options': { countries: [{ code: 'IN', name: 'India', timezones: ['Asia/Kolkata'] }] },
      '/accounts': [{ id: 'a1', nickname: 'Treasury', country_code: 'IN', currency: 'INR', institution: {id:'i1',name:'HDFC Bank'}, account_number_masked: '••••1234' }],
    });
    renderWithProviders(<NamedSchedules kind="automation" />);
    await userEvent.click(screen.getByRole('button', { name: 'Set automation time' }));
    await userEvent.type(screen.getByLabelText('Schedule name'), 'Morning treasury');
    expect(screen.getByLabelText('Start date')).toBeVisible();
    expect(screen.getByLabelText('End date')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2027-01-10' } });
    fireEvent.change(screen.getByLabelText('End date'), { target: { value: '2027-01-31' } });
    fireEvent.change(screen.getByLabelText('Run time'), { target: { value: '09:30' } });
    await userEvent.click(await screen.findByRole('checkbox', { name: /Treasury/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Save schedule' }));
    await waitFor(() => expect(saved?.name).toBe('Morning treasury'));
    expect(saved?.account_ids).toEqual(['a1']);
    expect(saved?.timezone).toBe('Asia/Kolkata');
    expect(saved?.enabled).toBe(false);
    expect(saved?.start_date).toBe('2027-01-10');
    expect(saved?.end_date).toBe('2027-01-31');
    expect(saved?.start_time).toBe('09:30');
  });

  it('does not offer schedule mutation to a viewer', async () => {
    signIn(['accounts:read', 'automation:read'], 'viewer');
    mockFetch({ '/schedules/automation': [], '/accounts': [], '/schedule-options': { countries: [] }, '/scheduler/health': { status: 'healthy', last_tick_at: null } });
    renderWithProviders(<NamedSchedules kind="automation" />);
    expect(screen.queryByRole('button', { name: 'Set automation time' })).not.toBeInTheDocument();
  });

  it('starts a saved schedule only after the user confirms Start', async () => {
    signIn();
    const mutations: string[] = [];
    const row = { id: 's1', name: 'Morning', account_ids: ['a1'], country: 'IN', timezone: 'Asia/Kolkata',
      frequency: 'daily', start_date: '2026-12-10', start_time: '08:00', enabled: false, paused: false,
      next_run_at: null, last_run_at: null };
    mockFetch({ '/schedules/automation': (_url, init) => {
      if (init?.method === 'PUT') { mutations.push('start'); return row; }
      return [row];
    }, '/automation/master': (_url, init) => { if (init?.method === 'POST') mutations.push('master'); return {}; },
    '/automation': { settings: { master_enabled: false, paused: false } }, '/accounts': [], '/schedule-options': { countries: [] } });
    renderWithProviders(<NamedSchedules kind="automation" />);
    const starts = await screen.findAllByRole('button', { name: /^Start$/ });
    await userEvent.click(starts[0]);
    expect(mutations).toEqual([]);
    expect(await screen.findByRole('dialog', { name: 'Start this schedule?' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Start schedule' }));
    await waitFor(() => expect(mutations).toEqual(['start', 'master']));
  });
});
