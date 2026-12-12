/* featureos:table-standard-format1@1.8.2 */
import clsx from 'clsx';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Columns3, Download, Search, SlidersHorizontal, X } from 'lucide-react';
import { isValidElement, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Button, Checkbox, Input, Select } from './primitives';
import { ActionMenu, Dropdown, type MenuItem } from './Menu';
import { Drawer } from './Drawer';
import { EmptyState, ErrorState, TableSkeleton } from './States';

/* ------------------------------------------------------------------------------------------------
 * Table standard. Pages declare columns (key, label, type, align, width/fill, filterable, sortable,
 * stacked/mobile) and row actions; this component supplies the toolbar (search, scope, filters
 * dialog, export, column manager), sort, pin, selection + bulk bar, records bar / pagination and the
 * loading / empty / error states. Server-paged screens keep their own server state and pass it in;
 * small client-side lists let the table do search, filter, sort and paging itself.
 * ---------------------------------------------------------------------------------------------- */

export type ColumnType = 'text' | 'number' | 'money' | 'date' | 'status' | 'badge' | 'actions';

export interface Column<T> {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  /** Plain-text name for the column manager, filters dialog and export headers when `header` is not a string. */
  label?: string;
  /** Semantic type. number/money align right and sort numerically; date sorts chronologically. */
  type?: ColumnType;
  className?: string;
  align?: 'left' | 'right' | 'center';
  sortable?: boolean;
  /** shown on the mobile card; first column is used as the card title. `stacked` is an alias for 'field'. */
  mobile?: 'title' | 'meta' | 'hidden' | 'field';
  stacked?: boolean;
  /** Column can be hidden from the column-visibility menu (default true unless it is the title/actions column). */
  hideable?: boolean;
  /** Fixed width hint, e.g. 'w-40'. */
  width?: string;
  /** Column stretches to take the remaining width. Exactly one column should fill; when none does, the title column fills. */
  fill?: boolean;
  /** Allow the cell text to wrap (descriptions, reasons). Other columns stay on one line and size to their content. */
  wrap?: boolean;
  /** Pin the column to the left edge while the table scrolls horizontally. */
  pin?: 'left';
  /** Offer this column in the Filters dialog (client-side). `true` derives options from the data; an array fixes them. */
  filterable?: boolean | { options?: { value: string; label: string }[]; kind?: 'select' | 'text' };
  /** Raw value used for client-side search, filter, sort and export. Falls back to the cell's text. */
  value?: (row: T) => string | number | null | undefined;
}

export interface TableScope { label?: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void }

export interface TableToolbarConfig {
  /** Client-side free-text search across all columns (or the ones listed). Omit on server-searched tables. */
  search?: boolean | { placeholder?: string; keys?: string[] };
  /** Scope selector shown beside the search box, e.g. "All / Mine / Archived". */
  scope?: TableScope;
  /** Extra controls in the filter slot (selects etc. that the page already owns). */
  filters?: ReactNode;
  /** Client-side filters dialog built from `filterable` columns. Default true when any column is filterable. */
  filterDialog?: boolean;
  /** Column manager. Default true. */
  columns?: boolean;
  /** Client-side CSV export of the current rows (after search/filter). Give the file name. */
  exportName?: string | false;
  /** Right-aligned extra actions. */
  actions?: ReactNode;
  /** Short text shown before the actions, e.g. "256 transactions". */
  summary?: ReactNode;
}

