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
  await userEvent.click(screen.getByRole('button', { name: 'Back' }));
  const bankOption = await screen.findByRole('option', { name: /Selected Bank.*India/ });
  await waitFor(() => expect((bankOption as HTMLOptionElement).selected).toBe(true));
  await userEvent.click(screen.getByRole('button', { name: 'Back' }));
  await userEvent.selectOptions(country, 'AU');
  expect(country).toHaveValue('AU');
  expect(screen.getByLabelText(/^Bank name/)).toHaveValue('');
});


it('groups duplicate bank names and shows existing accounts for the chosen bank and country',async()=>{
  signIn();mockFetch({'/countries':[{code:'IN',name:'India',default_currency:'INR'}],'/institutions':{items:[{id:'b1',name:'HDFC Bank',supported_currencies:[],country_code:'IN'},{id:'b2',name:'hdfc bank',supported_currencies:[],country_code:'IN'}]},'/accounts':[{id:'a1',nickname:'Savings',country_code:'IN',institution:{id:'b1'},account_type:'savings',account_number_masked:'****1111',currency:'INR'},{id:'a2',nickname:'Business',country_code:'IN',institution:{id:'b2'},account_type:'current',account_number_masked:'****2222',currency:'INR'}],'/banks':[],'/bank-connection-methods':[]});
  renderWithProviders(<AddAccountModal open onClose={vi.fn()} initialCountry="IN"/>);
  const options=await screen.findAllByRole('option',{name:/HDFC Bank.*India/i});expect(options).toHaveLength(1);
  await userEvent.selectOptions(screen.getByLabelText(/^Bank name/),'b1');
  expect(await screen.findByText(/Savings.*1111/)).toBeVisible();expect(screen.getByText(/Business.*2222/)).toBeVisible();
  expect(screen.queryByLabelText('Bank name (as it appears on statements)')).not.toBeInTheDocument();
});


it('shows ID and password immediately after selecting a supported bank and clears password for QR',async()=>{
  signIn();mockFetch({'/countries':[{code:'IN',name:'India',default_currency:'INR'}],'/institutions':{items:[{id:'b1',name:'HDFC Bank',supported_currencies:['INR'],country_code:'IN'}]},'/accounts':[], '/banks/browser-profiles':[{key:'hdfc_bank',name:'HDFC Bank',capabilities:{saved_login:false,password_storage:true}}],'/bank-connection-methods':[]});
  renderWithProviders(<AddAccountModal open onClose={vi.fn()} initialCountry="IN"/>);
  await screen.findByRole('option',{name:/HDFC Bank.*India/});
  await userEvent.selectOptions(screen.getByLabelText(/^Bank name/),'b1');
  expect(await screen.findByLabelText('Bank Customer ID / User ID')).toBeVisible();
  const password=screen.getByLabelText('Bank password (optional)');
  expect(password).toBeVisible();expect(password).toHaveAttribute('type','password');
  expect(screen.getByText(/Bank login profile needs review/)).toBeVisible();
  await userEvent.type(password,'SYNTHETIC-ONLY');
  await userEvent.selectOptions(screen.getByLabelText('Bank login method'),'qr');
  expect(screen.queryByLabelText('Bank password (optional)')).not.toBeInTheDocument();
  await userEvent.selectOptions(screen.getByLabelText('Bank login method'),'password');
  expect(screen.getByLabelText('Bank password (optional)')).toHaveValue('');
});
