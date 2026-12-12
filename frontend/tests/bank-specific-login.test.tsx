import { useState } from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { BankLoginFields } from '@/features/accounts/BankLoginFields';
import { BankSpecificLogin } from '@/features/accounts/BankSpecificLogin';
import { AddAccountModal } from '@/features/accounts/AddAccountModal';
import { loginDraft, type BankLoginBank } from '@/features/accounts/bankLoginTypes';
import type { Account } from '@/types/api';
import { mockFetch, renderWithProviders, signIn } from './helpers';

const text=(key:string,label:string)=>({key,label,kind:'text' as const,required:true,max_length:160});
const password={key:'password',label:'Login password',kind:'password' as const,required:false,max_length:1024};
const portal={id:'enbd_personal',label:'Personal',login_url:'https://bank.example/',sources:['https://bank.example/guide'],notes:'Bank-approved login instructions.',methods:[{id:'password',label:'Password'}],kind:'web' as const,entry_kind:'login',checked_on:'2026-12-12',verification:'official_documentation',automatic_submission:false,browser_profile_key:'ae_enbd_personal',fields:[text('user_id','User ID'),password]};
const enbd:BankLoginBank={code:'enbd',name:'Emirates NBD (ENBD)',country:'AE',aliases:['Emirates NBD'],website:'https://bank.example/',portals:[portal,{...portal,id:'enbd_business',label:'Business / Corporate',fields:[text('subscriber_id','Subscriber ID'),text('user_id','User ID'),password]}]};
const wio:BankLoginBank={...enbd,code:'wio',name:'Wio Bank PJSC',aliases:['Wio'],portals:[{...portal,id:'wio_business',label:'Wio Business',methods:[{id:'password',label:'Email and password'},{id:'qr',label:'QR and app approval'}],fields:[{...text('email','Registered email'),kind:'email'},password]}]};

it('changes identity fields for the selected portal and clears credentials on every switch',async()=>{
 function Form(){const [value,setValue]=useState(loginDraft(enbd));return <BankLoginFields bank={enbd} value={value} onChange={setValue}/>;}
 renderWithProviders(<Form/>);
 await userEvent.type(screen.getByLabelText(/User ID/),'SYNTHETIC-USER');await userEvent.type(screen.getByLabelText('Login password'),'SYNTHETIC-SECRET');
 await userEvent.selectOptions(screen.getByLabelText('Bank login portal'),'enbd_business');
 expect(screen.getByLabelText(/Subscriber ID/)).toBeVisible();expect(screen.getByLabelText(/User ID/)).toHaveValue('');expect(screen.getByLabelText('Login password')).toHaveValue('');
});

it('shows QR only for a portal that documents it and hides reusable credentials in QR mode',async()=>{
 function Form(){const [value,setValue]=useState(loginDraft(wio));return <BankLoginFields bank={wio} value={value} onChange={setValue}/>;}
 renderWithProviders(<Form/>);
 await userEvent.type(screen.getByLabelText(/Registered email/),'synthetic@example.test');
 await userEvent.selectOptions(screen.getByLabelText('Bank-specific login method'),'qr');
 expect(screen.queryByLabelText(/Registered email/)).not.toBeInTheDocument();expect(screen.queryByLabelText('Login password')).not.toBeInTheDocument();
 await userEvent.selectOptions(screen.getByLabelText('Bank-specific login method'),'password');expect(screen.getByLabelText(/Registered email/)).toHaveValue('');
});

it('loads the selected account bank without carrying credentials into another account',async()=>{
 signIn();mockFetch({'/accounts/a1/bank-login':{bank:enbd,portal_id:'enbd_business',method:'password',saved_fields:[]},'/accounts/a2/bank-login':{bank:wio,portal_id:'wio_business',method:'password',saved_fields:[]}});
 function Accounts(){const [id,setId]=useState('a1');return <><button onClick={()=>setId('a2')}>Choose second account</button><BankSpecificLogin key={id} account={{id,country_code:'AE',is_demo:false} as Account}/></>;}
 renderWithProviders(<Accounts/>);
 await userEvent.type(await screen.findByLabelText(/Subscriber ID/),'SYNTHETIC-SUB');await userEvent.type(screen.getByLabelText('Login password'),'SYNTHETIC-SECRET');
 await userEvent.click(screen.getByRole('button',{name:'Choose second account'}));
 expect(await screen.findByLabelText(/Registered email/)).toHaveValue('');expect(screen.queryByLabelText(/Subscriber ID/)).not.toBeInTheDocument();expect(screen.getByLabelText('Login password')).toHaveValue('');
});

it('shows a bank-specific form directly in the Add account bank step',async()=>{
 signIn();mockFetch({'/countries':[{code:'AE',name:'United Arab Emirates',default_currency:'AED'}],'/institutions':{items:[{id:'b1',name:'Emirates NBD (ENBD)',country_code:'AE',supported_currencies:['AED']}]},'/banks/login-catalog':[enbd],'/banks/browser-profiles':[],'/accounts':[],'/bank-connection-methods':[]});
 renderWithProviders(<AddAccountModal open onClose={vi.fn()} initialCountry="AE"/>);
 await screen.findByRole('option',{name:/Emirates NBD.*United Arab Emirates/});await userEvent.selectOptions(screen.getByLabelText(/^Bank name/),'b1');
 await waitFor(()=>expect(screen.getByLabelText('Bank login portal')).toBeVisible());
 await userEvent.selectOptions(screen.getByLabelText('Bank login portal'),'enbd_business');expect(screen.getByLabelText(/Subscriber ID/)).toBeVisible();
});
