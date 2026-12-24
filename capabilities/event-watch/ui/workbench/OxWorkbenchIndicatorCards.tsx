import { useMemo, useState, type ReactElement } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { MACRO_INDICATOR_GROUPS, type MacroIndicatorCardFact } from '@capabilities/event-watch/browser'
import { IndicatorCards, macroIndicatorDrawerText, type IndicatorCardGroup } from '@capabilities/macro-research/ui'

import { useOxWorkbenchText } from './oxWorkbenchTextRuntime'
import './oxWorkbenchIndicatorCards.css'

const CARD_IDS = ['cpi', 'payrolls', 'pce'] as const
type CardId = (typeof CARD_IDS)[number]

function nearestCardOf(facts: readonly MacroIndicatorCardFact[], nowIso: string): CardId | undefined {
  const now = Date.parse(nowIso)
  if (!Number.isFinite(now)) return undefined
  const byKey = new Map(facts.map((fact) => [fact.metricKey, fact]))
  let best: { id: CardId; distance: number } | undefined
  for (const group of MACRO_INDICATOR_GROUPS) {
    if (!CARD_IDS.includes(group.id as CardId)) continue
    for (const row of group.rows) {
      const fact = byKey.get(row.metricKey)
      for (const at of [fact?.releasedAt, fact?.next?.releaseAt]) {
        const ms = at === undefined ? Number.NaN : Date.parse(at)
        if (!Number.isFinite(ms)) continue
        const distance = Math.abs(ms - now)
        if (best === undefined || distance < best.distance) best = { id: group.id as CardId, distance }
      }
    }
  }
  return best?.id
}

/**
 * 丑牛工作台 · 三张核心指标卡合并成一张：轮播切换 CPI / 新增就业 / PCE，
 * 默认落在「距现在最近」的那一张（按最新已发布或下次发布时间算）。数据与卡片本体复用
 * macro-research 的 IndicatorCards（内部仍是已发布 / 下次发布两页），这里只加组级轮播。
 */
export function OxWorkbenchIndicatorCards(props: Readonly<{
  facts: readonly MacroIndicatorCardFact[]
  unreadable: boolean
  nowIso: string
}>): ReactElement {
  const text = useOxWorkbenchText()
  const language = useShellLanguage()
  const locale = language === 'en-US' ? 'en-US' : 'zh-CN'
  const timeZone = useShellTimeZone()
  const macroText = macroIndicatorDrawerText[locale]
  const [picked, setPicked] = useState<CardId | undefined>(undefined)
  const groups = useMemo<readonly IndicatorCardGroup[]>(() => MACRO_INDICATOR_GROUPS.map((group) => ({
    id: group.id,
    title: macroText.cards[group.titleKey].title,
    rows: group.rows.map((row) => ({
      metricKey: row.metricKey,
      label: macroText.cardRows[row.labelKey],
      kind: row.kind
    }))
  })), [macroText])
  const nearest = nearestCardOf(props.facts, props.nowIso)
  const activeId = picked ?? nearest ?? 'cpi'
  const activeGroup = groups.find((group) => group.id === activeId) ?? groups[0]
  const move = (step: number): void => {
    const index = CARD_IDS.indexOf(activeId)
    setPicked(CARD_IDS[(index + step + CARD_IDS.length) % CARD_IDS.length])
  }
  const resolveKey = (key: string): string => {
    switch (key) {
      case 'mk.cardWhy': return macroText.missingCurrentWhy
      case 'mk.cardWhyAria': return macroText.missingCurrentWhyAria
      case 'mk.carousel.prev': return macroText.carousel.prev
      case 'mk.carousel.next': return macroText.carousel.next
      default: return key
    }
  }
  if (activeGroup === undefined) return <section className="panel ind-panel" id="indPanel" aria-label={text.cards.title} />
  return (
    <section className="panel ind-panel" id="indPanel">
      <div className="panel-h">
        <h2>{text.cards.title}</h2>
        <div className="ox-ind-nav">
          <IconButton ariaLabelKey="oxWorkbench.cards.prev" icon={ChevronLeft} size="sm" variant="plain"
            resolveText={(key) => key === 'oxWorkbench.cards.prev' ? text.cards.prev : key}
            onSelect={() => move(-1)} />
          <IconButton ariaLabelKey="oxWorkbench.cards.next" icon={ChevronRight} size="sm" variant="plain"
            resolveText={(key) => key === 'oxWorkbench.cards.next' ? text.cards.next : key}
            onSelect={() => move(1)} />
        </div>
      </div>
      <div className="ind-body">
        <div className="ox-ind-card">
          <IndicatorCards groups={[activeGroup]} facts={props.facts}
            {...(props.unreadable ? { unreadable: true } : {})}
            text={macroText} calendarText={{ market: { source: text.cards.source } }}
            timeZone={timeZone} now={props.nowIso} resolveKey={resolveKey} />
        </div>
      </div>
    </section>
  )
}
