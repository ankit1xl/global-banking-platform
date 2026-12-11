import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import Notifications from '@/pages/Notifications';
import Automation from '@/pages/Automation';
import { StatementIntelligence } from '@/features/statements/StatementIntelligence';
import { FinancialWorkbench } from '@/features/analytics/FinancialWorkbench';
import { mockFetch, renderWithProviders, signIn } from './helpers';

const account = {id:'a1',nickname:'Operating account',currency:'INR',country_code:'IN',account_number_masked:'••••1234',institution:{id:'b1',name:'Bank A'},balances:{}};
const cfg = {provider:'disabled',model:'',configured:false,key_saved:false,external_processing_enabled:false};
const empty = {items:[],total:0,page:1,page_size:20,pages:0};

it('requires a reviewed selection and confirmation before deleting inbox records', async () => {
  signIn(); let body: Record<string,unknown> | undefined;
  mockFetch({'/notification-inbox/bulk':(_url,init)=>{body=JSON.parse(String(init?.body));return {affected:2};},
    '/notification-inbox':{...empty,total:2,pages:1,unread:2,items:[
      {id:'n1',title:'First warning',body:'Check account',severity:'warning',type:'job_failed',created_at:'2026-12-11T10:00:00Z',read_at:null},
      {id:'n2',title:'Second warning',body:'Check sync',severity:'warning',type:'job_failed',created_at:'2026-12-11T10:01:00Z',read_at:null}]},
    '/notifications/preferences':{}});
  renderWithProviders(<Notifications />);
  await userEvent.click(await screen.findByRole('checkbox',{name:'Select current notification page'}));
  await userEvent.click(screen.getByRole('button',{name:'Delete selected'}));
  expect(body).toBeUndefined();
  const dialog=screen.getByRole('dialog',{name:'Delete selected notifications?'});
  expect(dialog).toHaveTextContent('2 selected notifications');
  await userEvent.click(within(dialog).getByRole('button',{name:'Delete notifications'}));
  await waitFor(()=>expect(body).toMatchObject({action:'delete',ids:['n1','n2'],all_matching:false}));
});

it('states that external AI is unavailable and cannot upload without an account and file',async()=>{
  signIn(); mockFetch({'/accounts':[account],'/statement-intelligence/configuration':cfg,'/statement-intelligence':empty});
  renderWithProviders(<StatementIntelligence />);
  expect(await screen.findByText(/No external AI provider is configured/)).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Upload & analyse document'})).toBeDisabled();
  expect(screen.queryByRole('checkbox',{name:/I authorise sending/})).not.toBeInTheDocument();
});

it('requires explicit account and document approval before importing candidate rows',async()=>{
  signIn(); let approved: Record<string,unknown> | undefined;
  const analysis={id:'d1',account_id:'a1',status:'needs_review',created_at:'2026-12-11T10:00:00Z',statement_id:null,error:null,result:{currency:'INR',opening_balance:'100',closing_balance:'150',period_start:'2026-12-01',period_end:'2026-12-02',confidence:'medium',ai_used:false,rows:[{booking_date:'2026-12-02',description:'Receipt',reference:'R1',credit:'50',debit:'0',running_balance:'150'}]}};
  mockFetch({'/accounts':[account],'/statement-intelligence/configuration':cfg,'/statement-intelligence/d1/review':(_url,init)=>{approved=JSON.parse(String(init?.body));return {status:'approved'};},'/statement-intelligence/d1':analysis,'/statement-intelligence':{...empty,items:[analysis],total:1,pages:1}});
  renderWithProviders(<StatementIntelligence />);
  await userEvent.click((await screen.findAllByRole('button',{name:'View & review'}))[0]);
  const approve=await screen.findByRole('button',{name:'Approve & import validated rows'});
  expect(approve).toBeDisabled(); expect(approved).toBeUndefined();
  await userEvent.type(screen.getByLabelText('Review note'),'Checked original document');
  await userEvent.click(screen.getByRole('checkbox',{name:/I checked the source document/}));
  await userEvent.click(approve);
  await waitFor(()=>expect(approved).toMatchObject({account_confirmed:true,currency:'INR',opening_balance:'100',closing_balance:'150',decision:'approve'}));
});

it('keeps currency totals separate and never displays a fabricated combined balance',async()=>{
  signIn(); mockFetch({'/accounts':[account],'/financial-workbench':{date_from:'2026-12-01',date_to:'2026-12-11',accounts:[],balance_totals:{INR:'100.00',AED:'200.00'},metrics:[],history:[],monthly:[],daily:[],categories:[],jobs:{},account_movements:[],insights:[],attention:{missing_verified_balance:0,statements_requiring_review:0,authentication_required:0}}});
  renderWithProviders(<FinancialWorkbench mode="balances" />);
  expect((await screen.findAllByText('INR')).length).toBeGreaterThan(0);
  expect(screen.getByText('AED')).toBeInTheDocument();
  expect(screen.queryByText(/300\.00/)).not.toBeInTheDocument();
});

it('separates automation into five purposeful tabs without starting a bank job',async()=>{
  signIn(); let posts=0;
  const fetch=mockFetch({'/automation':{settings:{master_enabled:false,paused:false},accounts:[],jobs_24h:{}},'/schedules/automation':[], '/schedule-options':{countries:[]},'/jobs':empty});
  renderWithProviders(<Automation />);
  for(const name of ['Overview','Balance Targets & Alerts','Bank Schedules','Saved Bank Screenshots','Recent Activity'])expect(await screen.findByRole('tab',{name})).toBeInTheDocument();
  await userEvent.click(screen.getByRole('tab',{name:'Saved Bank Screenshots'}));
  expect(screen.getByText(/No screenshots are fabricated/)).toBeVisible();
  posts=fetch.mock.calls.filter(([,init])=>init?.method==='POST').length;
  expect(posts).toBe(0);
});