interface Props<T> {
  columns: Column<T>[];
  rows: T[] | undefined;
  rowKey: (row: T) => string;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  empty?: ReactNode;
  onRowClick?: (row: T) => void;
  /** Server-side sort state. When omitted and columns are sortable, sorting runs client-side. */
  sort?: { key: string; order: 'asc' | 'desc' };
  onSort?: (key: string) => void;
  selectable?: boolean;
  selected?: Set<string>;
  onSelect?: (next: Set<string>) => void;
  /** Bulk actions shown in the selection bar while rows are selected. */
  bulkActions?: (selected: Set<string>, rows: T[]) => ReactNode;
  rowClassName?: (row: T) => string | undefined;
  /** Keys of columns hidden by the user (controlled via TableToolbar). Uncontrolled when omitted. */
  hiddenColumns?: Set<string>;
  /** Columns hidden until the user enables them in the column manager (uncontrolled mode only). */
  defaultHidden?: string[];
  /** Row actions rendered as a ⋮ menu in a trailing column. */
  rowActions?: (row: T) => MenuItem[];
  /** Built-in toolbar (search, scope, filters dialog, export, column manager). */
  toolbar?: TableToolbarConfig | true;
  /** Client-side paging with this page size (10/20/50/100 selectable). Omit on server-paged tables. */
  pageSize?: number;
  /** Comfortable (default) or compact row height. */
  density?: 'comfortable' | 'compact';
  /** Max height with sticky header scrolling inside the card. */
  maxHeight?: string;
  /** Accessible name for the table. */
  ariaLabel?: string;
}

/* ---------- helpers ---------- */
function nodeText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join(' ');
  if (isValidElement<{ children?: ReactNode; title?: string; 'aria-label'?: string }>(node)) {
    const p = node.props;
    const inner = nodeText(p.children);
    return inner || p.title || p['aria-label'] || '';
  }
  return '';
}

export function columnValue<T>(c: Column<T>, row: T): string | number {
  const v = c.value ? c.value(row) : undefined;
  if (v !== undefined && v !== null) return v;
  return nodeText(c.cell(row)).replace(/\s+/g, ' ').trim();
}

