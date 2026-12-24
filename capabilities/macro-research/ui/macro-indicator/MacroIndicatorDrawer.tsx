import { useMemo } from 'react'

import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { helpTrigger } from '@platform/ui/components/popover'
import { Drawer } from '@platform/ui/components/drawer'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'

import { MACRO_INDICATOR_GROUPS, type MacroIndicatorCardFact } from '@capabilities/event-watch/browser'

import type { PolicyPathReading } from '../../policy-path/policyPathQueryService'
import { PolicyPathCard, PolicyPathUnavailable, type PolicyPathCardText } from '../policy-path/PolicyPathCard'
import { PolicyPathTextProvider } from '../policy-path/PolicyPathTextContext'
import { policyPathMonth } from '../policy-path/policyPathMonth'
import { IndicatorCards, type IndicatorCardGroup } from './IndicatorCards'
import { macroIndicatorDrawerText, type MacroIndicatorDrawerText } from './macroIndicatorDrawerText'
import type { MacroIndicatorDrawerSlots } from './MacroIndicatorDrawerSlots'

import './macroIndicatorDrawer.css'

/**
 * 关键指标 · 预期变化（W3 第⑥层 ④b-2 搬入能力包）。
 *
 * 只保留三项：**利率数学期望曲线、政策利率卡、三张简化指标卡**。曲线来自同一次读数里的逐点序列
 * （`probability.series`），政策卡与三张简化卡都用宿主已经读到的那一份，抽屉里不另取数。
 * 日历、接下来要看的、当日事件、丑牛事业部等**丑牛日历相关区域已删**（用户 2026-12-25：
 * 丑牛工作台已有完整日历，这里不再重复）。
 *
 * 产品侧组件与文案、读口全部经 `slots` 注入（能力包不 import 产品）：产品挂载位传适配对象。
 */
