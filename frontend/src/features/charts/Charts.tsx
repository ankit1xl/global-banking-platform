import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useUi } from '@/stores/ui';
import { date as fmtDate, money } from '@/utils/format';

/**
 * Chart palette derived from the design tokens in tailwind.config.js (brand / olive / accent / amber / slate).
 * Recharts needs literal colours, so the scale values are mirrored here — change them together.
 * Semantics: brand = primary series / money out, olive = positive / money in, accent = secondary, amber = attention.
 */
export const SERIES = { brand: '#2F3772', brandDark: '#A3ABDB', olive: '#227744', oliveDark: '#4FAD71', accent: '#1F9E8A', accentDark: '#6FD3BF',
  amber: '#B45309', amberDark: '#FBBF24', slate: '#64748B', slateDark: '#94A3B8' };
export const CATEGORICAL = [SERIES.brand, SERIES.olive, SERIES.accent, '#7681C3', SERIES.amber, '#82C89A', '#515DA8', SERIES.slate];
export const CATEGORICAL_DARK = [SERIES.brandDark, SERIES.oliveDark, SERIES.accentDark, '#CBD0EC', SERIES.amberDark, '#B4DFC1', '#7681C3', SERIES.slateDark];

export function useChartTheme() {
  const dark = useUi((s) => s.theme) === 'dark';
  return {
    dark,
    primary: dark ? SERIES.brandDark : SERIES.brand,
    positive: dark ? SERIES.oliveDark : SERIES.olive,
    secondary: dark ? SERIES.accentDark : SERIES.accent,
    grid: dark ? '#2A2D3D' : '#EBEDF2',
    axis: dark ? '#969BB0' : '#656B80',
    palette: dark ? CATEGORICAL_DARK : CATEGORICAL,
    tooltip: { background: dark ? '#141620' : '#FFFFFF', border: `1px solid ${dark ? '#2A2D3D' : '#E5E7ED'}`, color: dark ? '#EBEDF4' : '#141726',
      borderRadius: 8, fontSize: 12, padding: '8px 10px', boxShadow: '0 12px 32px -8px rgba(16,24,40,.18)' },
    legend: { fontSize: 12, color: dark ? '#969BB0' : '#656B80', paddingTop: 8 },
  };
}
const useTheme = useChartTheme;

const axisProps = (color: string) => ({ tick: { fill: color, fontSize: 11 }, tickLine: false, axisLine: false });
const compactMoney = (v: number) => money(v, undefined, { compact: true });

/** Empty placeholder used inside chart cards when a series has no plottable points. */
export function ChartEmpty({ text = 'No data in this range' }: { text?: string }) {
  return <div className="flex h-40 items-center justify-center rounded-lg border border-dashed border-line text-[13px] text-muted">{text}</div>;
}

