import { Button } from 'antd'
import { useState, type ReactElement } from 'react'

import { Drawer } from '@platform/ui/components/drawer'
import { StatusPill } from '@platform/ui/components/status-pill'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import type { RoosterCallView, RoosterDataState, RoosterReadingsView, RoosterRevisionView } from '../../shared/rooster/roosterAnalysis'
import { formatRoosterPrice, useRoosterTime } from '../../shared/rooster/roosterFormat'
import { directionTone } from '../../shared/rooster/roosterTone'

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

function EvidenceSection({ readings, resolveText }: Readonly<{ readings: RoosterReadingsView; resolveText: ResolveText }>): ReactElement {
  const time = useRoosterTime()
  return (
    <section className="rooster-more__section">
      <h3>{resolveText(`${BASE}.more.evidence.title`)}</h3>
      <p className="rooster-more__sub">{resolveText(`${BASE}.more.evidence.sub`)}</p>
      {/* state-ternary: reviewed — 读不到与有读数都只画同一块冻结读数，读不到时不画列表、不补 0 */}
      {readings.state === 'unavailable' ? (
        <div className="rooster-panel__missing">{resolveText(`${BASE}.more.evidence.unavailable`)}</div>
      ) : (
        <>
          {readings.asOf === null ? null : (
            <div className="rooster-more__meta">{resolveText(`${BASE}.more.evidence.asOf`, { time: time.time(readings.asOf) })}</div>
          )}
          {readings.cards.map((card) => (
            <div className="rooster-more__domain" key={card.key}>
              <h4>{card.label}</h4>
              {/* state-ternary: reviewed — 按读数卡状态分别画读数列表或缺失说明，缺失原因来自读模型 */}
              {card.state === 'available' ? (
                card.items.length === 0 ? (
                  <div className="rooster-panel__missing">{resolveText(`${BASE}.more.evidence.empty`)}</div>
                ) : (
                  <ul className="rooster-more__readings">
                    {card.items.map((item) => (
                      <li key={item.key}>
                        <span className="rooster-more__reading-label">{item.label}</span>
                        <b>{item.value}</b>
                        {item.sourceLabel === null ? null : <span className="rooster-panel__meta">{item.sourceLabel}</span>}
                        {item.observedAt === null ? null : <span className="rooster-panel__meta">{time.time(item.observedAt)}</span>}
                      </li>
                    ))}
                  </ul>
                )
              ) : (
                <div className="rooster-panel__missing">{stateMessage(card.state, card.reasonText, resolveText)}</div>
              )}
            </div>
          ))}
        </>
      )}
    </section>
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
    <section className="rooster-more__section">
      <h3>{resolveText(`${BASE}.more.compare.title`)}</h3>
      <p className="rooster-more__sub">{resolveText(`${BASE}.more.compare.sub`)}</p>
      {calls.map((call) => (
        <div className="rooster-more__compare" key={call.instrument}>
          <b>{call.symbol}</b>
          {call.direction24h === 'no-call' ? (
            <span>{resolveText(`${BASE}.more.compare.nocall`)}</span>
          ) : call.comparison === null ? (
            <span>{lastLineOf(call)}</span>
          ) : (
            <>
              <span>{lastLineOf(call)}</span>
              <table className="rooster-more__compare-table">
                <thead>
                  <tr>
                    <th />
                    <th>{resolveText(`${BASE}.more.compare.prev`)}</th>
                    <th>{resolveText(`${BASE}.more.compare.now`)}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th>{resolveText(`${BASE}.more.compare.direction`)}</th>
                    <td>{directionText(call.comparison.previous.direction24h)}</td>
                    <td>{directionText(call.comparison.current.direction24h)}</td>
                  </tr>
                  <tr>
                    <th>{resolveText(`${BASE}.more.compare.size`)}</th>
                    <td>{allocationText(call.comparison.previous.allocation24h)}</td>
                    <td>{allocationText(call.comparison.current.allocation24h)}</td>
                  </tr>
                  <tr>
                    <th>{resolveText(`${BASE}.more.compare.upper`)}</th>
                    <td>{priceText(call.comparison.previous.upper)}</td>
                    <td>{priceText(call.comparison.current.upper)}</td>
                  </tr>
                  <tr>
                    <th>{resolveText(`${BASE}.more.compare.lower`)}</th>
                    <td>{priceText(call.comparison.previous.lower)}</td>
                    <td>{priceText(call.comparison.current.lower)}</td>
                  </tr>
                  <tr>
                    <th>{resolveText(`${BASE}.more.compare.why`)}</th>
                    <td>{call.comparison.previous.why}</td>
                    <td>{call.comparison.current.why}</td>
                  </tr>
                </tbody>
              </table>
            </>
          )}
        </div>
      ))}
    </section>
  )
}

