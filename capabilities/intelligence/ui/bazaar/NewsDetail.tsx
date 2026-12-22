import type { ReactElement, ReactNode } from 'react'

import {
  bazaarKey,
  bazaarDeepReadText,
  bazaarNewsKindText,
  bazaarSensitivityText,
  bazaarSourceText,
  type BazaarNewsItem,
  type BazaarResolveText
} from './bazaarModel'
import type { BazaarTime } from './bazaarTime'

const SCALE_KEYS = ['s1', 's2', 's3', 's4', 's5'] as const

export type NewsDetailProps = Readonly<{
  item: BazaarNewsItem
  resolveText: BazaarResolveText
  time: BazaarTime
}>

function Section(props: Readonly<{ title: string; children: ReactNode }>): ReactElement {
  return (
    <div className="section">
      <h4>{props.title}</h4>
      {props.children}
    </div>
  )
}

/** 新闻详情：头部 + 原有四块 + 分析结论 7 块（缺块不画；顺序与 v2 app.js 一致）。 */
export function NewsDetail({ item, resolveText: t, time }: NewsDetailProps): ReactElement {
  const source = bazaarSourceText(item.source, t)
  const fact = item.fact ?? ''
  const interpretationFact = item.interpretationFact ?? ''
  const bodyExcerpt = item.bodyExcerpt ?? ''
  const sourceLine = time.dateTime(item.publishedAt)
  const sensitivity = bazaarSensitivityText(item.sensitivity, t)
  const deepRead = bazaarDeepReadText(item.deepRead, t)

  const stats: ReactElement[] = []
  if (item.magnitude !== null) {
    stats.push(<span className="mag-stat mag" key="magnitude">{t(bazaarKey('news.magnitudeStat'), { n: item.magnitude })}</span>)
  }
  if (item.systemic !== null) {
    stats.push(
      <span className="mag-stat" key="systemic">
        {t(bazaarKey('news.systemicStat'), { value: t(bazaarKey(item.systemic ? 'news.systemicYes' : 'news.systemicNo')) })}
      </span>
    )
  }
  if (sensitivity !== '') {
    stats.push(<span className="mag-stat" key="sensitivity">{t(bazaarKey('news.sensitivityStat'), { value: sensitivity })}</span>)
  }
  const scaleRows = SCALE_KEYS.flatMap((key) => {
    const value = item[key]
    if (value === null) return []
    const reasonKey = `${key}Reason` as const
    const reason = item[reasonKey] ?? ''
    return [
      <div className="mag-row" key={key}>
        <span className="mag-k">{t(bazaarKey(`news.scale.${key}`))}</span>
        <span className="mag-v">{value}</span>
        <span className="mag-reason">{reason}</span>
      </div>
    ]
  })
  const allScalePresent = SCALE_KEYS.every((key) => item[key] !== null)
  const formula = allScalePresent && item.magnitudeScore !== null && item.s1 !== null && item.s2 !== null
    && item.s3 !== null && item.s4 !== null && item.s5 !== null
    ? (
      <p className="mag-formula">
        {t(bazaarKey('news.formula'), {
          score: item.magnitudeScore,
          s1: item.s1,
          s2: item.s2,
          s3: item.s3,
          s4: item.s4,
          s5: item.s5
        })}
      </p>
    )
    : null

  const extracted: ReactElement[] = []
  const kind = bazaarNewsKindText(item.eventKind, t)
  if (kind !== '') {
    extracted.push(
      <div className="kv" key="kind">
        <span className="kv-k">{t(bazaarKey('news.kind'))}</span>
        <span className="kv-v">{kind}</span>
      </div>
    )
  }
  if (item.entities.length > 0) {
    extracted.push(
      <div className="kv" key="entities">
        <span className="kv-k">{t(bazaarKey('news.entities'))}</span>
        <span className="kv-v">
          {item.entities.map((entity) => <span className="chip" key={entity}>{entity}</span>)}
        </span>
      </div>
    )
  }
  if (item.quotes.length > 0) {
    extracted.push(
      <div className="kv" key="quotes">
        <span className="kv-k">{t(bazaarKey('news.quotes'))}</span>
        <div className="kv-v quotes">
          {item.quotes.map((quote, index) => <div className="quote" key={index}>{quote}</div>)}
        </div>
      </div>
    )
  }
  const checks = (item.checks ?? []).filter((check) => check && check.effect !== 'unrelated')

  return (
    <>
      <div className="kicker">{t(bazaarKey('news.kicker'))}</div>
      <h3>{item.title}</h3>
      <div className="detail-chips">
        {source === '' ? null : <span className="chip">{source}</span>}
        {sourceLine === '' ? null : <span className="chip">{t(bazaarKey('news.published'), { time: sourceLine })}</span>}
        {deepRead === '' ? null : <span className="chip">{t(bazaarKey('news.deepRead'), { value: deepRead })}</span>}
        {item.audience ? <span className="chip">{t(bazaarKey('news.audienceChip'), { value: item.audience })}</span> : null}
      </div>
      {!item.scored ? (
        <div className="section"><p className="muted">{t(bazaarKey('news.scoreStateAdmission'))}</p></div>
      ) : null}
      {item.titleEn ? <Section title={t(bazaarKey('news.originalTitle'))}><p>{item.titleEn}</p></Section> : null}
      {fact !== '' ? <Section title={t(bazaarKey('news.factTitle'))}><p>{fact}</p></Section> : null}
      {interpretationFact !== '' && interpretationFact !== fact ? (
        <Section title={t(bazaarKey('news.interpretationFactTitle'))}><p>{interpretationFact}</p></Section>
      ) : null}
      {item.market ? <Section title={t(bazaarKey('news.marketTitle'))}><p>{item.market}</p></Section> : null}
      {bodyExcerpt !== '' ? (
        <Section
          title={item.bodyChars
            ? t(bazaarKey('news.excerptTitle'), { n: bodyExcerpt.length, m: item.bodyChars })
            : t(bazaarKey('news.excerptTitleNoFull'), { n: bodyExcerpt.length })}
        >
          <p>{bodyExcerpt}{item.bodyChars && item.bodyChars > bodyExcerpt.length ? '…' : ''}</p>
        </Section>
      ) : null}
      {(item.reason ?? '') === '' && fact === '' && bodyExcerpt === '' ? (
        <div className="section"><p className="muted">{t(bazaarKey('news.emptyBody'))}</p></div>
      ) : null}
      {item.url ? (
        <Section title={t(bazaarKey('news.linkTitle'))}>
          <p><a href={item.url} target="_blank" rel="noreferrer">{item.url}</a></p>
        </Section>
      ) : null}
      {stats.length > 0 || scaleRows.length > 0 ? (
        <Section title={t(bazaarKey('news.whyTitle'))}>
          {stats.length > 0 ? <div className="mag-stats">{stats}</div> : null}
          {scaleRows.length > 0 ? <div className="mag-list">{scaleRows}</div> : null}
          {formula}
        </Section>
      ) : null}
      {item.audience ? <Section title={t(bazaarKey('news.audienceTitle'))}><p>{item.audience}</p></Section> : null}
      {item.economicImpact ? <Section title={t(bazaarKey('news.economicTitle'))}><p>{item.economicImpact}</p></Section> : null}
      {extracted.length > 0 ? (
        <Section title={t(bazaarKey('news.extractedTitle'))}>{extracted}</Section>
      ) : null}
      {checks.length > 0 ? (
        <Section title={t(bazaarKey('news.checksTitle'))}>
          {checks.map((check, index) => (
            <p key={index}>
              {check.observedAt
                ? t(bazaarKey('news.checkLine'), { label: check.label, value: check.value, time: check.observedAt })
                : t(bazaarKey('news.checkLineNoTime'), { label: check.label, value: check.value })}
            </p>
          ))}
        </Section>
      ) : null}
      {item.invalidation ? (
        <Section title={t(bazaarKey('news.invalidationTitle'))}><p>{item.invalidation}</p></Section>
      ) : null}
      {item.deepReviewTransfer !== null ? (
        <Section title={t(bazaarKey('news.deepReviewTitle'))}>
          <p>{t(bazaarKey(item.deepReviewTransfer ? 'news.deepReviewYes' : 'news.deepReviewNo'))}</p>
          {item.deepReviewTransfer && item.deepReviewReason ? <p className="muted">{item.deepReviewReason}</p> : null}
        </Section>
      ) : null}
    </>
  )
}
