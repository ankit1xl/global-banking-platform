/* featureos:table-standard-format1@1.8.2 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { DataTable, type Column } from '@/components/ui/DataTable';

type Row = { id: string; name: string; status: 'active' | 'paused'; amount: number; when: string };
const rows: Row[] = Array.from({ length: 25 }, (_, i) => ({
  id: `r${i + 1}`, name: `Account ${i + 1}`, status: i % 3 === 0 ? 'paused' : 'active', amount: (i + 1) * 10.5, when: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`,
}));
const columns: Column<Row>[] = [
  { key: 'name', header: 'Name', cell: (r) => r.name, sortable: true, mobile: 'title', pin: 'left' },
  { key: 'status', header: 'Status', cell: (r) => <span>{r.status}</span>, filterable: true, type: 'status', mobile: 'hidden' },
  { key: 'amount', header: 'Amount', cell: (r) => r.amount.toFixed(2), type: 'money', value: (r) => r.amount, sortable: true, mobile: 'hidden' },
  { key: 'when', header: <span>Date</span>, label: 'Date', cell: (r) => r.when, type: 'date', mobile: 'hidden' },
];

function desktopTable() { return screen.getByRole('table'); }

describe('DataTable standard', () => {
  it('provides search, filters dialog, column manager, export, row actions and a records bar from declarations alone', () => {
    const onView = vi.fn();
    render(<DataTable columns={columns} rows={rows} rowKey={(r) => r.id} pageSize={10} toolbar={{ search: true, exportName: 'accounts' }}
      rowActions={(r) => [{ label: 'View', onClick: () => onView(r.id) }, { label: 'Pause', destructive: true }]} />);
    // records bar + client paging
    expect(screen.getByText('25 records')).toBeInTheDocument();
    expect(screen.getByText(/1–10 of 25/)).toBeInTheDocument();
    expect(within(desktopTable()).getAllByRole('row')).toHaveLength(11);
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByText(/11–20 of 25/)).toBeInTheDocument();
    // search narrows and resets paging
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search…' }), { target: { value: 'Account 2' } });
    expect(screen.getByText(/1–7 of 7/)).toBeInTheDocument(); // Account 2, 20–25
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    // filters dialog has a section per filterable column
    fireEvent.click(screen.getByRole('button', { name: /^Filters/ }));
    const dialog = screen.getByRole('dialog', { name: 'Filters' });
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Status' }), { target: { value: 'paused' } });
    expect(screen.getByText('9 records')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('button', { name: /Filters/ })).toHaveTextContent('1');
    // column manager hides a column
    fireEvent.click(screen.getByRole('button', { name: 'Select columns' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Date/ }));
    expect(within(desktopTable()).queryByRole('columnheader', { name: 'Date' })).not.toBeInTheDocument();
    // row actions menu on the last row
    const menus = within(desktopTable()).getAllByRole('button', { name: 'Row actions' });
    fireEvent.click(menus[menus.length - 1]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'View' }));
    expect(onView).toHaveBeenCalledWith('r25');
    // export produces a CSV with the current (filtered) rows
    const url = vi.fn((_b: Blob) => 'blob:x'); const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: url, revokeObjectURL: revoke });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(url).toHaveBeenCalledTimes(1);
    const blob = url.mock.calls[0][0];
    expect(blob.type).toContain('text/csv');
    click.mockRestore();
  });

  it('sorts client-side by declared type and shows the no-match state with a reset', () => {
    render(<DataTable columns={columns} rows={rows} rowKey={(r) => r.id} toolbar={{ search: true, exportName: false }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Sort by Amount' }));
    const first = within(desktopTable()).getAllByRole('row')[1];
    expect(first).toHaveTextContent('Account 1');
    fireEvent.click(screen.getByRole('button', { name: 'Sort by Amount' }));
    expect(within(desktopTable()).getAllByRole('row')[1]).toHaveTextContent('Account 25');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search…' }), { target: { value: 'zzz' } });
    expect(screen.getByText('No matching records')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search & filters' }));
    expect(screen.queryByText('No matching records')).not.toBeInTheDocument();
  });

  it('shows the bulk-action bar only while rows are selected', () => {
    const Wrapper = () => {
      const [sel, setSel] = useState<Set<string>>(new Set());
      return <DataTable columns={columns} rows={rows.slice(0, 3)} rowKey={(r) => r.id} selectable selected={sel} onSelect={setSel}
        bulkActions={(s) => <button>Archive {s.size}</button>} />;
    };
    render(<Wrapper />);
    expect(screen.queryByRole('region', { name: 'Bulk actions' })).not.toBeInTheDocument();
    fireEvent.click(within(desktopTable()).getByRole('checkbox', { name: 'Select all rows' }));
    expect(screen.getByRole('region', { name: 'Bulk actions' })).toHaveTextContent('3 selected');
    expect(screen.getByRole('button', { name: 'Archive 3' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.queryByRole('region', { name: 'Bulk actions' })).not.toBeInTheDocument();
  });
});
