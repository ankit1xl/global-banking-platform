import { screen,waitFor,within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect,it,vi } from 'vitest';
import { Route,Routes } from 'react-router-dom';
import Expenses from '@/pages/Expenses';
import { ExpenseReportPage,SharedExpenseReport } from '@/features/expenses/ExpenseReports';
import { useAuth } from '@/stores/auth';
import { mockFetch,renderWithProviders,signIn } from './helpers';
const accounts=[{id:'a1',nickname:'Main current',account_number_masked:'****1234',country_code:'GB',currency:'GBP',is_demo:false,institution:{id:'b1',name:'Real bank'}},{id:'a2',nickname:'US current',account_number_masked:'****5678',country_code:'US',currency:'USD',is_demo:false,institution:{id:'b2',name:'US bank'}}];
const category={id:'c1',name:'Rent',colour:'#2563EB',keywords:['rent']};
const metric={currency:'GBP',current_month:'300',previous_month:'80',year_to_date:'380',average_monthly:'31.6667',gross:'300',refunds:'0',net:'300',expenditure:'300',transactions:2,pending_amount:'40',pending_count:1,internal_excluded:'50',duplicates_excluded:0};
const facts={date_from:'2026-12-01',date_to:'2026-12-31',today:'2026-12-12',linked_accounts:2,metrics:[metric,{...metric,currency:'USD',expenditure:'30',current_month:'30'}],monthly:[],categories:[],top_categories:[],banks:[],accounts:[],daily:[],weekly:[],largest:[],recurring:[],coverage:[],notice:'Confirmed records only; currencies stay separate.',comparison:{current_from:'2026-12-01',current_to:'2026-12-12',previous_from:'2026-11-01',previous_to:'2026-11-12',last_year_from:'2025-12-01',last_year_to:'2025-12-12',incomplete_current_month:true,metrics:[],groups:{}}};
const empty={items:[],total:0,page:1,pages:0};
const routes={'/accounts':accounts,'/expenses/facts':facts,'/expenses/categories':[category],'/expenses/transactions':empty,'/expenses/ai-configuration':{configured:false,provider:'disabled',model:''},'/expenses/budgets':[],'/expenses/reports':empty};

it('provides all six expense tabs and separate currency figures without fabricated conversion',async()=>{
 signIn();mockFetch(routes);renderWithProviders(<Expenses/>,{route:'/expenses?month=12&year=2026'});
 for(const label of ['Overview','Transactions','Categories','Monthly Comparison','Budgets','Reports & Sharing'])expect(await screen.findByRole('tab',{name:label})).toBeVisible();
 expect(await screen.findByText('Selected period expenditure / GBP')).toBeVisible();expect(screen.getByText('Selected period expenditure / USD')).toBeVisible();expect(screen.queryByText(/330\.00/)).not.toBeInTheDocument();
 expect(screen.getByLabelText('Include internal transfers')).not.toBeChecked();
});

it('sends account and currency filters to the backend',async()=>{
 signIn();let url='';mockFetch({...routes,'/expenses/facts':u=>{url=u;return facts;}});renderWithProviders(<Expenses/>);
 await screen.findByRole('option',{name:/Real bank.*Main current/});
 await userEvent.selectOptions(screen.getByLabelText('Expense account'),'a1');
 await userEvent.selectOptions(screen.getByLabelText('Expense currency'),'GBP');
 await waitFor(()=>expect(url).toContain('account_id=a1'));expect(url).toContain('currency=GBP');
});

it('shows unavailable AI honestly and never requests suggestions automatically',async()=>{
 signIn();const fetch=mockFetch(routes);renderWithProviders(<Expenses/>,{route:'/expenses?tab=transactions'});
 expect(await screen.findByText(/External AI is unavailable/)).toBeVisible();expect(screen.getByRole('button',{name:'Suggest categories locally'})).toBeDisabled();
 expect(fetch.mock.calls.some(([url])=>String(url).includes('/expenses/suggestions'))).toBe(false);
});

it('creates a custom expense category only after submitting its form',async()=>{
 signIn();let body:Record<string,unknown>|undefined;mockFetch({...routes,'/expenses/categories':(_url,init)=>{if(init?.method==='POST')body=JSON.parse(String(init.body));return init?.method==='POST'?{id:'custom',name:'Team meals'}:[category];}});
 renderWithProviders(<Expenses/>,{route:'/expenses?tab=categories'});await userEvent.click(await screen.findByRole('button',{name:'Add custom category'}));
 const dialog=screen.getByRole('dialog',{name:'Add custom expense category'});await userEvent.type(within(dialog).getByLabelText(/Category name/),'Team meals');await userEvent.type(within(dialog).getByLabelText('Suggestion keywords'),'team lunch');
 expect(body).toBeUndefined();await userEvent.click(within(dialog).getByRole('button',{name:'Save category'}));await waitFor(()=>expect(body).toMatchObject({name:'Team meals',keywords:['team lunch']}));
});

