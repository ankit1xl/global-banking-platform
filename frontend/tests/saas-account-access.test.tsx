import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { ForgotPassword, Register, ResetPassword, VerifyEmail } from '@/pages/AccountAccess';
import Profile from '@/pages/Profile';
import { useAuth } from '@/stores/auth';
import { makeUser, mockFetch, renderWithProviders, signIn } from './helpers';

const password = 'SecureNewPassw0rd123';

it('registers a private workspace and waits for email proof instead of signing in', async () => {
  useAuth.getState().clear();
  let body: Record<string, unknown> | undefined;
  mockFetch({ '/auth/register': (_url, init) => {
    body = JSON.parse(String(init?.body)); return { message: 'Check your inbox for the verification link.' };
  } });
  renderWithProviders(<Register />, { route: '/register' });
  await userEvent.type(screen.getByLabelText('Organisation name'), 'My Company');
  await userEvent.type(screen.getByLabelText('Full name'), 'New Owner');
  await userEvent.type(screen.getByLabelText('Email address'), 'new@example.com');
  await userEvent.type(screen.getByLabelText('Password'), password);
  await userEvent.type(screen.getByLabelText('Confirm password'), password);
  await userEvent.click(screen.getByRole('button', { name: 'Create workspace' }));
  expect(await screen.findByText('Check your email')).toBeInTheDocument();
  expect(body).toMatchObject({ organisation: 'My Company', full_name: 'New Owner', email: 'new@example.com' });
  expect(body).not.toHaveProperty('confirm');
  expect(useAuth.getState().accessToken).toBeNull();
});

it('requests a password reset without revealing whether an email exists', async () => {
  useAuth.getState().clear();
  let body: unknown;
  mockFetch({ '/auth/forgot-password': (_url, init) => { body = JSON.parse(String(init?.body)); return { message: 'If this email can receive the requested account link, it will arrive shortly.' }; } });
  renderWithProviders(<ForgotPassword />);
  await userEvent.type(screen.getByLabelText('Email address'), 'someone@example.com');
  await userEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
  expect(await screen.findByText(/If this email can receive/)).toBeInTheDocument();
  expect(body).toEqual({ email: 'someone@example.com' });
});

it('lets an expired verification link request a new email on the same page', async () => {
  useAuth.getState().clear();
  mockFetch({ '/auth/verify-email': () => new Response(JSON.stringify({ error: {
    code: 'invalid_action_token', message: 'This link is expired.' } }), { status: 422 }) });
  renderWithProviders(<VerifyEmail />, { route: '/verify-email#token=synthetic-expired-verification-token-123456' });
  await userEvent.click(screen.getByRole('button', { name: 'Verify email' }));
  await userEvent.click(await screen.findByRole('link', { name: 'Request another link' }));
  expect(await screen.findByRole('button', { name: 'Send verification link' })).toBeInTheDocument();
  expect(screen.getByLabelText('Email address')).toBeInTheDocument();
});

it('checks confirmation before consuming a reset token and clears signed-in state after success', async () => {
  signIn();
  let body: unknown;
  const fetch = mockFetch({ '/auth/reset-password': (_url, init) => { body = JSON.parse(String(init?.body)); return { message: 'Password updated. Sign in with your new password.' }; } });
  renderWithProviders(<ResetPassword />, { route: '/reset-password#token=synthetic-one-use-reset-token-123456789' });
  await userEvent.type(screen.getByLabelText('New password'), password);
  await userEvent.type(screen.getByLabelText('Confirm password'), 'DifferentPassw0rd123');
  await userEvent.click(screen.getByRole('button', { name: 'Reset password' }));
  expect(await screen.findByText('Passwords do not match')).toBeInTheDocument();
  expect(fetch).not.toHaveBeenCalled();
  await userEvent.clear(screen.getByLabelText('Confirm password'));
  await userEvent.type(screen.getByLabelText('Confirm password'), password);
  await userEvent.click(screen.getByRole('button', { name: 'Reset password' }));
  expect(await screen.findByText('Password updated')).toBeInTheDocument();
  expect(body).toEqual({ token: 'synthetic-one-use-reset-token-123456789', password });
  expect(useAuth.getState().accessToken).toBeNull();
});

it('verifies the email only after confirmation and shows the actual signed-in email on the profile', async () => {
  const fetch = mockFetch({ '/auth/verify-email': { message: 'Email verified. You can now sign in.' } });
  const first = renderWithProviders(<VerifyEmail />, { route: '/verify-email#token=synthetic-one-use-verification-token-12345' });
  expect(fetch).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Verify email' }));
  expect(await screen.findByText('Email verified')).toBeInTheDocument();
  first.unmount();
  signIn();
  mockFetch({ '/auth/me': { user: { ...makeUser(), email_verified_at: '2026-12-10T03:00:00Z' },
    organisation: { id: 'org1', name: 'Owner Workspace', reporting_currency: 'INR', timezone: 'Asia/Kolkata' } } });
  renderWithProviders(<Profile />);
  await waitFor(() => expect(screen.getByLabelText('Email address')).toHaveValue('owner@example.com'));
  expect(await screen.findByText('Owner Workspace')).toBeInTheDocument();
  expect(screen.getByLabelText('Current password')).toBeInTheDocument();
});
