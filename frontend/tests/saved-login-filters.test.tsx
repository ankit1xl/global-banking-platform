import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { BrowserBankConnection } from '@/features/accounts/BrowserBankConnection';
import Statements from '@/pages/Statements';
import type { Account } from '@/types/api';
import { mockFetch, renderWithProviders, signIn } from './helpers';

const account={id:'a1',nickname:'Savings',country_code:'IN',currency:'INR',account_number_masked:'****1234',institution:{id:'b1',name:'Test Bank'}} as Account;
const profile={key:'test_bank',name:'Test Bank',country:'IN',limitations:[],login_url:'https://bank.example/login',capabilities:{saved_login:true,customer_id_autofill:true,automatic_statement_retrieval:false}};

it('sends a password only after explicit opt in and clears it after saving',async()=>{
  signIn();let submitted:Record<string,unknown>|undefined;
  mockFetch({'/accounts/a1/browser/credentials':(_url,init)=>{submitted=JSON.parse(String(init?.body));return {saved:true};},'/accounts/a1/browser':{enabled:true,profile_key:'test_bank',profiles:[profile],has_customer_id:false,job:null}});
  renderWithProviders(<BrowserBankConnection account={account}/>);
  await screen.findByLabelText('Customer ID / User ID');
  expect(screen.queryByLabelText('Bank password')).not.toBeInTheDocument();
  await userEvent.type(screen.getByLabelText('Customer ID / User ID'),'SYNTHETIC-ID');
  await userEvent.click(screen.getByLabelText('Save my bank password encrypted for this account'));
  const password=screen.getByLabelText('Bank password');
  expect(password).toHaveAttribute('type','password');
  await userEvent.type(password,'SYNTHETIC-PASSWORD');
  await userEvent.click(screen.getByRole('button',{name:'Save bank login'}));
  await waitFor(()=>expect(submitted).toMatchObject({profile_key:'test_bank',customer_id:'SYNTHETIC-ID',password:'SYNTHETIC-PASSWORD',save_password:true}));
  await waitFor(()=>expect(screen.queryByLabelText('Bank password')).not.toBeInTheDocument());
});

it('does not offer password saving for a bank without reviewed fields',async()=>{
  signIn();mockFetch({'/accounts/a1/browser':{enabled:true,profile_key:'test_bank',profiles:[{...profile,capabilities:{saved_login:false}}],job:null}});
  renderWithProviders(<BrowserBankConnection account={account}/>);
  await screen.findByRole('link',{name:'Official bank login'});
  expect(screen.queryByLabelText('Save my bank password encrypted for this account')).not.toBeInTheDocument();
});

it('passes statement filters to the server and clears them together',async()=>{
  signIn();let query='';mockFetch({'/accounts':[account],'/statements':url=>{query=url;return {items:[],total:0,pages:0};}});
  renderWithProviders(<Statements/>,{route:'/statements?bank_id=b1&country=IN&currency=INR&file_format=pdf&date_from=2026-11-01&q=original'});
  await waitFor(()=>expect(query).toContain('file_format=pdf'));
  expect(query).toContain('country=IN');expect(query).toContain('bank_id=b1');expect(query).toContain('q=original');
  await userEvent.click(screen.getByRole('button',{name:'Clear filters'}));
  await waitFor(()=>expect(query).not.toContain('bank_id='));expect(query).not.toContain('file_format=');
});
