import { Button } from 'antd'
import { useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { X } from 'lucide-react'

import { helpTrigger } from '@platform/ui/components/popover'
import { IconButton } from '@platform/ui/components/icon-button'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import type { RoosterCallView, RoosterDataState, RoosterMissingDataView, RoosterReadingsView, RoosterRevisionView } from '../../shared/rooster/roosterAnalysis'
import { formatRoosterPrice, useRoosterTime } from '../../shared/rooster/roosterFormat'
import { directionTone } from '../../shared/rooster/roosterTone'
import { RoosterIntradaySection } from './RoosterIntradaySection'
import { RoosterPill } from './RoosterPill'

const BASE = 'pages.roosterAnalysis'
type ResolveText = (key: string, params?: Readonly<Record<string, string | number>>) => string

function stateMessage(state: Exclude<RoosterDataState, 'available'>, reasonText: string | undefined, resolveText: ResolveText): string {
  if (state === 'missing') {
    return resolveText(`${BASE}.more.evidence.missing`, {
      reason: reasonText ?? resolveText(`${BASE}.more.evidence.noReason`)
    })
  }
  if (state === 'empty') return resolveText(`${BASE}.more.evidence.empty`)
  if (state === 'closed') return resolveText(`${BASE}.more.evidence.closed`)
  return resolveText(`${BASE}.more.evidence.disabled`)
}

function Section({ title, help, children }: Readonly<{ title: string; help?: ReactElement; children: ReactNode }>): ReactElement {
  return (
    <div className="sheet-sec">
      <section className="panel">
        <div className="panel-h"><h2>{title}{help}</h2></div>
        <div className="panel-b">{children}</div>
      </section>
    </div>
  )
}

function EvidenceSection({ readings, resolveText }: Readonly<{ readings: RoosterReadingsView; resolveText: ResolveText }>): ReactElement {
  const time = useRoosterTime()
  const separator = resolveText(`${BASE}.common.separator`)
  const colon = resolveText(`${BASE}.common.colon`)
  const lines = [resolveText(`${BASE}.more.evidence.sub`)]
  if (readings.state === 'available' && readings.asOf !== null) {
    lines.push(resolveText(`${BASE}.more.evidence.asOf`, { time: time.time(readings.asOf) }))
  }
  return (
    <Section title={resolveText(`${BASE}.more.evidence.title`)} help={helpTrigger({ lines })}>
      {/* state-ternary: reviewed — 读不到与有读数都只画同一块冻结读数，读不到时不画列表、不补 0 */}
      {readings.state === 'unavailable' ? (
        <div className="miss">{resolveText(`${BASE}.more.evidence.unavailable`)}</div>
      ) : (
        <div className="evidence">
          {readings.cards.map((card) => {
            const sources = [...new Set(card.items.map((item) => item.sourceLabel).filter((label): label is string => label !== null && label !== ''))]
            return (
              <div className="ev" key={card.key}>
                <div className="ev-h"><b>{card.label}</b></div>
                {/* state-ternary: reviewed — 按读数卡状态分别画读数句或缺失说明，缺失原因来自读模型 */}
                {card.state === 'available' ? (
                  card.items.length === 0 ? (
                    <div className="miss">{resolveText(`${BASE}.more.evidence.empty`)}</div>
                  ) : (
                    <p>{card.items.map((item) => `${item.label}${colon}${item.value}`).join(separator)}</p>
                  )
                ) : (
                  <div className="miss">{stateMessage(card.state, card.reasonText, resolveText)}</div>
                )}
                <div className="src">{sources.length === 0 ? resolveText(`${BASE}.common.sourceMissing`) : sources.join(separator)}</div>
              </div>
            )
          })}
        </div>
      )}
    </Section>
  )
}

function CompareSection({ calls, resolveText }: Readonly<{ calls: readonly RoosterCallView[]; resolveText: ResolveText }>): ReactElement {
  const locale = useShellLanguage()
  const lastLineOf = (call: RoosterCallView): string => {
    if (call.changeSinceLast.kind === 'hold' && call.changeSinceLast.allocationChanged) {
      return `${resolveText(`${BASE}.more.compare.holdAlloc`)}${call.changeSinceLast.text === '' ? '' : ` · ${call.changeSinceLast.text}`}`
    }
    if (call.changeSinceLast.kind === 'flip' || call.changeSinceLast.kind === 'hold') return call.changeSinceLast.text
    return resolveText(`${BASE}.more.compare.${call.changeSinceLast.kind}`)
  }
  const directionText = (direction: RoosterCallView['direction24h']): string => resolveText(`${BASE}.dir.${direction}`)
  const allocationText = (allocation: RoosterCallView['allocation24h']): string => allocation === null
    ? resolveText(`${BASE}.alloc.dash`)
    : resolveText(`${BASE}.alloc.${allocation}`)
  const priceText = (value: number | null): string => formatRoosterPrice(value, locale)
  return (
    <Section title={resolveText(`${BASE}.more.compare.title`)} help={helpTrigger({ text: resolveText(`${BASE}.more.compare.sub`) })}>
      {calls.map((call) => (
        <div key={call.instrument}>
          <div className="meta"><b>{call.symbol}</b><span>{lastLineOf(call)}</span></div>
          {call.direction24h === 'no-call' ? (
            <div className="line">{resolveText(`${BASE}.more.compare.nocall`)}</div>
          ) : call.comparison === null ? (
            <div className="line">{lastLineOf(call)}</div>
          ) : (
            <div className="cmp-grid">
              <div className="h" /><div className="h">{resolveText(`${BASE}.more.compare.prev`)}</div><div className="h">{resolveText(`${BASE}.more.compare.now`)}</div>
              <div className="k">{resolveText(`${BASE}.more.compare.direction`)}</div>
              <div>{directionText(call.comparison.previous.direction24h)}</div>
              <div>{directionText(call.comparison.current.direction24h)}</div>
              <div className="k">{resolveText(`${BASE}.more.compare.size`)}</div>
              <div>{allocationText(call.comparison.previous.allocation24h)}</div>
              <div>{allocationText(call.comparison.current.allocation24h)}</div>
              <div className="k">{resolveText(`${BASE}.more.compare.upper`)}</div>
              <div>{priceText(call.comparison.previous.upper)}</div>
              <div>{priceText(call.comparison.current.upper)}</div>
              <div className="k">{resolveText(`${BASE}.more.compare.lower`)}</div>
              <div>{priceText(call.comparison.previous.lower)}</div>
              <div>{priceText(call.comparison.current.lower)}</div>
              <div className="k">{resolveText(`${BASE}.more.compare.why`)}</div>
              <div>{call.comparison.previous.why}</div>
              <div>{call.comparison.current.why}</div>
            </div>
          )}
        </div>
      ))}
    </Section>
  )
}

function CounterSection({ calls, resolveText }: Readonly<{ calls: readonly RoosterCallView[]; resolveText: ResolveText }>): ReactElement {
  const separator = resolveText(`${BASE}.common.separator`)
  return (
    <Section title={resolveText(`${BASE}.more.counter.title`)} help={helpTrigger({ text: resolveText(`${BASE}.more.counter.label`) })}>
      <div className="pair">
        {calls.map((call) => (
          <div className="item" key={call.instrument}>
            <span className="who">{call.symbol}</span>
            {call.counterEvidence === null ? (
              <div className="miss">{resolveText(`${BASE}.more.counter.none`)}</div>
            ) : (
              <>
                <span className="lab">{resolveText(`${BASE}.more.counter.label`)}</span>
                <span className="line">{call.counterEvidence.text}</span>
                {call.weighBack === null ? null : (
                  <>
                    <span className="lab">{resolveText(`${BASE}.more.counter.weigh`)}</span>
                    <span className="line">{call.weighBack}</span>
                  </>
                )}
                {call.counterEvidence.sources.length === 0 ? null : (
                  <span className="src">{call.counterEvidence.sources.join(separator)}</span>
                )}
              </>
            )}
          </div>
        ))}
      </div>
    </Section>
  )
}

function FlipSection({ calls, resolveText }: Readonly<{ calls: readonly RoosterCallView[]; resolveText: ResolveText }>): ReactElement {
  const separator = resolveText(`${BASE}.common.separator`)
  return (
    <Section title={resolveText(`${BASE}.more.flip.title`)} help={helpTrigger({ text: resolveText(`${BASE}.more.flip.sub`) })}>
      <div className="pair">
        {calls.map((call) => (
          <div className="item" key={call.instrument}>
            <span className="who">{call.symbol}</span>
            {call.flipConditions.length === 0 ? (
              <div className="miss">{resolveText(`${BASE}.more.flip.none`)}</div>
            ) : (
              call.flipConditions.map((condition, index) => (
                <div key={index}>
                  <div className="line">
                    {condition.text}{' '}
                    {resolveText(`${BASE}.more.flip.to`, { direction: resolveText(`${BASE}.dir.${condition.toDirection}`) })}
                    {' '}
                    <RoosterPill tone={directionTone(condition.toDirection)} labelKey={`${BASE}.dir.${condition.toDirection}`} resolveText={resolveText} />
                  </div>
                  {condition.sources.length === 0 ? null : <div className="src">{condition.sources.join(separator)}</div>}
                </div>
              ))
            )}
          </div>
        ))}
      </div>
    </Section>
  )
}

function VersionsSection({ revision, resolveText }: Readonly<{ revision: RoosterRevisionView; resolveText: ResolveText }>): ReactElement {
  const time = useRoosterTime()
  const [diffOpen, setDiffOpen] = useState(false)
  return (
    <Section title={resolveText(`${BASE}.more.versions.title`)} help={helpTrigger({ text: resolveText(`${BASE}.more.versions.rule`) })}>
      {revision.versions.map((entry) => (
        <div className="ver-row" key={entry.version}>
          <span className="vname">{resolveText(`${BASE}.version.label`, { version: entry.version })}</span>
          <span className="vtm">
            {time.compact(entry.publishedAt)}
            {entry.manualRefresh ? ` · ${resolveText(`${BASE}.more.record.manual`)}` : ''}
          </span>
          {entry.version === revision.version ? (
            <RoosterPill tone="info" labelKey={`${BASE}.more.versions.current`} resolveText={resolveText} />
          ) : null}
        </div>
      ))}
      {revision.diff === null ? (
        revision.version === 1 && revision.versions.length <= 1 ? (
          <div className="small">{resolveText(`${BASE}.more.versions.onlyOne`)}</div>
        ) : revision.version === 1 ? (
          <div className="small">{resolveText(`${BASE}.more.versions.noPrevious`)}</div>
        ) : (
          <div className="miss">{resolveText(`${BASE}.more.versions.diffUnavailable`)}</div>
        )
      ) : 'unavailable' in revision.diff ? (
        <div className="miss">{resolveText(`${BASE}.more.versions.diffUnavailable`)}</div>
      ) : (
        <>
          <Button type="text" size="small" className="text-action" onClick={() => { setDiffOpen((open) => !open) }}>
            {resolveText(diffOpen ? `${BASE}.more.versions.hideDiff` : `${BASE}.more.versions.showDiff`)}
          </Button>
          {diffOpen ? (
            <div className="small">
              <div>{resolveText(`${BASE}.more.versions.diff`, { from: revision.diff.fromVersion, to: revision.diff.toVersion })}</div>
              {revision.diff.lines.map((line, index) => <div key={index}>{line}</div>)}
            </div>
          ) : null}
        </>
      )}
    </Section>
  )
}

function RecordSection({ revision, resolveText }: Readonly<{ revision: RoosterRevisionView; resolveText: ResolveText }>): ReactElement {
  const time = useRoosterTime()
  const locale = useShellLanguage()
  const first = revision.calls[0]
  return (
    <Section title={resolveText(`${BASE}.more.record.title`)} help={helpTrigger({ text: resolveText(`${BASE}.more.record.note`) })}>
      <div className="kv">
        <span className="k">{resolveText(`${BASE}.more.record.id`)}</span><span className="v">{revision.recordId}</span>
        <span className="k">{resolveText(`${BASE}.more.record.slot`)}</span><span className="v">{time.full(revision.scheduledFor)}</span>
        <span className="k">{resolveText(`${BASE}.more.record.pub`)}</span><span className="v">{time.full(revision.publishedAt)}</span>
        <span className="k">{resolveText(`${BASE}.more.record.data`)}</span><span className="v">{time.full(revision.dataCutoff)}</span>
        {first === undefined ? null : (
          <><span className="k">{resolveText(`${BASE}.more.record.exp`)}</span><span className="v">{time.full(first.expiresAt['24h'])}</span></>
        )}
        <span className="k">{resolveText(`${BASE}.more.record.snap`)}</span><span className="v">{revision.snapshot.id} · {revision.snapshot.sha256.slice(0, 8)}…</span>
        <span className="k">{resolveText(`${BASE}.more.record.start`)}</span>
        <span className="v">{revision.calls.map((call) => `${call.symbol} ${formatRoosterPrice(call.startPrice, locale)}`).join(' · ')}</span>
      </div>
    </Section>
  )
}

function gapReasonOf(gap: RoosterMissingDataView, resolveText: ResolveText): string {
  if (gap.reasonText !== undefined && gap.reasonText !== '') return gap.reasonText
  switch (gap.state) {
    case 'empty': return resolveText(`${BASE}.reason.empty`)
    case 'closed': return resolveText(`${BASE}.reason.closed`)
    case 'disabled': return resolveText(`${BASE}.reason.disabled`)
    default: return resolveText(`${BASE}.reason.readFailed`)
  }
}

function GapsSection({ revision, resolveText }: Readonly<{ revision: RoosterRevisionView; resolveText: ResolveText }>): ReactElement {
  return (
    <Section title={resolveText(`${BASE}.more.gaps.title`)}>
      <div className="gap-list">
        {revision.missingData.length === 0 ? (
          <span>{resolveText(`${BASE}.more.gaps.none`)}</span>
        ) : (
          revision.missingData.map((gap, index) => (
            <span key={index}>{resolveText(`${BASE}.more.gaps.item`, { label: gap.label, reason: gapReasonOf(gap, resolveText) })}</span>
          ))
        )}
      </div>
    </Section>
  )
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function RoosterMoreDrawer({ open, onClose, revision, resolveText }: Readonly<{
  open: boolean
  onClose: () => void
  revision: RoosterRevisionView
  resolveText: ResolveText
}>): ReactElement {
  const titleId = useId()
  const sheetRef = useRef<HTMLElement | null>(null)
  const closeRef = useRef<HTMLButtonElement | HTMLAnchorElement | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    if (!open) return undefined
    const previousActive = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onCloseRef.current()
        return
      }
      if (event.key !== 'Tab') return
      const root = sheetRef.current
      if (root === null) return
      const focusables = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((element) => element.getAttribute('aria-hidden') !== 'true')
      if (focusables.length === 0) {
        event.preventDefault()
        return
      }
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
      const index = active === null ? -1 : focusables.indexOf(active)
      if (event.shiftKey) {
        if (index <= 0) {
          event.preventDefault()
          focusables[focusables.length - 1]?.focus()
        }
      } else if (index === -1 || index === focusables.length - 1) {
        event.preventDefault()
        focusables[0]?.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = previousOverflow
      if (previousActive !== null && previousActive.isConnected) previousActive.focus()
    }
  }, [open])

  if (!open) return <></>
  const hasIntraday = revision.intraday.state === 'available' && revision.intraday.reviews.length > 0
  return (
    <>
      <div className="sheet-mask" onClick={onClose} aria-hidden="true" />
      {/* 组件表达不了登记：平台 Drawer 宽度闭集 420/640/860/1280，设计 .sheet 为 560px；按用户设计稿保留 .sheet 外壳并补齐对话框 a11y 合同。 */}
      <aside className="sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={sheetRef}>
        <div className="sheet-head">
          <h2 className="sheet-title" id={titleId}>{resolveText(`${BASE}.more.drawerTitle`)}</h2>
          <IconButton
            className="sheet-close"
            icon={X}
            size="md"
            ariaLabelKey={`${BASE}.common.close`}
            resolveText={resolveText}
            onSelect={onClose}
            ref={closeRef}
          />
        </div>
        <div className="rooster-more rooster-analysis">
          <div className="sheet-body">
            <EvidenceSection readings={revision.readings} resolveText={resolveText} />
            <CompareSection calls={revision.calls} resolveText={resolveText} />
            <CounterSection calls={revision.calls} resolveText={resolveText} />
            <FlipSection calls={revision.calls} resolveText={resolveText} />
            <VersionsSection revision={revision} resolveText={resolveText} />
            <RecordSection revision={revision} resolveText={resolveText} />
            <GapsSection revision={revision} resolveText={resolveText} />
            {hasIntraday ? (
              <div className="sheet-sec">
                <RoosterIntradaySection intraday={revision.intraday} resolveText={resolveText} />
              </div>
            ) : null}
            <Section title={resolveText(`${BASE}.more.boundary.title`)}>
              <div className="line">{resolveText(`${BASE}.more.boundary.text`)}</div>
            </Section>
          </div>
        </div>
      </aside>
    </>
  )
}
