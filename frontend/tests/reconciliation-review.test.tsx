import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Routes, Route } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import ReconciliationDetail from '@/pages/ReconciliationDetail';
import { mockFetch, renderWithProviders, signIn } from './helpers';

const session = { id: 'r1', account_id: 'a1', account_name: 'Savings', status: 'completed_with_exceptions',
  statement_id: null, available_statement_id: 's1', currency: 'INR', is_demo: false,
  period_start: '2026-11-01', period_end: '2026-11-30', created_at: '2026-11-21T00:00:00Z',
  engine_version: '1', trigger: 'manual', summary: { has_book_side: false, has_statement: false },
  rules: { date_tolerance_days: 3, amount_tolerance_abs: '0.01' }, bank_transaction_count: 1,
  book_entry_count: 0, matched_count: 0, unmatched_bank_count: 0, unmatched_book_count: 0,
  suggested_count: 0, exception_count: 0, match_rate: null, opening_balance: null, closing_balance: null,
  expected_closing_balance: null, balance_difference: null, matches: [], exceptions: [] };
function open(value = session) {
  mockFetch({ '/reconciliation/sessions/r1': value,
    '/transactions': { items: [{ id:'t1', booking_date:'2026-11-11',description:'Bank fee',reference:'R1',
      debit:'20.00',credit:'0.00',currency:'INR',running_balance:'80.00',statement_id:'s1' }],total:1,pages:1 },
    '/accounts': [{id:'a1',nickname:'Savings'}] });
  renderWithProviders(<Routes><Route path="/reconciliation/:id" element={<ReconciliationDetail />} /></Routes>, { route:'/reconciliation/r1' });
}
describe('Reconciliation review flow', () => {
  it('explains missing evidence and shows dated bank rows instead of an empty suggestions table', async () => {
    signIn(); open();
    expect(await screen.findByText('This run has insufficient verification evidence')).toBeInTheDocument();
    expect(screen.getByText('Not compared')).toBeInTheDocument();
    expect(await screen.findAllByText('Bank fee')).not.toHaveLength(0);
    expect(screen.getAllByText('11 Nov 2026')).not.toHaveLength(0);
    expect(screen.getByRole('button', {name:'Run with available statement'})).toBeInTheDocument();
    expect(screen.queryByText('Everything reconciled.')).toBeNull();
  });
  it('preselects this account when importing a cash-book', async () => {
    signIn(); open();
    await userEvent.click(await screen.findByRole('button', {name:'Import cash-book'}));
    expect(screen.getByLabelText('Account')).toHaveValue('a1');
  });
  it('keeps read-only viewers from starting checks or importing records', async () => {
    signIn(['reconciliation:read','transactions:read']); open();
    await screen.findByText('This run has insufficient verification evidence');
    expect(screen.queryByRole('button', {name:'Import cash-book'})).toBeNull();
    expect(screen.queryByRole('button', {name:'Run with available statement'})).toBeNull();
  });
});