it('requires explicit recipient confirmation before queuing an expense report email',async()=>{
 signIn();let body:Record<string,unknown>|undefined;
 const report={id:'r1',title:'Expense Management - Monthly report',format:'csv',status:'ready',created_at:'2026-12-12T10:00:00Z',size_bytes:500,parameters:{filters:{year:2026,month:12},account_ids:['a1'],kind:'monthly',generated_at:'2026-12-12T10:00:00Z'}};
 mockFetch({...routes,'/expenses/reports':{...empty,items:[report],total:1,pages:1},'/expenses/reports/r1/shares':(_url,init)=>{if(init?.method==='POST'){body=JSON.parse(String(init.body));return {id:'s1',status:'queued',message:'Email queued'};}return [];}});
 renderWithProviders(<Expenses/>,{route:'/expenses/reports'});await userEvent.click((await screen.findAllByRole('button',{name:'Share / history'}))[0]);
 const dialog=screen.getByRole('dialog',{name:'Expense report sharing & history'});await userEvent.selectOptions(within(dialog).getByLabelText('Sharing method'),'email');await userEvent.type(within(dialog).getByLabelText('Report recipients'),'finance@example.com');
 const send=within(dialog).getByRole('button',{name:'Queue report email'});expect(send).toBeDisabled();expect(body).toBeUndefined();
 await userEvent.click(within(dialog).getByRole('checkbox',{name:/I have checked this report/}));await userEvent.click(send);await waitFor(()=>expect(body).toMatchObject({kind:'email',recipients:['finance@example.com'],confirm:true}));
});

it('shows elapsed-day comparisons instead of claiming a complete current month',async()=>{
 signIn();mockFetch(routes);renderWithProviders(<Expenses/>,{route:'/expenses?tab=comparison'});
 expect(await screen.findByText('Current month is incomplete')).toBeVisible();expect(screen.getByText(/equivalent elapsed days/)).toBeVisible();
});

const preview={title:'Expense Management - Monthly report',subtitle:'2026-12-01 to 2026-12-31',kind:'monthly',format:'pdf',generated_at:'2026-12-12T10:00:00Z',date_from:'2026-12-01',date_to:'2026-12-31',filters:{month:12,year:2026},notice:'Confirmed records only.',metrics:[metric],breakdown:{group:'categories',rows:[{label:'Rent',currency:'GBP',amount:'300',transactions:2}]},categories:[{label:'Rent',currency:'GBP',amount:'300',transactions:2}],banks:[],accounts:[],monthly:[{month:'2026-12',currency:'GBP',amount:'300',transactions:2}],coverage:[],budgets:[],largest:[{id:'t1',date:'2026-12-02',bank:'Real bank',account:'Main current',description:'December rent',debit:'250',currency:'GBP',category:'Rent'}],details:[{id:'t1',date:'2026-12-02',bank:'Real bank',account:'Main current',description:'December rent',debit:'250',credit:'0',currency:'GBP',category:'Rent',reference:null,source:'provider'}],transaction_count:2,account_count:1,size_bytes:500};
const report={id:'r1',title:preview.title,format:'pdf',status:'ready',created_at:'2026-12-12T10:00:00Z',size_bytes:500,parameters:{filters:{year:2026,month:12},account_ids:['a1'],kind:'monthly',generated_at:'2026-12-12T10:00:00Z'}};

it('opens a shared report link as a visual preview without any login',async()=>{
 useAuth.getState().clear();let posted:Record<string,unknown>|undefined;
 const fetch=mockFetch({'/expenses/shared/preview':(_url,init)=>{posted=JSON.parse(String(init?.body));return {share:{expires_at:'2026-12-13T10:00:00Z',message:'bb report',created_at:'2026-12-12T10:00:00Z'},report,preview};}});
 const token='t'.repeat(43);window.location.hash='#'+token;
 renderWithProviders(<SharedExpenseReport/>,{route:'/expenses/shared'});
 expect(await screen.findByRole('heading',{name:preview.title})).toBeInTheDocument();
 expect(posted).toEqual({token});expect(screen.getByText(/Shared with you: “bb report”/)).toBeVisible();
 expect(screen.getAllByText('December rent').length).toBeGreaterThan(0);expect(screen.getByRole('button',{name:'Download PDF'})).toBeEnabled();
 const open=vi.spyOn(window,'open').mockImplementation(()=>null);await userEvent.click(screen.getByRole('button',{name:'Open web report'}));expect(open).toHaveBeenCalledWith(`/api/v1/expenses/shared/view/${token}`,'_blank','noopener');open.mockRestore();
 expect(fetch.mock.calls.every(([url])=>!String(url).includes('#'))).toBe(true);
 window.location.hash='';
});

it('explains an expired or revoked shared link instead of showing a report',async()=>{
 useAuth.getState().clear();mockFetch({'/expenses/shared/preview':()=>new Response(JSON.stringify({error:{code:'forbidden',message:'This report link has expired or been revoked. Ask the sender for a new link.',details:null,request_id:null}}),{status:403})});
 window.location.hash='#'+'u'.repeat(43);renderWithProviders(<SharedExpenseReport/>,{route:'/expenses/shared'});
 expect(await screen.findByText('This report cannot be opened.')).toBeVisible();expect(screen.getByText(/expired or been revoked/)).toBeVisible();expect(screen.queryByTestId('expense-report-view')).not.toBeInTheDocument();
 window.location.hash='';
});

it('shows the signed-in visual preview with download and sharing actions',async()=>{
 signIn();mockFetch({...routes,'/expenses/reports/r1/preview':{report,preview},'/expenses/reports/r1/shares':[]});
 renderWithProviders(<Routes><Route path="/expenses/reports/:id" element={<ExpenseReportPage/>}/></Routes>,{route:'/expenses/reports/r1'});
 expect(await screen.findByRole('heading',{name:preview.title})).toBeInTheDocument();expect(screen.getByRole('button',{name:'Download PDF'})).toBeVisible();
 await userEvent.click(screen.getByRole('button',{name:'Share this report'}));
 const dialog=await screen.findByRole('dialog',{name:'Expense report sharing & history'});
 expect(within(dialog).getByRole('option',{name:'Shareable link - anyone with the link'})).toBeInTheDocument();
});
