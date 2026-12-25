'use client';

import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import styles from './dashboard.module.css';

export type Datum = { i: number; at: string; score: number };

/** The score trend's chart itself, in its own module so ScoreTrend can load recharts lazily. */
export default function ScoreTrendChart({ data, fillId, floor, ticks, tick, day }: {
  data: Datum[];
  fillId: string;
  floor: number;
  ticks: number[];
  tick: (i: number) => string;
  day: (at: string) => string;
}) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data} margin={{ top: 12, right: 12, bottom: 0, left: 0 }}>
        <defs>
          <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--text-1)" stopOpacity={0.1} />
            <stop offset="100%" stopColor="var(--text-1)" stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="i"
          tickFormatter={tick}
          tickLine={false}
          axisLine={false}
          interval="preserveStartEnd"
          minTickGap={32}
          tickMargin={10}
          padding={{ left: 8, right: 8 }}
        />
        <YAxis domain={[floor, 100]} ticks={ticks} tickLine={false} axisLine={false} width={36} tickMargin={6} />
        <Tooltip
          cursor={{ stroke: 'var(--hairline-strong)', strokeWidth: 1 }}
          isAnimationActive={false}
          content={({ active, payload }) => {
            const point = active && payload?.length ? (payload[0].payload as Datum) : null;
            return point ? (
              <div className={styles.tip}>
                <span className={styles.tipValue}>
                  {point.score}
                  <span className={styles.trendUnit}>/100</span>
                </span>
                <span className={styles.tipLabel}>{day(point.at)}</span>
              </div>
            ) : null;
          }}
        />
        <Area
          type="monotone"
          dataKey="score"
          stroke="var(--text-2)"
          strokeWidth={2}
          fill={`url(#${fillId})`}
          isAnimationActive={false}
          activeDot={{ r: 4, fill: 'var(--text-1)', stroke: 'var(--surface)', strokeWidth: 2 }}
          dot={(props: { cx?: number; cy?: number; index?: number }) => {
            const { cx, cy, index } = props;
            if (index !== data.length - 1 || cx === undefined || cy === undefined) return <g key={`dot-${index}`} />;
            return <circle key="latest" cx={cx} cy={cy} r={5} fill="var(--accent)" stroke="var(--surface)" strokeWidth={2} />;
          }}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}