export function MacroIndicatorDrawer({ locale, open = true, onClose, onRetryPolicy, policyReading, policyText, onOpenPolicyDetail, releaseEvents, cardFacts, cardFactsUnreadable, now, slots }: Readonly<{
  locale: 'zh-CN' | 'en-US'
  /**
   * 受控开关。宿主**常挂**这个组件、只翻 `open`，关闭动画与「焦点回原位」才跑得完；
   * 条件挂载会让它在关的瞬间被卸载，antd 收不到关闭完成，焦点也就回不去「详情」。
   */
  open?: boolean
  onClose: () => void
  /**
   * 曲线与政策利率卡读**同一份读数**：宿主已经读到的那一份，抽屉里不再取第二遍。
   * 读不到时不编数——曲线与卡各自走「读不到」形态。
   */
  policyReading?: PolicyPathReading
  policyText: PolicyPathCardText
  /** 打开政策详情；把手势的触发元素一起递上去，政策抽屉关闭后焦点回到它。 */
  onOpenPolicyDetail?: (trigger: HTMLElement) => void
  /**
   * 曲线窗口内已发生的发布/事件（有名字、有时刻），用来在曲线上标注「这一刻动了多少」。
   *
   * 由宿主从**它已经读到的日历结果**里取；抽屉不为此另发一次日历请求。缺省就是没有标注。
   */
  releaseEvents?: readonly Readonly<{ at: string; label: string; eventNameKey?: string; measureKeys?: readonly string[]; seriesId?: string }>[]
  /**
   * 三张简化卡的取值事实（按 `metric_key` 取，新源优先、缺则旧源）。
   *
   * 缺席且 `cardFactsUnreadable` 为假 = 这一路还没读完：卡上什么都不写，
   * 也不写「未提供」——那是「来源没给」，不是「还没读到」。
   */
  cardFacts?: readonly MacroIndicatorCardFact[]
  /** 读数**没读出来**（IPC 失败/端口没通）：卡写「暂时读不到」，与三态里的「未提供」分开。 */
  cardFactsUnreadable?: boolean
  /**
   * 抽屉的「现在」（规范 UTC 毫秒）。
   *
   * 缺席才退回 `new Date()`：单挂组件（用例、别的落点）没有宿主时钟。
   */
  now?: string
  /**
   * 读数没读出来时的唯一动作：重读一次，不跳转。
   *
   * **必填**：错误态不带动作出不去（StateView 的 `error.unreadable` 规定要有），而一个点了没反应的
   * 「再试一次」正是要禁的假按钮。宿主必须给出真实的重新读入口。
   */
  onRetryPolicy: () => void
  /** 产品侧注入的组件 / hooks / 文案与读口（能力包不 import 产品）。 */
  slots: MacroIndicatorDrawerSlots
}>): React.ReactElement {
  const {
    ExpectationChart, ExpectationMarketLink, MacroDrawerActions
  } = slots.components
  const {
    useDrawerPlotMeasure, useExpectationSeries, useProductTextKey
  } = slots.hooks
  const {
    comparisonTextOf, expectationChartText, productText
  } = slots.services

  const text: MacroIndicatorDrawerText = macroIndicatorDrawerText[locale]
  // 平台 Drawer 与 Popover 都只收键；这张表把本抽屉的键映到产品自己的文案表（查表，不是 key→句子的分支）。
  const drawerKeys: Readonly<Record<string, string>> = {
    'mk.title': text.title,
    'mk.cardWhy': text.missingCurrentWhy,
    'mk.cardWhyAria': text.missingCurrentWhyAria,
    'mk.carousel.prev': text.carousel.prev,
    'mk.carousel.next': text.carousel.next
  }
  const resolveDrawerKey = (key: string): string => drawerKeys[key] ?? ''
  const calendarText = productText[locale].pages.intelligence.portal.calendar
  const timeZone = useShellTimeZone()
  const fallbackNow = useMemo(() => new Date().toISOString(), [])
  const nowInstant = now ?? fallbackNow
  const resolveTextByKey = useProductTextKey()

  const cardGroups = useMemo<readonly IndicatorCardGroup[]>(() => MACRO_INDICATOR_GROUPS.map((group) => ({
    id: group.id,
    title: text.cards[group.titleKey].title,
    rows: group.rows.map((row) => ({
      metricKey: row.metricKey,
      label: text.cardRows[row.labelKey],
      kind: row.kind
    }))
  })), [text])

  const { plotWidth, plotHeight, attachPlot, attachHero } = useDrawerPlotMeasure()
  const series = useExpectationSeries(policyReading, releaseEvents, text)
  const { points, latestBp, delta, truncatedDays, eventMarks } = series
  const policyMonth = policyReading ? policyPathMonth(policyReading.meetingDate, locale) : ''
  const deltaText = comparisonTextOf(series, text)
  const chartLatest = delta === undefined ? {} : { changeBp: delta }

  return <Drawer
    open={open}
    mode="modal"
    size="full"
    className="mk-drawer"
    /* 正文挂我们自己的类（平台 `bodyClassName`）：容器查询与内距都挂它，不再拿 antd 的
       `.ant-drawer-body` 当锚点——那是平台内部实现，改名就静默失效。
       内距走 `flush`（正文自带 chrome）：这一格本来就要自己排版（flex + min-height + 容器查询）。 */
    bodyClassName="mk-drawer__body"
    contentPadding="flush"
    /* 内层（事件详情）打开时会通过 antd 的 context 推开外层抽屉 180px；这一格是**外层自己的**
       推开距离，设成 0 它才不会往左挪——加在详情上是没用的（那只控制详情的子抽屉）。 */
    push={false}
    titleKey="mk.title" actions={<MacroDrawerActions locale={locale} />}
    resolveText={(key: string) => drawerKeys[key] ?? ''}
    footer={<><span>{text.dataBy}</span> <a className="mk-foot-a" href="https://narwhalapi.com" target="_blank" rel="noreferrer">Narwhal API</a></>}
    onClose={onClose}
  >
    <section className="mk-sec" aria-label={text.title}>
      <div className="mk-col-l">
        <div className="mk-sechead">
          {/* 标题与说明图标是一组：图标永远挨着它解释的那一行标题，不被读数和变化值挤开。
              说明句不挂在正文里——正文只留数字，读法收进这颗 ⓘ 的浮层。 */}
          <div className="mk-sec__title">
            <h2 className="mk-sec__t">{text.rateTitle}</h2>
            {/* 与看板那张同一颗箭头：地址为空就不渲染，不拼 URL（用户 2026-11-27）。 */}
            <ExpectationMarketLink href={policyReading?.probability?.marketUrl} label={text.marketLinkAria} />
            {/* 说明句本体只在 ⓘ 里（正文说明句门禁）：正文那行只剩标题与读数。 */}
            {helpTrigger({ text: text.rateNote })}
          </div>
          {latestBp === undefined
            ? <b className="mk-sec__v mk-sec__v--absent">{text.rateUnreadable}</b>
            : <b className="mk-sec__v">{latestBp.toFixed(1)}<i className="mk-sec__u">{text.rateUnit}</i></b>}
          {latestBp === undefined || deltaText === undefined
            ? null
            : <span className="mk-sec__d" data-flat={delta === undefined || Math.abs(delta) < 0.05 ? 'true' : 'false'}>{deltaText}</span>}
          {truncatedDays === undefined ? null : <span className="mk-sec__note">{text.rateTruncated.replace('{days}', String(truncatedDays))}</span>}
        </div>

        <div className="mk-view">
          <div className="mk-plot" ref={attachPlot}>
            {/* 没量到尺寸（`plotWidth/plotHeight` 为 0）就不画图：占位保留，布局不跳，也不会画到格子外。 */}
            {points.length && plotWidth > 0 && plotHeight > 0
              ? <ExpectationChart points={points} {...(series.following ? { following: series.following } : {})}
                {...(series.currentMeetingDate ? { meetingDates: [series.currentMeetingDate, ...(series.following ? [series.following.meetingDate] : [])] } : {})}
                events={eventMarks} height={plotHeight} width={plotWidth}
                latest={chartLatest}
                text={expectationChartText(text, policyText.shortOutcomes, locale)} />
              : points.length
                ? null
                : policyReading
                  ? <StateView state="empty" reasonCode="nothing-in-window" />
                  : <StateView state="error" reasonCode="unreadable"
                    action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: onRetryPolicy }} />}
          </div>
          {/* 政策利率卡：设计照现有那张「利率路径」卡，数据用宿主已读到的那一份；
              读不到时画既有「读不到」形态，不编数。右边这块占位壳保持 300 宽、随行拉齐。 */}
          <div className="mk-policy-slot" ref={attachHero}>
            <PolicyPathTextProvider resolveText={resolveTextByKey}>{policyReading
              ? <PolicyPathCard reading={policyReading} text={policyText} month={policyMonth} {...(onOpenPolicyDetail ? { onOpen: onOpenPolicyDetail } : {})} />
              : <PolicyPathUnavailable state="unreadable" text={policyText} onRetry={onRetryPolicy} />}</PolicyPathTextProvider>
          </div>
        </div>

        <IndicatorCards groups={cardGroups} {...(cardFacts === undefined ? {} : { facts: cardFacts })}
          {...(cardFactsUnreadable === true ? { unreadable: true } : {})}
          text={text} calendarText={calendarText} timeZone={timeZone} now={nowInstant}
          resolveKey={resolveDrawerKey} />
      </div>
    </section>
  </Drawer>
}
