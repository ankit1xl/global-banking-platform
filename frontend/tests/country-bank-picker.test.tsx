import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { AddAccountModal } from '@/features/accounts/AddAccountModal';
import { mockFetch, renderWithProviders, signIn } from './helpers';

it('opens the selected country and bank, then clears that bank when the country changes', async () => {
  signIn();
  mockFetch({
    '/countries': [{ code: 'IN', name: 'India', default_currency: 'INR' }, { code: 'AU', name: 'Australia', default_currency: 'AUD' }],
    '/institutions': (url) => ({ items: url.includes('country=IN') ? [{ id: 'bank1', name: 'Selected Bank', supported_currencies: ['INR'], is_demo: false }] : [], total: 1 }),
    '/browser-banking': [], '/banks': [], '/bank-connection-methods': [],
  });
  renderWithProviders(<AddAccountModal open onClose={vi.fn()} initialCountry="IN" initialInstitution="bank1" />);
  const country = await screen.findByLabelText(/Country/);
  await waitFor(() => expect(country).toHaveValue('IN'));
  const bankOption = await screen.findByRole('option', { name: 'Selected Bank' });
  await waitFor(() => expect((bankOption as HTMLOptionElement).selected).toBe(true));
  await userEvent.selectOptions(country, 'AU');
  expect(country).toHaveValue('AU');
  expect(screen.getByLabelText(/^Bank name/)).toHaveValue('');
});
