import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { AdvancedAlerts } from '@/features/accounts/AdvancedAlerts';
import { mockFetch, renderWithProviders, signIn } from './helpers';

it('persists a named emergency alert separately for the selected account',async()=>{
  signIn();let saved:Record<string,unknown>|undefined;
  const cfg={advanced_alerts:false,custom_rules:[],email_enabled:false,recipients:[],verification_wait_seconds:600,capture_statement_screenshot:true,bank_login_method:'qr',maximum_balance:null,target_balance:null,alert_below_target:true,alert_above_target:false,alert_on_change:false,alert_on_stale:false,stale_after_hours:48,cooldown_minutes:1440,recovery_notifications:true};
  mockFetch({'/accounts/a1/monitoring':(_url,init)=>{if(init?.method==='PUT')saved=JSON.parse(String(init.body));return cfg;},'/accounts/a1/balance-alert-history':[]});
  renderWithProviders(<AdvancedAlerts accountId="a1" editable/>);
  await userEvent.click(await screen.findByRole('button',{name:'+ Add custom alert'}));
  await userEvent.type(screen.getByLabelText('Alert name'),'Emergency minimum');
  await userEvent.type(screen.getByLabelText('Amount in account currency'),'2500');
  await userEvent.selectOptions(screen.getByLabelText('Importance'),'emergency');
  await userEvent.click(screen.getByRole('button',{name:'Save alert rules'}));
  await waitFor(()=>expect(saved?.custom_rules).toEqual([expect.objectContaining({name:'Emergency minimum',severity:'emergency',condition:'below',threshold:'2500',enabled:true})]));
});