function CounterSection({ calls, resolveText }: Readonly<{ calls: readonly RoosterCallView[]; resolveText: ResolveText }>): ReactElement {
  return (
    <section className="rooster-more__section">
      <h3>{resolveText(`${BASE}.more.counter.title`)}</h3>
      {calls.map((call) => (
        <div className="rooster-more__counter" key={call.instrument}>
          <b>{call.symbol}</b>
          {call.counterEvidence === null ? (
            <div className="rooster-panel__missing">{resolveText(`${BASE}.more.counter.none`)}</div>
          ) : (
            <>
              <div><em>{resolveText(`${BASE}.more.counter.label`)}</em>{resolveText(`${BASE}.common.colon`)}{call.counterEvidence.text}</div>
              {call.weighBack === null ? null : (
                <div><em>{resolveText(`${BASE}.more.counter.weigh`)}</em>{resolveText(`${BASE}.common.colon`)}{call.weighBack}</div>
              )}
              {call.counterEvidence.sources.length === 0 ? null : (
                <div className="rooster-panel__source">{call.counterEvidence.sources.join(resolveText(`${BASE}.common.separator`))}</div>
              )}
            </>
          )}
        </div>
      ))}
    </section>
  )
}

function FlipSection({ calls, resolveText }: Readonly<{ calls: readonly RoosterCallView[]; resolveText: ResolveText }>): ReactElement {
  return (
    <section className="rooster-more__section">
      <h3>{resolveText(`${BASE}.more.flip.title`)}</h3>
      <p className="rooster-more__sub">{resolveText(`${BASE}.more.flip.sub`)}</p>
      {calls.map((call) => (
        <div className="rooster-more__flip" key={call.instrument}>
          <b>{call.symbol}</b>
          {call.flipConditions.length === 0 ? (
            <div className="rooster-panel__missing">{resolveText(`${BASE}.more.flip.none`)}</div>
          ) : (
            <ul>
              {call.flipConditions.map((condition, index) => (
                <li key={index}>
                  {condition.text}
                  {' '}
                  <StatusPill
                    tone={directionTone(condition.toDirection)}
                    labelKey={`${BASE}.dir.${condition.toDirection}`}
                    resolveText={resolveText}
                  />
                  {condition.sources.length === 0 ? null : (
                    <div className="rooster-panel__source">
                      {resolveText(`${BASE}.mainline.source`, { source: condition.sources.join(resolveText(`${BASE}.common.separator`)) })}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </section>
  )
}

function VersionsSection({ revision, resolveText }: Readonly<{ revision: RoosterRevisionView; resolveText: ResolveText }>): ReactElement {
  const time = useRoosterTime()
  const [diffOpen, setDiffOpen] = useState(false)
  return (
    <section className="rooster-more__section">
      <h3>{resolveText(`${BASE}.more.versions.title`)}</h3>
      <p className="rooster-more__sub">{resolveText(`${BASE}.more.versions.rule`)}</p>
      <ul className="rooster-more__versions">
        {revision.versions.map((entry) => (
          <li key={entry.version}>
            <b>{resolveText(`${BASE}.version.label`, { version: entry.version })}</b>
            <span className="rooster-panel__meta">
              {time.compact(entry.publishedAt)}
              {entry.manualRefresh ? ` · ${resolveText(`${BASE}.more.record.manual`)}` : ''}
            </span>
            {entry.version === revision.version ? (
              <StatusPill tone="info" labelKey={`${BASE}.more.versions.current`} resolveText={resolveText} />
            ) : null}
          </li>
        ))}
      </ul>
      {revision.diff === null ? (
        revision.version === 1 && revision.versions.length <= 1 ? (
          <div className="rooster-panel__note">{resolveText(`${BASE}.more.versions.onlyOne`)}</div>
        ) : revision.version === 1 ? (
          <div className="rooster-panel__note">{resolveText(`${BASE}.more.versions.noPrevious`)}</div>
        ) : (
          <div className="rooster-panel__missing">{resolveText(`${BASE}.more.versions.diffUnavailable`)}</div>
        )
      ) : 'unavailable' in revision.diff ? (
        <div className="rooster-panel__missing">{resolveText(`${BASE}.more.versions.diffUnavailable`)}</div>
      ) : (
        <>
          <Button type="text" size="small" className="text-action" onClick={() => { setDiffOpen((open) => !open) }}>
            {resolveText(diffOpen ? `${BASE}.more.versions.hideDiff` : `${BASE}.more.versions.showDiff`)}
          </Button>
          {diffOpen ? (
            <div className="rooster-more__diff">
              <div className="rooster-more__meta">
                {resolveText(`${BASE}.more.versions.diff`, { from: revision.diff.fromVersion, to: revision.diff.toVersion })}
              </div>
              <ul>
                {revision.diff.lines.map((line, index) => <li key={index}>{line}</li>)}
              </ul>
            </div>
          ) : null}
        </>
      )}
    </section>
  )
}

function RecordSection({ revision, resolveText }: Readonly<{ revision: RoosterRevisionView; resolveText: ResolveText }>): ReactElement {
  const time = useRoosterTime()
  const locale = useShellLanguage()
  const first = revision.calls[0]
  return (
    <section className="rooster-more__section">
      <h3>{resolveText(`${BASE}.more.record.title`)}</h3>
      <dl className="rooster-more__record">
        <dt>{resolveText(`${BASE}.more.record.id`)}</dt>
        <dd>{revision.recordId}</dd>
        <dt>{resolveText(`${BASE}.more.record.slot`)}</dt>
        <dd>{time.full(revision.scheduledFor)}</dd>
        <dt>{resolveText(`${BASE}.more.record.pub`)}</dt>
        <dd>{time.full(revision.publishedAt)}</dd>
        <dt>{resolveText(`${BASE}.more.record.data`)}</dt>
        <dd>{time.full(revision.dataCutoff)}</dd>
        {first === undefined ? null : (
          <>
            <dt>{resolveText(`${BASE}.more.record.exp`)}</dt>
            <dd>{time.full(first.expiresAt['24h'])}</dd>
          </>
        )}
        <dt>{resolveText(`${BASE}.more.record.snap`)}</dt>
        <dd>{revision.snapshot.id} · {revision.snapshot.sha256.slice(0, 8)}…</dd>
        <dt>{resolveText(`${BASE}.more.record.start`)}</dt>
        <dd>
          {revision.calls.map((call) => `${call.symbol} ${formatRoosterPrice(call.startPrice, locale)}`).join(' · ')}
        </dd>
      </dl>
      <div className="rooster-panel__note">{resolveText(`${BASE}.more.record.note`)}</div>
    </section>
  )
}

function GapsSection({ revision, resolveText }: Readonly<{ revision: RoosterRevisionView; resolveText: ResolveText }>): ReactElement {
  return (
    <section className="rooster-more__section">
      <h3>{resolveText(`${BASE}.more.gaps.title`)}</h3>
      {revision.missingData.length === 0 ? (
        <div className="rooster-panel__note">{resolveText(`${BASE}.more.gaps.none`)}</div>
      ) : (
        <ul className="rooster-more__gaps">
          {revision.missingData.map((gap, index) => (
            <li key={index}>
              {resolveText(`${BASE}.more.gaps.item`, {
                label: gap.label,
                reason: gap.reasonText ?? resolveText(`${BASE}.more.evidence.noReason`)
              })}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export function RoosterMoreDrawer({ open, onClose, revision, resolveText }: Readonly<{
  open: boolean
  onClose: () => void
  revision: RoosterRevisionView
  resolveText: ResolveText
}>): ReactElement {
  return (
    <Drawer
      open={open}
      onClose={onClose}
      mode="modal"
      size="large"
      titleKey={`${BASE}.more.drawerTitle`}
      resolveText={resolveText}
    >
      <div className="rooster-more">
        <EvidenceSection readings={revision.readings} resolveText={resolveText} />
        <CompareSection calls={revision.calls} resolveText={resolveText} />
        <CounterSection calls={revision.calls} resolveText={resolveText} />
        <FlipSection calls={revision.calls} resolveText={resolveText} />
        <VersionsSection revision={revision} resolveText={resolveText} />
        <RecordSection revision={revision} resolveText={resolveText} />
        <GapsSection revision={revision} resolveText={resolveText} />
        <section className="rooster-more__section">
          <h3>{resolveText(`${BASE}.more.boundary.title`)}</h3>
          <p className="rooster-more__sub">{resolveText(`${BASE}.more.boundary.text`)}</p>
        </section>
      </div>
    </Drawer>
  )
}
