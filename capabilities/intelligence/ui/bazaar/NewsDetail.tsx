import type { ReactElement, ReactNode } from 'react'

import { resolveStateViewText } from '@platform/ui/components/state'

import {
  bazaarKey,
  bazaarDeepReadText,
  bazaarNewsKindText,
  bazaarSensitivityText,
  bazaarSourceText,
  type BazaarNewsItem,
  type BazaarResolveText
} from './bazaarModel'
import { bazaarFailureReason } from './bazaarLiveData'
import { BazaarErrorState } from './BazaarStatus'
import { BazaarProse } from './bazaarProse'
import type { BazaarTime } from './bazaarTime'

const SCALE_KEYS = ['s1', 's2', 's3', 's4', 's5'] as const

export type NewsDetailProps = Readonly<{
  item: BazaarNewsItem
  resolveText: BazaarResolveText
  time: BazaarTime
  onRetryAnalysis?: () => void
}>

function Section(props: Readonly<{ title: string; className?: string; children: ReactNode }>): ReactElement {
  const className = props.className === undefined ? 'section' : `section ${props.className}`
  return (
    <div className={className}>
      <h4>{props.title}</h4>
      {props.children}
    </div>
  )
}

/** 新闻详情：头部 + 原有四块 + 分析结论两张卡（证据卡 / 判断卡；缺块不画；顺序与 v2 app.js 一致）。 */
export function NewsDetail({ item, resolveText: t, time, onRetryAnalysis }: NewsDetailProps): ReactElement {
  const source = bazaarSourceText(item.source, t)
  const fact = item.fact ?? ''
  const interpretationFact = item.interpretationFact ?? ''
  const bodyExcerpt = item.bodyExcerpt ?? ''
  const sourceLine = time.dateTime(item.publishedAt)
  const sensitivity = bazaarSensitivityText(item.sensitivity, t)
  const deepRead = bazaarDeepReadText(item.deepRead, t)

  const stats: ReactElement[] = []
  if (item.magnitude !== null) {
    stats.push(
      <span className="mag-stat mag" key="magnitude">
        <span className="mag-k">{t(bazaarKey('news.magnitudeLabel'))}</span>
        <span className="mag-v">{t(bazaarKey('news.magnitudeValue'), { n: item.magnitude })}</span>
      </span>
    )
  }
  if (item.systemic !== null) {
    stats.push(
      <span className="mag-stat" key="systemic">
        <span className="mag-k">{t(bazaarKey('news.systemicLabel'))}</span>
        <span className="mag-v">{t(bazaarKey(item.systemic ? 'news.systemicYes' : 'news.systemicNo'))}</span>
      </span>
    )
  }
  if (sensitivity !== '') {
    stats.push(
      <span className="mag-stat" key="sensitivity">
        <span className="mag-k">{t(bazaarKey('news.sensitivityLabel'))}</span>
        <span className="mag-v">{sensitivity}</span>
      </span>
    )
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
  const kind = item.extractedEventKind ?? bazaarNewsKindText(item.eventKind, t)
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
  const readBlocks: ReactElement[] = []
  if (interpretationFact !== '' && interpretationFact !== fact) {
    readBlocks.push(
      <section className="read-copy read-copy--fact" key="fact">
        <h4>{t(bazaarKey('news.interpretationFactTitle'))}</h4>
        <BazaarProse text={interpretationFact} />
      </section>
    )
  }
  if (item.market) {
    readBlocks.push(
      <section className="read-copy read-copy--market" key="market">
        <h4>{t(bazaarKey('news.marketTitle'))}</h4>
        <BazaarProse text={item.market} />
      </section>
    )
  }

  const hasEvidence = stats.length > 0 || scaleRows.length > 0
  const cards: ReactElement[] = []
  if (hasEvidence) {
    cards.push(
      <section className="analysis-card analysis-card--evidence" key="evidence">
        <Section title={t(bazaarKey('news.whyTitle'))}>
          {stats.length > 0 ? <div className="mag-stats">{stats}</div> : null}
          {scaleRows.length > 0 ? <div className="mag-list">{scaleRows}</div> : null}
          {formula}
        </Section>
      </section>
    )
  }
  const judgement: ReactElement[] = []
  if (item.audience) {
    judgement.push(
      <Section title={t(bazaarKey('news.audienceTitle'))} className="analysis-section--audience" key="audience">
        <p>{item.audience}</p>
      </Section>
    )
  }
  if (item.economicImpact) {
    judgement.push(
      <Section title={t(bazaarKey('news.economicTitle'))} className="analysis-section--impact" key="impact">
        <p>{item.economicImpact}</p>
      </Section>
    )
  }
  if (extracted.length > 0) {
    judgement.push(
      <Section title={t(bazaarKey('news.extractedTitle'))} className="analysis-section--extracted" key="extracted">
        {extracted}
      </Section>
    )
  }
  if (checks.length > 0) {
    judgement.push(
      <Section title={t(bazaarKey('news.checksTitle'))} className="analysis-section--readings" key="readings">
        <div className="reading-list">
          {checks.map((check, index) => (
            <p className="reading-row" key={index}>
              {check.observedAt
                ? t(bazaarKey('news.checkLine'), { label: check.label, value: check.value, time: check.observedAt })
                : t(bazaarKey('news.checkLineNoTime'), { label: check.label, value: check.value })}
            </p>
          ))}
        </div>
      </Section>
    )
  }
  if (item.invalidation) {
    judgement.push(
      <Section title={t(bazaarKey('news.invalidationTitle'))} className="analysis-section--invalidation" key="invalidation">
        <p>{item.invalidation}</p>
      </Section>
    )
  }
  if (item.deepReviewTransfer !== null) {
    judgement.push(
      <Section title={t(bazaarKey('news.deepReviewTitle'))} className="analysis-section--decision" key="decision">
        <p className={item.deepReviewTransfer ? 'decision-chip is-yes' : 'decision-chip is-no'}>
          {t(bazaarKey(item.deepReviewTransfer ? 'news.deepReviewYes' : 'news.deepReviewNo'))}
        </p>
        {item.deepReviewTransfer && item.deepReviewReason ? <p className="muted">{item.deepReviewReason}</p> : null}
      </Section>
    )
  }
  if (judgement.length > 0) {
    cards.push(
      <section className="analysis-card analysis-card--judgement" key="judgement">
        {judgement}
      </section>
    )
  }

  return (
    <>
      <div className="kicker">{t(bazaarKey('news.kicker'))}</div>
      {item.url ? (
        <h3>
          <a className="title-link" href={item.url} target="_blank" rel="noreferrer">{item.title}</a>
        </h3>
      ) : (
        <h3>{item.title}</h3>
      )}
      <div className="detail-chips">
        {source === '' ? null : <span className="chip">{source}</span>}
        {sourceLine === '' ? null : <span className="chip">{t(bazaarKey('news.published'), { time: sourceLine })}</span>}
        {deepRead === '' ? null : <span className="chip">{t(bazaarKey('news.deepRead'), { value: deepRead })}</span>}
        {item.audience ? <span className="chip">{t(bazaarKey('news.audienceChip'), { value: item.audience })}</span> : null}
      </div>
      {item.judgmentState === 'admission-only' || (item.judgmentState === undefined && !item.scored) ? (
        <div className="section"><p className="muted">{t(bazaarKey('news.scoreStateAdmission'))}</p></div>
      ) : null}
      {item.titleEn ? <Section title={t(bazaarKey('news.originalTitle'))}><p>{item.titleEn}</p></Section> : null}
      {fact !== '' ? <Section title={t(bazaarKey('news.factTitle'))}><p>{fact}</p></Section> : null}
      {readBlocks.length > 0 ? (
        <div className="read-stack">
          <div className="read-grid">{readBlocks}</div>
        </div>
      ) : null}
      {bodyExcerpt === '' && item.bodyState === 'failed' ? (
        <div className="section"><p className="muted">{t(bazaarKey('state.bodyFailed'))}</p></div>
      ) : null}
      {bodyExcerpt === '' && item.bodyState === 'too-short' ? (
        <div className="section"><p className="muted">{t(bazaarKey('state.bodyShort'))}</p></div>
      ) : null}
      {bodyExcerpt !== '' ? (
        <Section
          title={item.bodyChars
            ? t(bazaarKey('news.excerptTitle'), { n: bodyExcerpt.length, m: item.bodyChars })
            : t(bazaarKey('news.excerptTitleNoFull'), { n: bodyExcerpt.length })}
        >
          <p>{bodyExcerpt}{item.bodyChars && item.bodyChars > bodyExcerpt.length ? '…' : ''}</p>
        </Section>
      ) : null}
      {(item.reason ?? '') === '' && fact === '' && bodyExcerpt === ''
        && item.bodyState !== 'failed' && item.bodyState !== 'too-short' ? (
        <div className="section"><p className="muted">{t(bazaarKey('news.emptyBody'))}</p></div>
      ) : null}
      {item.analysisState === 'failed' ? (
        <div className="analysis-cards">
          <BazaarErrorState
            reasonKey={bazaarKey('state.analysisUnavailable')}
            reasonParams={{
              reason: bazaarFailureReason(
                { message: item.analysisFailureReason },
                {
                  unreadable: resolveStateViewText(time.language, 'ui.state.error.reason.unreadable'),
                  needsRestart: resolveStateViewText(time.language, 'ui.state.error.reason.needs-restart')
                }
              ).reason
            }}
            resolveText={t}
            onRetry={() => { onRetryAnalysis?.() }}
            reasonCode="unreadable"
          />
        </div>
      ) : item.analysisState === 'empty' && cards.length === 0 ? (
        <div className="analysis-cards">
          <section className="analysis-card analysis-card--evidence">
            <div className="section"><p className="muted">{t(bazaarKey('state.analysisMissing'))}</p></div>
          </section>
        </div>
      ) : cards.length > 0 ? (
        <div className="analysis-cards">
          <div className="analysis-grid">{cards}</div>
        </div>
      ) : null}
    </>
  )
}
