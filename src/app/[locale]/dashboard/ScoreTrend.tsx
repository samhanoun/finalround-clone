'use client';

import { useId } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import dynamic from 'next/dynamic';
import { Link } from '@/i18n/routing';
import type { TrendPoint } from './homeData';
import { useInBrowser } from './LocalDateTime';
import styles from './dashboard.module.css';
import type { Datum } from './ScoreTrendChart';

// The chart library (recharts, about 100 KB compressed) loads after the page
// shows, into the chart's own sized box, so Home's first paint doesn't wait for it.
const ScoreTrendChart = dynamic(() => import('./ScoreTrendChart'), { ssr: false });

/**
 * Home's one rich element: the practice score over the latest scored
 * interviews. A neutral line, Ember on the latest point only, muted mono
 * labels. Under two points there is no trend yet, so it says so instead.
 */
export function ScoreTrend({ points }: { points: TrendPoint[] }) {
  const t = useTranslations('Home.trend');
  const format = useFormatter();
  const inBrowser = useInBrowser();
  const fillId = `trend-fill-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const data: Datum[] = points.map((point, i) => ({ i, at: point.at, score: point.score }));
  const latest = data.at(-1);
  const previous = data.at(-2);
  const enough = data.length >= 2 && latest && previous;
  const day = (at: string) => format.dateTime(new Date(at), { month: 'short', day: 'numeric' });
  // Several interviews on one day share a date: only the last of them carries the tick label.
  const tick = (i: number) => (data[i] && !(data[i + 1] && day(data[i + 1].at) === day(data[i].at)) ? day(data[i].at) : '');

  // The axis starts a little below the lowest score, on a step of 20 so its middle tick is round, and always reaches 100.
  const low = data.length ? Math.min(...data.map((d) => d.score)) : 0;
  const floor = Math.max(0, Math.floor((low - 10) / 20) * 20);
  const ticks = [floor, (floor + 100) / 2, 100];

  const diff = enough ? latest.score - previous.score : 0;

  return (
    <section className={`card ${styles.trend}`} aria-labelledby="score-trend-title">
      <div className={`cardInner ${styles.trendInner}`}>
        <div className={styles.trendHead}>
          <div>
            <h2 className="cardTitle" id="score-trend-title">
              {t('title')}
            </h2>
            <p className="cardDesc">{t('desc', { count: data.length })}</p>
          </div>
          {enough ? (
            <div className={styles.trendFigure}>
              <span className={styles.trendValue}>
                {format.number(latest.score)}
                <span className={styles.trendUnit}>/100</span>
              </span>
              <span className={styles.trendChange}>
                {diff === 0 ? t('samePrevious') : t('vsPrevious', { diff: format.number(diff, { signDisplay: 'exceptZero' }) })}
              </span>
            </div>
          ) : null}
        </div>

        {enough ? (
          <>
            <div className={styles.chart} aria-hidden="true">
              {inBrowser ? (
                <ScoreTrendChart data={data} fillId={fillId} floor={floor} ticks={ticks} tick={tick} day={day} />
              ) : null}
            </div>
            {/* The same scores for screen readers, as a list. */}
            <ol className="srOnly" aria-label={t('listLabel')}>
              {data.map((point) => (
                <li key={point.i}>
                  {inBrowser ? t('point', { date: day(point.at), score: point.score }) : point.score}
                </li>
              ))}
            </ol>
          </>
        ) : (
          <div className={styles.trendEmpty}>
            <p>{latest ? t('emptyOne', { score: latest.score }) : t('emptyNone')}</p>
            <Link className="button buttonSmall" href="/interview">
              {t('practice')}
            </Link>
          </div>
        )}
      </div>
    </section>
  );
}
