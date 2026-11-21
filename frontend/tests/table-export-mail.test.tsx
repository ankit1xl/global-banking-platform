import { screen,waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe,expect,it,vi } from 'vitest';
import { TableExport,useTableSelection } from '@/components/ui/TableExport';
import { DataTable } from '@/components/ui/DataTable';
import { MailActivity } from '@/features/accounts/MailActivity';
import { download } from '@/services/http';
import { mockFetch,renderWithProviders,signIn } from './helpers';
vi.mock('@/services/http',async original=>({...await original<typeof import('@/services/http')>(),download:vi.fn().mockResolvedValue(undefined)}));
function Demo(){
 const [scope,setScope]=useState('failed');
 const rows=[{id:'j1'},{id:'j2'}];const selection=useTableSelection(scope,rows);
 return <><button onClick={()=>setScope('succeeded')}>Change filter</button><TableExport resource="jobs" filters={{status:scope}} total={5} selection={selection} /><DataTable selectable selected={selection.tableSelected} onSelect={selection.onSelect} rows={rows} rowKey={r=>r.id} columns={[{key:'id',header:'Job',cell:r=>r.id}]} /></>;
}
describe('Bulk export and mail history',()=>{
 it('exports one chosen row and all filtered results as distinct modes',async()=>{
  signIn();renderWithProviders(<Demo />);
  await userEvent.click(screen.getAllByLabelText('Select row')[0]);
  await userEvent.click(screen.getByRole('button',{name:'Export selected CSV'}));
  await waitFor(()=>expect(download).toHaveBeenCalledWith('/exports/jobs',undefined,'jobs.csv',{format:'csv',filters:{status:'failed'},ids:['j1']}));
  await userEvent.click(screen.getByRole('button',{name:'Select all 5 results'}));
  await userEvent.click(screen.getByRole('button',{name:'Export selected Excel'}));
  await waitFor(()=>expect(download).toHaveBeenCalledWith('/exports/jobs',undefined,'jobs.xlsx',{format:'xlsx',filters:{status:'failed'}}));
 });
 it('clears a selection when the user changes filters',async()=>{
  signIn();renderWithProviders(<Demo />);
  await userEvent.click(screen.getByRole('button',{name:'Select all 5 results'}));
  await userEvent.click(screen.getByRole('button',{name:'Change filter'}));
  expect(await screen.findByRole('button',{name:'Export filtered CSV'})).toBeInTheDocument();
 });
 it('shows real delivery counts and a direct SMTP setup link without claiming inbox delivery',async()=>{
  signIn();mockFetch({'/mail-activity':{items:[],total:0,pages:0,counts:{accepted:2,failed:1,pending:0,skipped:3,cancelled:0},accounts:[{account_id:'a1',account_name:'Savings',account_number_masked:'XXXX0127',configured:true,source:'account',email_enabled:true,recipient_count:1,target:'1000',currency:'INR'}]}});
  renderWithProviders(<MailActivity />);
  expect((await screen.findAllByRole('link',{name:'Set up SMTP & recipients'}))[0]).toHaveAttribute('href','/accounts/a1#smtp');
  expect(screen.getByText(/Saved configuration alone never counts/)).toBeInTheDocument();
  expect(screen.getByRole('button',{name:/SMTP accepted 2/})).toBeInTheDocument();
 });
 it('previews deletion and waits for explicit confirmation before archiving exact IDs',async()=>{
  signIn();let removed:unknown=null;let inspected:unknown=null;
  mockFetch({'/records/jobs/archive-preview':(_url,init)=>{inspected=JSON.parse(String(init?.body));return {ids:['j1'],count:1,blocked:0,description:'Original jobs are retained.',action:'archive'};},
   '/records/jobs/archive':(_url,init)=>{removed=JSON.parse(String(init?.body));return {count:1,cancelled_jobs:0,action:'archive'};}});
  renderWithProviders(<Demo />);
  expect(screen.getByRole('button',{name:'Delete selected'})).toBeDisabled();
  await userEvent.click(screen.getAllByLabelText('Select row')[0]);
  await userEvent.click(screen.getByRole('button',{name:'Delete selected'}));
  expect(await screen.findByRole('dialog')).toBeInTheDocument();
  expect(inspected).toEqual({ids:['j1'],filters:{status:'failed',archived:false},action:'archive'});
  expect(removed).toBeNull();
  await userEvent.click(screen.getByRole('button',{name:'Delete from list'}));
  await waitFor(()=>expect(removed).toEqual({ids:['j1'],filters:{status:'failed',archived:false},action:'archive'}));
 });
 it('does not offer deletion to read-only users',()=>{
  signIn(['automation:read']);renderWithProviders(<Demo />);
  expect(screen.queryByRole('button',{name:'Delete selected'})).toBeNull();
 });
 it('keeps confirmation disabled when all selected jobs are running',async()=>{
  signIn();mockFetch({'/records/jobs/archive-preview':{ids:[],count:0,blocked:5,description:'Running jobs stay visible.',action:'archive'}});
  renderWithProviders(<Demo />);
  await userEvent.click(screen.getByRole('button',{name:'Select all 5 results'}));
  await userEvent.click(screen.getByRole('button',{name:'Delete selected'}));
  expect(await screen.findByRole('button',{name:'Delete from list'})).toBeDisabled();
  expect(screen.getByText(/5 running job/)).toBeInTheDocument();
 });

});