export function BalanceArea({ data, currency, height = 260 }: { data: { date: string; balance: number | null }[];
  currency: string; height?: number }) {
  const t = useTheme();
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id="balFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={t.primary} stopOpacity={0.2} />
            <stop offset="100%" stopColor={t.primary} stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} stroke={t.grid} strokeDasharray="3 3" />
        <XAxis dataKey="date" {...axisProps(t.axis)} minTickGap={36} tickFormatter={(v) => fmtDate(v, { day: '2-digit', month: 'short' })} />
        <YAxis {...axisProps(t.axis)} width={60} tickFormatter={compactMoney} />
        <Tooltip contentStyle={t.tooltip} labelFormatter={(v) => fmtDate(String(v))} formatter={(v: number) => [money(v, currency), 'Balance']} />
        <Area isAnimationActive={false} type="monotone" dataKey="balance" stroke={t.primary} strokeWidth={2} fill="url(#balFill)" dot={false} activeDot={{ r: 4 }} />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function FlowBars({ data, currency, height = 260, xKey = 'date', inKey = 'inflow', outKey = 'outflow' }: {
  data: Record<string, string | number | null>[]; currency: string; height?: number; xKey?: string; inKey?: string; outKey?: string }) {
  const t = useTheme();
  const isMonth = xKey === 'month';
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2}>
        <CartesianGrid vertical={false} stroke={t.grid} strokeDasharray="3 3" />
        <XAxis dataKey={xKey} {...axisProps(t.axis)} minTickGap={24}
          tickFormatter={(v) => isMonth ? fmtDate(`${v}-01`, { month: 'short', year: '2-digit' }) : fmtDate(v, { day: '2-digit', month: 'short' })} />
        <YAxis {...axisProps(t.axis)} width={60} tickFormatter={compactMoney} />
        <Tooltip contentStyle={t.tooltip} cursor={{ fill: t.grid, opacity: 0.5 }}
          labelFormatter={(v) => isMonth ? fmtDate(`${v}-01`, { month: 'long', year: 'numeric' }) : fmtDate(String(v))}
          formatter={(v: number, name: string) => [money(v, currency), name]} />
        <Legend iconType="circle" iconSize={8} wrapperStyle={t.legend} />
        <Bar isAnimationActive={false} dataKey={inKey} name="Money in" fill={t.positive} radius={[3, 3, 0, 0]} maxBarSize={26} />
        <Bar isAnimationActive={false} dataKey={outKey} name="Money out" fill={t.primary} radius={[3, 3, 0, 0]} maxBarSize={26} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function Donut({ data, currency, height = 240 }: { data: { name: string; value: number; colour?: string }[];
  currency: string; height?: number }) {
  const t = useTheme();
  data = data.filter((d) => Number.isFinite(d.value) && d.value > 0);
  const total = data.reduce((s, d) => s + d.value, 0);
  return (
    <div className="flex flex-col sm:flex-row items-center gap-4">
      <div className="w-full sm:w-1/2 min-w-0" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie isAnimationActive={false} data={data} dataKey="value" nameKey="name" innerRadius="64%" outerRadius="92%" paddingAngle={2} stroke="none">
              {data.map((d, i) => <Cell key={d.name} fill={d.colour ?? t.palette[i % t.palette.length]} />)}
            </Pie>
            <text x="50%" y="47%" textAnchor="middle" fill={t.axis} fontSize={11}>Total</text>
            <text x="50%" y="58%" textAnchor="middle" fill={t.primary} fontWeight={600} fontSize={15}>{money(total, currency, { compact: true })}</text>
            <Tooltip contentStyle={t.tooltip} formatter={(v: number, n: string) => [money(v, currency), n]} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <ul className="w-full sm:w-1/2 space-y-2 text-[13px] min-w-0">
        {data.slice(0, 7).map((d, i) => (
          <li key={d.name} className="flex items-center gap-2 min-w-0">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: d.colour ?? t.palette[i % t.palette.length] }} />
            <span className="truncate text-ink">{d.name}</span>
            <span className="ml-auto shrink-0 text-right"><span className="block num text-ink text-xs">{money(d.value, currency, { compact: true })}</span>
              <span className="num text-muted text-[11px]">{total ? `${((d.value / total) * 100).toFixed(0)}%` : '—'}</span></span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function RateLine({ data, height = 220 }: { data: { week: string; match_rate: number | null; exceptions: number }[]; height?: number }) {
  const t = useTheme();
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke={t.grid} strokeDasharray="3 3" />
        <XAxis dataKey="week" {...axisProps(t.axis)} tickFormatter={(v) => fmtDate(v, { day: '2-digit', month: 'short' })} />
        <YAxis yAxisId="l" {...axisProps(t.axis)} width={40} domain={[0, 1]} tickFormatter={(v) => `${Math.round(v * 100)}%`} />
        <YAxis yAxisId="r" orientation="right" {...axisProps(t.axis)} width={32} allowDecimals={false} />
        <Tooltip contentStyle={t.tooltip} labelFormatter={(v) => `Week of ${fmtDate(String(v))}`}
          formatter={(v: number, n: string) => [n === 'Match rate' ? `${(v * 100).toFixed(1)}%` : v, n]} />
        <Legend iconType="circle" iconSize={8} wrapperStyle={t.legend} />
        <Line isAnimationActive={false} yAxisId="l" type="monotone" dataKey="match_rate" name="Match rate" stroke={t.positive} strokeWidth={2} dot={{ r: 3 }} />
        <Line isAnimationActive={false} yAxisId="r" type="monotone" dataKey="exceptions" name="Exceptions" stroke={t.secondary} strokeWidth={2} dot={{ r: 3 }} />
      </LineChart>
    </ResponsiveContainer>
  );
}

export function HBars({ data, currency, height = 260 }: { data: { name: string; value: number; colour?: string }[]; currency: string; height?: number }) {
  const t = useTheme();
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, left: 4, bottom: 0 }}>
        <CartesianGrid horizontal={false} stroke={t.grid} strokeDasharray="3 3" />
        <XAxis type="number" {...axisProps(t.axis)} tickFormatter={compactMoney} />
        <YAxis type="category" dataKey="name" {...axisProps(t.axis)} width={110} />
        <Tooltip contentStyle={t.tooltip} cursor={{ fill: t.grid, opacity: 0.5 }} formatter={(v: number) => [money(v, currency), 'Amount']} />
        <Bar isAnimationActive={false} dataKey="value" radius={[0, 3, 3, 0]} maxBarSize={18}>
          {data.map((d, i) => <Cell key={d.name} fill={d.colour ?? t.palette[i % t.palette.length]} />)}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Generic grouped bars for ad-hoc series (keys are the series names). Values are shown as money in `currency` when given. */
export function SeriesBars({ data, x, keys, currency, height = 240, xFormatter }: { data: Record<string, string | number>[]; x: string; keys: string[];
  currency?: string; height?: number; xFormatter?: (v: string) => string }) {
  const t = useTheme();
  const colours = [t.positive, t.primary, t.secondary, t.palette[3], t.palette[4]];
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2}>
        <CartesianGrid vertical={false} stroke={t.grid} strokeDasharray="3 3" />
        <XAxis dataKey={x} {...axisProps(t.axis)} minTickGap={20} tickFormatter={xFormatter} />
        <YAxis {...axisProps(t.axis)} width={56} tickFormatter={currency ? compactMoney : undefined} allowDecimals={!currency} />
        <Tooltip contentStyle={t.tooltip} cursor={{ fill: t.grid, opacity: 0.5 }} formatter={(v: number, n: string) => [currency ? money(v, currency) : v, n]} />
        {keys.length > 1 && <Legend iconType="circle" iconSize={8} wrapperStyle={t.legend} />}
        {keys.map((k, i) => <Bar key={k} isAnimationActive={false} dataKey={k} fill={colours[i % colours.length]} radius={[3, 3, 0, 0]} maxBarSize={26} />)}
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Multi-series line chart for recorded points (gaps are not interpolated). */
export function SeriesLines({ data, x, series, currency, height = 280, xFormatter }: { data: Record<string, string | number>[]; x: string;
  series: { key: string; name: string }[]; currency?: string; height?: number; xFormatter?: (v: string) => string }) {
  const t = useTheme();
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke={t.grid} strokeDasharray="3 3" />
        <XAxis dataKey={x} {...axisProps(t.axis)} minTickGap={28} tickFormatter={xFormatter} />
        <YAxis {...axisProps(t.axis)} width={60} tickFormatter={currency ? compactMoney : undefined} />
        <Tooltip contentStyle={t.tooltip} labelFormatter={(v) => xFormatter ? xFormatter(String(v)) : String(v)}
          formatter={(v: number, n: string) => [currency ? money(v, currency) : v, n]} />
        <Legend iconType="circle" iconSize={8} wrapperStyle={t.legend} />
        {series.map((s, i) => <Line key={s.key} isAnimationActive={false} dataKey={s.key} name={s.name} stroke={t.palette[i % t.palette.length]}
          strokeWidth={2} connectNulls={false} dot={{ r: 3 }} />)}
      </LineChart>
    </ResponsiveContainer>
  );
}
