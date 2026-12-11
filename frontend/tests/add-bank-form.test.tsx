import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import Institutions from '@/pages/Institutions';
import { ApiError } from '@/services/http';
import { errorText } from '@/hooks/useMutationToast';
import { mockFetch, renderWithProviders, signIn } from './helpers';

const empty={items:[],total:0,page:1,pages:0,page_size:25};
const countries=[{code:'AE',name:'United Arab Emirates',default_currency:'AED'},{code:'IN',name:'India',default_currency:'INR'}];

it('explains invalid SWIFT beside its field before sending and normalises a valid code',async()=>{
  signIn();let saved:Record<string,unknown>|undefined;
  mockFetch({'/countries':countries,'/institutions':(_url,init)=>{if(init?.method==='POST'){saved=JSON.parse(String(init.body));return {...saved,id:'new-bank'};}return empty;}});
  renderWithProviders(<Institutions/>);
  await userEvent.click(screen.getByRole('button',{name:'Add bank'}));
  const form=screen.getByRole('dialog',{name:'Add a bank'});
  await userEvent.type(within(form).getByLabelText('Bank name *'),'Example Bank');
  await userEvent.type(within(form).getByLabelText('SWIFT / BIC (optional)'),'svg');
  await userEvent.click(within(form).getByRole('button',{name:'Save bank'}));
  expect(saved).toBeUndefined();
  expect(within(form).getByText(/Use 8 or 11 letters and numbers/)).toBeVisible();
  expect(within(form).queryByText(/String should match pattern/)).not.toBeInTheDocument();
  await userEvent.clear(within(form).getByLabelText('SWIFT / BIC (optional)'));
  await userEvent.type(within(form).getByLabelText('SWIFT / BIC (optional)'),' hdfc inbb ');
  await userEvent.type(within(form).getByLabelText('Account currencies (optional)'),'inr, aed');
  await userEvent.type(within(form).getByLabelText('Bank website (optional)'),'www.example-bank.com');
  await userEvent.type(within(form).getByLabelText('Notes (optional)'),'Dubai branch');
  await userEvent.click(within(form).getByRole('button',{name:'Save bank'}));
  await waitFor(()=>expect(saved).toMatchObject({name:'Example Bank',country_code:'AE',bic:'HDFCINBB',supported_currencies:['INR','AED'],website:'www.example-bank.com',notes:'Dubai branch'}));
});

it('keeps an unknown SWIFT optional and saves without it',async()=>{
  signIn();let saved:Record<string,unknown>|undefined;
  mockFetch({'/countries':countries,'/institutions':(_url,init)=>{if(init?.method==='POST'){saved=JSON.parse(String(init.body));return {...saved,id:'new-bank'};}return empty;}});
  renderWithProviders(<Institutions/>);
  await userEvent.click(screen.getByRole('button',{name:'Add bank'}));
  await userEvent.type(screen.getByLabelText('Bank name *'),'Another Bank');
  await userEvent.click(screen.getByRole('button',{name:'Save bank'}));
  await waitFor(()=>expect(saved?.name).toBe('Another Bank'));
  expect(saved).not.toHaveProperty('bic');
});

it('translates server BIC pattern validation into plain instructions',()=>{
  const message=errorText(new ApiError(422,'validation_error','Request validation failed',[{loc:['body','bic'],msg:"String should match pattern '^[A-Z0-9]{8}([A-Z0-9]{3})?$'",type:'string_pattern_mismatch'}]));
  expect(message).toContain('8 or 11');expect(message).not.toContain('^[A-Z');
});
