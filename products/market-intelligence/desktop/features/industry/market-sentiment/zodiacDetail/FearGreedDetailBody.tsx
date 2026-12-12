import type { ReactElement } from 'react'

import type { FearGreedDetailRow, FearGreedDetailView } from './fearGreedDetailModel'
import './fearGreedDetail.css'

/**
 * 殿详情抽屉里「寅虎 · 情绪交易所 · 情绪研判」的内容区（用户 2026-12-12 批准 1:1 实现原型）。
 *
 * 与原型逐值对齐：四块顺序（结论 → 读数 → 依据 → 失效条件）、块距 12px、标签 11px、
 * 数值 28px、行 grid 96/1fr/auto、每行时点各自带。**样式不在 props 里，全在 CSS。**
 * 没有的数据不画：哪一行/哪一块的事实缺席就少那一段，不写「暂无」「—」。
 */
export type FearGreedDetailBodyProps = Readonly<{
  view: FearGreedDetailView
  /** 文案解析：标签全部走键，不写死句子。 */
  resolveText: (key: string, params?: Record<string, string | number>) => string
  /** 时刻格式化：按读者时区走统一格式化，组件不自己拼日期。 */
  formatInstant: (iso: string) => string
}>

const LABEL = 'pages.intelligence.portal.dashboard.workLog.detail.tiger'

function Rows(props: Readonly<{
  rows: readonly FearGreedDetailRow[]
  resolveText: FearGreedDetailBodyProps['resolveText']
  formatInstant: FearGreedDetailBodyProps['formatInstant']
}>): ReactElement {
  return (
    <>
      {props.rows.map((row) => (
        <div className={row.strong === true ? 'fear-greed-detail__row fear-greed-detail__row--strong' : 'fear-greed-detail__row'} key={row.labelKey}>
          <span className="fear-greed-detail__k">{props.resolveText(row.labelKey)}</span>
          <span className="fear-greed-detail__v">{row.value}</span>
          <span className="fear-greed-detail__t">{row.observedAt === undefined ? '' : props.formatInstant(row.observedAt)}</span>
        </div>
      ))}
    </>
  )
}

export function FearGreedDetailBody(props: FearGreedDetailBodyProps): ReactElement {
  const { view, resolveText, formatInstant } = props
  const state = view.currentState
  return (
    <div className="fear-greed-detail">
      {state === undefined ? (
        <section className="fear-greed-detail__block">
          <h3 className="fear-greed-detail__label">{resolveText(`${LABEL}.conclusion`)}</h3>
          <div className="fear-greed-detail__verdict">
            <span className="fear-greed-detail__score">{view.verdict.score}</span>
            <span className="fear-greed-detail__unit">{resolveText(`${LABEL}.unit`)}</span>
            {view.verdict.band === undefined ? null : (
              <span className="fear-greed-detail__band">{view.verdict.band}</span>
            )}
          </div>
          {view.verdict.directionKey === undefined ? null : (
            <div className="fear-greed-detail__direction">
              <span className="fear-greed-detail__k">{resolveText(`${LABEL}.direction`)}</span>
              <span className="fear-greed-detail__v">{resolveText(view.verdict.directionKey)}</span>
            </div>
          )}
          {view.verdict.judgement === undefined ? null : (
            <p className="fear-greed-detail__say">{view.verdict.judgement}</p>
          )}
        </section>
      ) : (
        <section className="fear-greed-detail__block">
          <h3 className="fear-greed-detail__label">{resolveText(`${LABEL}.currentState`)}</h3>
          <Rows rows={state} resolveText={resolveText} formatInstant={formatInstant} />
        </section>
      )}

      {view.readings.length === 0 ? null : (
        <section className="fear-greed-detail__block">
          <h3 className="fear-greed-detail__label">
            <span>{resolveText(`${LABEL}.readings`)}</span>
            {view.readingsObservedAt === undefined ? null : (
              <span className="fear-greed-detail__time">{resolveText(`${LABEL}.observedAt`)} {formatInstant(view.readingsObservedAt)}</span>
            )}
          </h3>
          <Rows rows={view.readings} resolveText={resolveText} formatInstant={formatInstant} />
        </section>
      )}

      {view.evidence.length === 0 ? null : (
        <section className="fear-greed-detail__block">
          <h3 className="fear-greed-detail__label">{resolveText(`${LABEL}.evidence`)}</h3>
          <Rows rows={view.evidence} resolveText={resolveText} formatInstant={formatInstant} />
        </section>
      )}

      {view.invalidation === undefined ? null : (
        <section className="fear-greed-detail__block">
          <h3 className="fear-greed-detail__label">{resolveText(`${LABEL}.invalidation`)}</h3>
          <p className="fear-greed-detail__invalidation">{view.invalidation}</p>
        </section>
      )}
    </div>
  )
}