function compare(a: string | number, b: string | number, type?: ColumnType): number {
  if (type === 'number' || type === 'money') {
    const na = typeof a === 'number' ? a : parseFloat(String(a).replace(/[^\d.-]/g, '')) || 0;
    const nb = typeof b === 'number' ? b : parseFloat(String(b).replace(/[^\d.-]/g, '')) || 0;
    return na - nb;
  }
  if (type === 'date') {
    const da = Date.parse(String(a)), db = Date.parse(String(b));
    if (!Number.isNaN(da) && !Number.isNaN(db)) return da - db;
  }
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

function toCsv(headers: string[], lines: (string | number)[][]): string {
  const esc = (v: string | number) => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // neutralise spreadsheet formulas
    return /[",\n;]/.test(s) || s.startsWith("'") ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [headers.map(esc).join(','), ...lines.map((l) => l.map(esc).join(','))].join('\r\n');
}

export function downloadCsv(filename: string, headers: string[], lines: (string | number)[][]) {
  const blob = new Blob(['﻿' + toCsv(headers, lines)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  document.body.appendChild(a); a.click(); a.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const colName = <T,>(c: Column<T>) => c.label ?? (typeof c.header === 'string' ? c.header : c.key);

/* ---------- DataTable ---------- */
export function DataTable<T>({ columns: declared, rows, rowKey, loading, error, onRetry, empty, onRowClick, sort, onSort,
  selectable, selected, onSelect, bulkActions, rowClassName, hiddenColumns: hiddenProp, defaultHidden, rowActions, toolbar, pageSize: clientPageSize,
  density = 'comfortable', maxHeight, ariaLabel }: Props<T>) {
  const cfg: TableToolbarConfig | undefined = toolbar === true ? {} : toolbar;
  const allColumns = useMemo<Column<T>[]>(() => rowActions
    ? [...declared, { key: 'actions', header: <span className="sr-only">Actions</span>, label: 'Actions', type: 'actions', align: 'right', width: 'w-12', hideable: false, mobile: 'meta',
      cell: (r) => <ActionMenu label="Row actions" items={rowActions(r)} /> }]
    : declared, [declared, rowActions]);

  // Column visibility (controlled or internal)
  const [hiddenState, setHiddenState] = useState<Set<string>>(() => new Set(defaultHidden ?? []));
  const hidden = hiddenProp ?? hiddenState;

  // Client-side search / filters / sort / paging
  const [q, setQ] = useState('');
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [clientSort, setClientSort] = useState<{ key: string; order: 'asc' | 'desc' } | undefined>();
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(clientPageSize ?? 20);
  const effectiveSort = sort ?? clientSort;
  const handleSort = onSort ?? ((key: string) => setClientSort((s) => s?.key === key ? (s.order === 'asc' ? { key, order: 'desc' } : undefined) : { key, order: 'asc' }));
  useEffect(() => { setPage(1); }, [q, filters, rows?.length, size]);

  const filterable = allColumns.filter((c) => c.filterable);
  const searchable = !!cfg?.search;
  const processed = useMemo(() => {
    if (!rows) return rows;
    let out = rows;
    const needle = q.trim().toLowerCase();
    if (searchable && needle) {
      const keys = typeof cfg?.search === 'object' && cfg.search.keys ? new Set(cfg.search.keys) : null;
      const cols = allColumns.filter((c) => c.type !== 'actions' && (!keys || keys.has(c.key)));
      out = out.filter((r) => cols.some((c) => String(columnValue(c, r)).toLowerCase().includes(needle)));
    }
    for (const [key, val] of Object.entries(filters)) {
      if (!val) continue;
      const c = allColumns.find((x) => x.key === key); if (!c) continue;
      const kind = typeof c.filterable === 'object' && c.filterable.kind === 'text' ? 'text' : 'select';
      out = out.filter((r) => kind === 'text' ? String(columnValue(c, r)).toLowerCase().includes(val.toLowerCase()) : String(columnValue(c, r)) === val);
    }
    if (!sort && clientSort) {
      const c = allColumns.find((x) => x.key === clientSort.key);
      if (c) out = [...out].sort((a, b) => compare(columnValue(c, a), columnValue(c, b), c.type) * (clientSort.order === 'asc' ? 1 : -1));
    }
    return out;
  }, [rows, q, filters, clientSort, sort, allColumns, searchable, cfg?.search]);

  const total = processed?.length ?? 0;
  const paged = clientPageSize && processed ? processed.slice((page - 1) * size, page * size) : processed;
  const columns = hidden.size ? allColumns.filter((c) => !hidden.has(c.key)) : allColumns;

  const exportCsv = () => {
    const cols = columns.filter((c) => c.type !== 'actions' && c.key !== 'actions');
    downloadCsv(cfg?.exportName || 'export', cols.map(colName), (processed ?? []).map((r) => cols.map((c) => columnValue(c, r))));
  };

  const head = cfg && (
    <TableToolbar<T> search={searchable ? q : undefined} onSearch={searchable ? setQ : undefined}
      searchPlaceholder={typeof cfg.search === 'object' && cfg.search.placeholder ? cfg.search.placeholder : 'Search…'}
      scope={cfg.scope} filters={cfg.filters} summary={cfg.summary ?? (rows ? `${total.toLocaleString('en-GB')} record${total === 1 ? '' : 's'}` : undefined)}
      columns={cfg.columns === false ? undefined : allColumns} hiddenColumns={hidden} onHiddenColumns={hiddenProp ? undefined : setHiddenState}
      filterCount={Object.values(filters).filter(Boolean).length}
      advanced={(cfg.filterDialog ?? filterable.length > 0) && filterable.length > 0 ? (
        <ClientFilters columns={filterable} rows={rows ?? []} values={filters} onChange={setFilters} />
      ) : undefined}
      onClearFilters={() => setFilters({})}
      actions={<>
        {cfg.exportName !== false && <Button variant="outline" size="sm" icon={<Download className="h-3.5 w-3.5" />} disabled={!total} onClick={exportCsv} aria-label="Export CSV">Export</Button>}
        {cfg.actions}
      </>} />
  );

  const selectionBar = selectable && selected && selected.size > 0 && (
    <div className="flex flex-wrap items-center gap-2 border-b border-line bg-brand-50/60 px-4 py-2 text-[13px] dark:bg-brand-900/20" role="region" aria-label="Bulk actions">
      <span className="font-medium text-ink num">{selected.size} selected</span>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        {bulkActions?.(selected, (rows ?? []).filter((r) => selected.has(rowKey(r))))}
        <Button variant="ghost" size="sm" onClick={() => onSelect?.(new Set())}>Clear</Button>
      </div>
    </div>
  );

  let body: ReactNode;
  if (error) body = <ErrorState error={error} onRetry={onRetry} />;
  else if (loading && !rows) body = <TableSkeleton cols={Math.min(columns.length, 6)} />;
  else if (!rows?.length) body = <>{empty ?? <EmptyState title="Nothing to show yet" />}</>;
  else if (!paged?.length) body = <EmptyState title="No matching records" body="Clear the search or filters to see everything again."
    action={<Button variant="outline" size="sm" onClick={() => { setQ(''); setFilters({}); }}>Clear search &amp; filters</Button>} />;
  else body = <TableBody columns={columns} rows={paged} rowKey={rowKey} loading={loading} onRowClick={onRowClick} sort={effectiveSort}
    onSort={handleSort} canSort={!!onSort || columns.some((c) => c.sortable)} selectable={selectable} selected={selected} onSelect={onSelect}
    rowClassName={rowClassName} density={density} maxHeight={maxHeight} ariaLabel={ariaLabel} />;

  return (
    <>
      {head}
      {selectionBar}
      {body}
      {clientPageSize && !!rows?.length && !!paged?.length && (
        <Pagination page={page} pages={Math.max(1, Math.ceil(total / size))} total={total} pageSize={size} onPage={setPage} onPageSize={setSize} />
      )}
    </>
  );
}

/* ---------- Filters dialog content (client-side) ---------- */
function ClientFilters<T>({ columns, rows, values, onChange }: { columns: Column<T>[]; rows: T[]; values: Record<string, string>; onChange: (v: Record<string, string>) => void }) {
  return (
    <div className="grid gap-4">
      {columns.map((c) => {
        const spec = typeof c.filterable === 'object' ? c.filterable : {};
        const kind = spec.kind ?? 'select';
        const id = `flt-${c.key}`;
        const options = spec.options ?? [...new Set(rows.map((r) => String(columnValue(c, r))).filter(Boolean))].sort().map((v) => ({ value: v, label: v }));
        return (
          <section key={c.key} aria-labelledby={`${id}-label`}>
            <label id={`${id}-label`} htmlFor={id} className="label">{colName(c)}</label>
            {kind === 'text'
              ? <Input id={id} value={values[c.key] ?? ''} placeholder="Contains…" onChange={(e) => onChange({ ...values, [c.key]: e.target.value })} />
              : <Select id={id} value={values[c.key] ?? ''} onChange={(e) => onChange({ ...values, [c.key]: e.target.value })}>
                <option value="">Any</option>
                {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>}
          </section>
        );
      })}
    </div>
  );
}

/* ---------- Table body (desktop table + mobile cards) ---------- */
function TableBody<T>({ columns, rows, rowKey, loading, onRowClick, sort, onSort, canSort, selectable, selected, onSelect, rowClassName, density, maxHeight, ariaLabel }: {
  columns: Column<T>[]; rows: T[]; rowKey: (r: T) => string; loading?: boolean; onRowClick?: (r: T) => void; sort?: { key: string; order: 'asc' | 'desc' };
  onSort: (k: string) => void; canSort: boolean; selectable?: boolean; selected?: Set<string>; onSelect?: (s: Set<string>) => void;
  rowClassName?: (r: T) => string | undefined; density: 'comfortable' | 'compact'; maxHeight?: string; ariaLabel?: string }) {
  const allSelected = !!selected && rows.every((r) => selected.has(rowKey(r)));
  const someSelected = !!selected && rows.some((r) => selected.has(rowKey(r)));
  const toggleAll = (v: boolean) => { const next = new Set(selected); rows.forEach((r) => (v ? next.add(rowKey(r)) : next.delete(rowKey(r)))); onSelect?.(next); };
  const toggle = (id: string, v: boolean) => { const next = new Set(selected); if (v) next.add(id); else next.delete(id); onSelect?.(next); };
  const title = columns.find((c) => c.mobile === 'title') ?? columns.find((c) => c.type !== 'actions') ?? columns[0];
  const actions = columns.filter((c) => c.type === 'actions');
  const meta = columns.filter((c) => c.mobile === 'meta' && c.type !== 'actions');
  const fields = columns.filter((c) => c !== title && !meta.includes(c) && !actions.includes(c) && c.mobile !== 'hidden');
  const pad = density === 'compact' ? 'px-3 py-1.5' : 'px-4 py-2.5';
  const alignOf = (c: Column<T>) => c.align ?? ((c.type === 'number' || c.type === 'money') ? 'right' : 'left');
  const alignClass = (a: 'left' | 'right' | 'center') => a === 'right' ? 'text-right' : a === 'center' ? 'text-center' : 'text-left';
  // Exactly one column absorbs the spare width; every other column shrinks to its content and stays on one line
  // (`width: 1px` + nowrap is the auto-layout idiom for "as wide as the content"). `wrap` columns share the spare width too.
  const fillCol = columns.find((c) => c.fill) ?? title;
  // The fill column is `width:100%; max-width:0` so text inside it can truncate; its inner wrapper keeps a sensible minimum.
  const sizeClass = (c: Column<T>) => c === fillCol ? 'w-full max-w-0' : c.wrap ? 'w-auto whitespace-normal' : clsx('whitespace-nowrap', !c.width && 'w-px');
  const cellWrap = (c: Column<T>, node: ReactNode) => c === fillCol ? <div className="min-w-[14rem]">{node}</div> : c.wrap ? <div className="min-w-[11rem] max-w-[26rem]">{node}</div> : node;
  const [scrolled, setScrolled] = useState(false);
  const pinClass = (c: Column<T>, head?: boolean) => c.pin === 'left' ? clsx('sticky left-0 z-[2]', scrolled && 'shadow-[inset_-1px_0_0_rgb(var(--line)),4px_0_12px_-6px_rgba(15,23,42,0.18)]',
    head ? 'bg-surface-2' : 'bg-surface group-hover:bg-surface-2') : '';

  return (
    <>
      <div className={clsx('hidden md:block overflow-x-auto', loading && 'opacity-60 transition-opacity')} style={maxHeight ? { maxHeight, overflowY: 'auto' } : undefined}
        onScroll={(e) => { const s = e.currentTarget.scrollLeft > 0; if (s !== scrolled) setScrolled(s); }}>
        <table className="w-full text-[13px] border-separate border-spacing-0" aria-label={ariaLabel}>
          <thead className="sticky top-0 z-[3] bg-surface-2/95 backdrop-blur">
            <tr>
              {selectable && (
                <th className={clsx('w-px pl-4 pr-1 border-b border-line', density === 'compact' ? 'py-1.5' : 'py-2')}>
                  <Checkbox label="Select all rows" checked={allSelected} indeterminate={someSelected} onChange={toggleAll} />
                </th>
              )}
              {columns.map((c) => {
                const active = sort?.key === c.key;
                return (
                  <th key={c.key} scope="col" aria-sort={active ? (sort!.order === 'asc' ? 'ascending' : 'descending') : undefined}
                    className={clsx('border-b border-line text-[12px] font-semibold text-muted whitespace-nowrap',
                      density === 'compact' ? 'px-3 py-1.5' : 'px-4 py-2', alignClass(alignOf(c)), c.width, c === fillCol ? 'w-full max-w-0' : !c.width && !c.wrap && 'w-px', pinClass(c, true), c.className)}>
                    {c.sortable && canSort ? (
                      <button type="button" className={clsx('inline-flex items-center gap-1 hover:text-ink rounded', active && 'text-ink')} onClick={() => onSort(c.key)}
                        aria-label={`Sort by ${colName(c)}`}>
                        {c.header}
                        {active ? (sort!.order === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />) : <ArrowUpDown className="h-3 w-3 opacity-40" />}
                      </button>
                    ) : c.header}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const id = rowKey(r);
              const isSelected = selected?.has(id);
              return (
                <tr key={id} onClick={onRowClick ? () => onRowClick(r) : undefined} aria-selected={isSelected || undefined}
                  className={clsx('group transition-colors', onRowClick && 'cursor-pointer', 'hover:bg-surface-2/70',
                    isSelected && 'bg-brand-50/70 dark:bg-brand-900/20', rowClassName?.(r))}>
                  {selectable && (
                    <td className={clsx('w-px pl-4 pr-1 border-b border-line', pad)} onClick={(e) => e.stopPropagation()}>
                      <Checkbox label="Select row" checked={!!isSelected} onChange={(v) => toggle(id, v)} />
                    </td>
                  )}
                  {columns.map((c) => (
                    <td key={c.key} onClick={c.type === 'actions' ? (e) => e.stopPropagation() : undefined}
                      className={clsx('align-middle border-b border-line leading-5', pad, sizeClass(c), c.width, alignClass(alignOf(c)), alignOf(c) === 'right' && 'num', pinClass(c), c.className)}>
                      {cellWrap(c, c.cell(r))}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <ul className="md:hidden divide-y divide-line" aria-label={ariaLabel}>
        {rows.map((r) => {
          const id = rowKey(r);
          return (
            <li key={id} className={clsx('px-4 py-3.5', onRowClick && 'active:bg-surface-2', selected?.has(id) && 'bg-brand-50/70 dark:bg-brand-900/20', rowClassName?.(r))}
              onClick={onRowClick ? () => onRowClick(r) : undefined}>
              <div className="flex items-start gap-3">
                {selectable && (
                  <div className="pt-0.5" onClick={(e) => e.stopPropagation()}>
                    <Checkbox label="Select row" checked={!!selected?.has(id)} onChange={(v) => toggle(id, v)} />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 font-medium text-ink">{title.cell(r)}</div>
                    {meta.length > 0 && <div className="shrink-0 max-w-[55%] text-right num">{meta.map((m) => <div key={m.key} className="min-w-0 break-words">{m.cell(r)}</div>)}</div>}
                  </div>
                  {fields.length > 0 && (
                    <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5">
                      {fields.map((f) => (
                        <div key={f.key} className="min-w-0">
                          <dt className="text-[11px] uppercase tracking-wide text-muted">{f.label ?? f.header}</dt>
                          <dd className="text-[13px] text-ink truncate">{f.cell(r)}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  {actions.length > 0 && (
                    <div className="mt-3 flex flex-wrap items-center justify-end gap-2 [&>*]:max-w-full" onClick={(e) => e.stopPropagation()}>
                      {actions.map((a) => <div key={a.key} className="flex flex-wrap items-center gap-2 min-w-0">{a.cell(r)}</div>)}
                    </div>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/* ---------- Toolbar ----------
 * Search, scope, filter slot, Filters dialog (drawer), column manager and actions. Pure presentation: the caller owns
 * the state so filtering can stay connected to the backend on server-paged tables.
 */
export function TableToolbar<T>({ search, onSearch, searchPlaceholder = 'Search…', scope, filters, advanced, advancedOpen, filterCount, onClearFilters, actions, columns,
  hiddenColumns, onHiddenColumns, summary, className }: {
  search?: string; onSearch?: (v: string) => void; searchPlaceholder?: string; scope?: TableScope;
  filters?: ReactNode; advanced?: ReactNode; /** Open the Filters dialog initially. */ advancedOpen?: boolean;
  /** Number of active advanced filters, shown on the Filters button. */ filterCount?: number; onClearFilters?: () => void; actions?: ReactNode;
  columns?: Column<T>[]; hiddenColumns?: Set<string>; onHiddenColumns?: (next: Set<string>) => void;
  summary?: ReactNode; className?: string }) {
  const [showAdvanced, setShowAdvanced] = useState(!!advancedOpen);
  const hideable = (columns ?? []).filter((c) => c.hideable !== false && c.mobile !== 'title' && c.key !== 'actions' && c.type !== 'actions');
  return (
    <div className={clsx('border-b border-line', className)}>
      <div className="flex flex-col gap-2 p-3 sm:flex-row sm:flex-wrap sm:items-center">
        {onSearch && (
          <div className="relative sm:w-72">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted" aria-hidden />
            <Input type="search" aria-label={searchPlaceholder} placeholder={searchPlaceholder} value={search ?? ''} onChange={(e) => onSearch(e.target.value)} className="pl-8 pr-8" />
            {search && <button type="button" aria-label="Clear search" onClick={() => onSearch('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted hover:text-ink"><X className="h-3.5 w-3.5" /></button>}
          </div>
        )}
        {scope && (
          <div role="group" aria-label={scope.label ?? 'Scope'} className="inline-flex max-w-full overflow-x-auto rounded-lg border border-line bg-surface-2 p-0.5">
            {scope.options.map((o) => (
              <button key={o.value} type="button" aria-pressed={scope.value === o.value} onClick={() => scope.onChange(o.value)}
                className={clsx('whitespace-nowrap rounded-md px-2.5 py-1 text-[12.5px] font-medium transition-colors',
                  scope.value === o.value ? 'bg-surface text-ink shadow-card' : 'text-muted hover:text-ink')}>{o.label}</button>
            ))}
          </div>
        )}
        {filters && <div className="flex flex-wrap items-center gap-2">{filters}</div>}
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          {summary && <span className="text-[12.5px] text-muted">{summary}</span>}
          {advanced && (
            <Button variant="outline" size="sm" icon={<SlidersHorizontal className="h-3.5 w-3.5" />} aria-expanded={showAdvanced} aria-haspopup="dialog"
              onClick={() => setShowAdvanced(true)}>Filters{!!filterCount && <span className="rounded-full bg-brand-600 px-1.5 text-[10.5px] font-semibold text-white num dark:bg-brand-400">{filterCount}</span>}</Button>
          )}
          {onHiddenColumns && hideable.length > 0 && (
            <Dropdown label="Select columns" align="end" width={240}
              items={hideable.map((c) => ({
                label: <span className="flex items-center gap-2"><Checkbox label={colName(c)} checked={!hiddenColumns?.has(c.key)} onChange={() => undefined} />{colName(c)}</span>,
                onClick: () => { const next = new Set(hiddenColumns); if (next.has(c.key)) next.delete(c.key); else next.add(c.key); onHiddenColumns(next); },
              }))}
              trigger={({ ref, ...p }) => (
                <Button ref={ref as (el: HTMLButtonElement | null) => void} variant="outline" size="sm" icon={<Columns3 className="h-3.5 w-3.5" />}
                  onClick={p.onClick} aria-expanded={p['aria-expanded']} aria-haspopup="menu" aria-label="Select columns">Columns</Button>
              )} />
          )}
          {actions}
        </div>
      </div>
      {advanced && (
        <Drawer open={showAdvanced} onClose={() => setShowAdvanced(false)} title="Filters" description="Narrow the table. Changes apply immediately."
          footer={<>
            {onClearFilters && <Button variant="ghost" onClick={onClearFilters} disabled={!filterCount}>Clear all</Button>}
            <Button onClick={() => setShowAdvanced(false)}>Done</Button>
          </>}>
          {advanced}
        </Drawer>
      )}
    </div>
  );
}

/* ---------- Records bar / pagination ---------- */
export const PAGE_SIZES = [10, 20, 50, 100];

export function Pagination({ page, pages, total, onPage, pageSize, onPageSize, pageSizes = PAGE_SIZES, className }: { page: number; pages: number; total: number;
  onPage: (p: number) => void; pageSize: number; onPageSize?: (n: number) => void; pageSizes?: number[]; className?: string }) {
  if (total === 0) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const last = Math.max(1, pages);
  const sizes = pageSizes.includes(pageSize) ? pageSizes : [...pageSizes, pageSize].sort((a, b) => a - b);
  return (
    <div className={clsx('flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-2.5 text-[12.5px] text-muted', className)} role="navigation" aria-label="Pagination">
      <div className="flex items-center gap-3">
        <span className="num">{from.toLocaleString('en-GB')}–{to.toLocaleString('en-GB')} of {total.toLocaleString('en-GB')}</span>
        {onPageSize && (
          <label className="hidden sm:flex items-center gap-1.5">
            <span>Rows</span>
            <Select aria-label="Rows per page" value={pageSize} onChange={(e) => onPageSize(Number(e.target.value))} className="h-7 w-[72px] text-[12.5px] py-0">
              {sizes.map((n) => <option key={n} value={n}>{n}</option>)}
            </Select>
          </label>
        )}
      </div>
      <div className="flex items-center gap-1">
        <Button variant="outline" size="icon-sm" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page"
          icon={<ChevronLeft className="h-4 w-4" />} />
        <span className="px-2 num">Page {page} / {last}</span>
        <Button variant="outline" size="icon-sm" disabled={page >= last} onClick={() => onPage(page + 1)} aria-label="Next page"
          icon={<ChevronRight className="h-4 w-4" />} />
      </div>
    </div>
  );
}
