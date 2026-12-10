import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import SuperAdmin from '@/pages/SuperAdmin';
import { PlatformLayout } from '@/layouts/PlatformLayout';
import { useAuth } from '@/stores/auth';
import { makeUser, mockFetch, renderWithProviders, signIn } from './helpers';

const free = { id: 'plan-free', code: 'free', name: 'Free', price: '0', currency: 'INR', interval: 'monthly', bank_limit: null, user_limit: null, storage_mb_limit: null, is_active: true };
const tenant = { id: 'tenant-customer', name: 'Customer Company', slug: 'customer', status: 'active', timezone: 'Asia/Kolkata', reporting_currency: 'INR', business_access: true,
  usage: { users: 1, banks: 2, statement_storage_bytes: 2048 }, subscription: { status: 'active', expires_at: null, plan: free } };
const page = (items: unknown[]) => ({ items, total: items.length, page: 1, page_size: 20, pages: 1 });
function admin() { useAuth.getState().setSession('admin-token', 'csrf', { ...makeUser(), is_platform_admin: true }); }
function routes(extra = {}) { return mockFetch({ '/platform/overview': { tenants: 1, active_tenants: 1, users: 1, banks: 2, statements: 0, jobs: {} },
  '/platform/plans': [free], '/platform/tenants/tenant-customer/data/users': page([{ id: 'customer-owner', full_name: 'Customer Owner', email: 'customer@example.com', role: 'owner', is_active: true }]),
  '/platform/tenants/tenant-customer': tenant, '/platform/tenants': page([tenant]), ...extra }); }

it('gives Super Admin a platform-only navigation with no organisation banking menus', () => {
  admin(); const fetch = routes(); renderWithProviders(<PlatformLayout />, { route: '/super-admin' });
  expect(screen.getByRole('navigation', { name: 'Platform navigation' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Organisations & tenant data' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Platform settings & email' })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Bank Accounts' })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Automation Center' })).not.toBeInTheDocument();
  expect(fetch).not.toHaveBeenCalled();
});

it('does not render platform management or call platform APIs for a tenant owner', async () => {
  signIn(); const fetch = routes(); renderWithProviders(<SuperAdmin />);
  expect(screen.queryByRole('heading', { name: 'Super Admin' })).not.toBeInTheDocument();
  expect(fetch).not.toHaveBeenCalled();
});

it('opens the selected tenant and keeps account actions scoped to that tenant', async () => {
  admin(); let actionUrl = '';
  routes({ '/platform/tenants/tenant-customer/users/customer-owner/reset-password': (url: string) => { actionUrl = url; return { status: 'queued' }; } });
  renderWithProviders(<SuperAdmin />);
  await userEvent.click(await screen.findByRole('button', { name: 'Manage' }));
  expect(await screen.findByRole('heading', { name: 'Customer Company' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('tab', { name: 'Users' }));
  expect(await screen.findByText('customer@example.com')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Reset email' }));
  await waitFor(() => expect(actionUrl).toContain('/platform/tenants/tenant-customer/users/customer-owner/reset-password'));
  expect(await screen.findByRole('status')).toHaveTextContent('Account email queued');
});

it('submits unlimited plan limits as null and preserves the explicit zero bank cap', async () => {
  admin(); let body: Record<string, unknown> | undefined;
  routes({ '/platform/plans': (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') { body = JSON.parse(String(init.body)); return { ...free, ...body }; }
    return [free];
  } });
  renderWithProviders(<SuperAdmin />);
  await userEvent.click(screen.getByRole('tab', { name: 'Plans' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Add plan' }));
  await userEvent.type(screen.getByLabelText('Name'), 'Read only');
  await userEvent.type(screen.getByLabelText('Code'), 'read_only');
  await userEvent.type(screen.getByLabelText('Bank limit'), '0');
  await userEvent.click(screen.getByRole('button', { name: 'Save plan' }));
  await waitFor(() => expect(body).toMatchObject({ code: 'read_only', bank_limit: 0, user_limit: null, storage_mb_limit: null }));
});
