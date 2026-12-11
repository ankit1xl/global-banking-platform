import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import Institutions from '@/pages/Institutions';
import { mockFetch, renderWithProviders, signIn } from './helpers';

const banks={items:[],total:0,page:1,pages:0,page_size:25};
const account=(id:string,bank:string,country:string,connection:object)=>({id,nickname:`Account ${id}`,holder_name:'Test account holder',account_number_masked:`****${id==='a1'?'1111':'2222'}`,account_type:'savings',currency:country==='IN'?'INR':'AED',country_code:country,institution:{id:`bank-${id}`,name:bank,country_code:country},connection,connection_health:'unknown',last_successful_sync_at:null,automation:null,is_demo:false});

it('lists all accounts in one separate table with bank columns and honest connection statuses',async()=>{
  signIn();mockFetch({'/institutions':banks,'/countries':[{code:'IN',name:'India'},{code:'AE',name:'United Arab Emirates'}],'/accounts':[
    account('a1','HDFC Bank','IN',{status:'active',environment:'local',connection_method:'manual_statement_import',provider_code:'manual_upload',provider_name:'Statement Upload'}),
    account('a2','hdfc bank','IN',{status:'requires_auth',environment:'production',connection_method:'authorised_data_provider',provider_name:'Banking partner'}),
    account('a3','Emirates NBD','AE',{status:'active',environment:'production',connection_method:'authorised_data_provider',provider_name:'Banking partner'}),
  ]});
  renderWithProviders(<Institutions/>);
  await userEvent.click(screen.getByRole('tab',{name:'Bank accounts & connection status'}));
  const table=await screen.findByRole('table');
  expect(screen.getAllByRole('table')).toHaveLength(1);
  expect(within(table).getByRole('columnheader',{name:'Bank'})).toBeInTheDocument();
  expect(within(table).getByText('HDFC Bank')).toBeInTheDocument();
  expect(within(table).getByText('Emirates NBD')).toBeInTheDocument();
  expect(screen.queryByRole('heading',{name:'HDFC Bank'})).not.toBeInTheDocument();
  expect(screen.getByText('Connected live accounts').closest('.card')).toHaveTextContent('1');
  expect(screen.getAllByText('Statement upload only',{selector:'span'}).length).toBeGreaterThan(0);
  expect(screen.getAllByText('Bank approval needed',{selector:'span'}).length).toBeGreaterThan(0);
  expect(screen.getAllByText('****1111').length).toBeGreaterThan(0);
  expect(screen.getAllByRole('link',{name:'View account'}).some(link=>link.getAttribute('href')==='/accounts/a3')).toBe(true);
  await userEvent.selectOptions(screen.getByLabelText('Account country'),'IN');
  expect(within(screen.getByRole('table')).queryByText('Emirates NBD')).not.toBeInTheDocument();
  expect(screen.getByText('Accounts in this view').closest('.card')).toHaveTextContent('2');
});

it('shows an honest empty state when the user has no visible bank accounts',async()=>{
  signIn();mockFetch({'/institutions':banks,'/countries':[],'/accounts':[]});
  renderWithProviders(<Institutions/>);
  await userEvent.click(screen.getByRole('tab',{name:'Bank accounts & connection status'}));
  expect(await screen.findByText('No bank accounts added yet')).toBeVisible();
  expect(screen.getByText('Connected live accounts').closest('.card')).toHaveTextContent('0');
});


it('opens the separate accounts tab directly from its URL',async()=>{
  signIn();mockFetch({'/institutions':banks,'/countries':[],'/accounts':[]});
  renderWithProviders(<Institutions/>,{route:'/institutions?tab=accounts'});
  expect(screen.getByRole('tab',{name:'Bank accounts & connection status'})).toHaveAttribute('aria-selected','true');
  expect(await screen.findByRole('heading',{name:'Bank accounts & connection status'})).toBeInTheDocument();
});
