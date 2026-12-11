import { useState } from 'react'
import { Tabs } from '@platform/ui/components/tabs'
import { fillLabelParams } from '@platform/ui/components/textKeyParams'

import { LoadingState } from '@platform/ui/components/loading'
import { StateView } from '@platform/ui/components/state'
import { useProductTextKey } from '../../../shared/i18n/productTextKey'
import { SQUARE_HOT_TOPICS_DAILY_SUMMARY_SLOTS } from '../../../../service/intelligence/square-hot-topics/squareHotTopicsPatrol'

/**
 * 热点巡榜 / 每日综述面板（界面设计 2026-12-10 原型定稿，2026-12-11 五条必改复核后）。
 *
 * 入口收进舆情抽屉：三视图同排切换，默认停舆情；宽档左列表右详情；
 * 窄档（≤900）CSS 切换成手风琴：点某一轮原地展开、其余折叠，始终有一轮展开。
 * 判读与综述只有中文：英文界面下保持中文原文，不写「未翻译」、不假装有译文。
 *
 * 文案口径（界面设计 2026-12-11）：
 * - 有内容时的行句（变化计数、理由）由文案表模板拼，JSX 只传数字/取值；
 * - 空态一律走平台 StateView：巡榜空 = `empty · never-ran`、综述空 = `empty · not-yet`；
 *   空态句子不再声称「今天还没跑过」——巡榜读的是最近若干轮，不按今天过滤。
 * - 每日综述不是平铺列表：今天三格（08/12/18，缺格说「这个时段还没有综述」）＋更早的历史。
 */
export type HotTopicsText = Readonly<{
  tabSentiment: string
  tabPatrol: string
  tabDaily: string
  loading: string
  noChange: string
  changeTitle: string
  newTopics: string
  dropped: string
  surges: string
  roundSummary: string
  changeLine: string
  interpretationTitle: string
  noInterpretation: string
  postWorthyTitle: string
  postWorthyEmpty: string
  postWorthyReason: string
  failurePrefix: string
  degradedPrefix: string
  failureTimeout: string
  failureBudget: string
  failureUnavailable: string
  failureModelOff: string
  failureEmpty: string
  failureOther: string
  dailyTodayTitle: string
  dailySlotMissing: string
  dailyHistoryTitle: string
  agentCalled: string
  agentNotCalled: string
}>

export type HotTopicsPatrolRound = Readonly<{
  at: string
  change: Readonly<{ newTopics: readonly string[]; dropped: readonly string[]; surges: readonly string[] }>
  agentCalled: boolean
  interpretation?: string
  postWorthySnapshot: readonly Readonly<{
    slug: string
    topicTag: string
    reason?: string
    importance?: number
    marketImpact?: boolean
    rising?: boolean
  }>[]
  failureCode?: string
}>

export type HotTopicsDailySummary = Readonly<{ slotKey: string; summary: string; createdAt: string }>

export type HotTopicsPatrolPanelProps = Readonly<{
  text: HotTopicsText
  /** 「舆情」视图的内容由抽屉提供，切换时保持同一份。 */
  sentiment: React.ReactNode
  rounds: readonly HotTopicsPatrolRound[]
  summaries: readonly HotTopicsDailySummary[]
  loading: boolean
  failed: boolean
  onRetry: () => void
  /** 时间格式化由宿主给（读者时区 + 统一格式化），面板不自己拼。 */
  formatTime: (iso: string) => string
  /**
   * 轮次行用的紧凑时刻：当天 `HH:mm`、跨天 `MM-DD HH:mm`（平台 `formatShellClock` 的口径）。
   * 读口取的是最近若干轮、不按天过滤，只印 `HH:mm` 会让昨天的轮次和今天的看起来一样。
   */
  formatRoundTime: (iso: string) => string
  /** 读者时区里的今天 `YYYY-MM-DD`；读不到时传 null（综述只列历史，不假装有「今天三格」）。 */
  todayDayKey: string | null
  /**
   * 当前视图由宿主持有：抽屉要在切走「舆情」时把四维筛选整行不渲染（不是禁用），
   * 那个决定必须和页签取值同源，所以面板不自己存一份。
   */
  value: 'sentiment' | 'patrol' | 'daily'
  onChange: (tab: 'sentiment' | 'patrol' | 'daily') => void
}>

/** 失败码翻成人话；码不上屏。认不出就「其他原因」。 */
export function hotTopicsFailureText(code: string | undefined, text: HotTopicsText): string | undefined {
  if (code === undefined) return undefined
  if (code === 'model-timeout') return text.failureTimeout
  if (code === 'budget' || code === 'model-budget-exhausted' || code === 'budget-exhausted') return text.failureBudget
  if (code === 'model-unavailable') return text.failureUnavailable
  // 本地模型被关掉是「没启用」，不是「服务挂了」：读者看到的原因必须说对。
  if (code === 'model-off') return text.failureModelOff
  if (code === 'invalid-output' || code === 'hot-topic-no-output' || code === 'empty-output') return text.failureEmpty
  return text.failureOther
}

/** 变化计数的一行：标签与标点全在模板里，这里只把三个数字填进去。 */
function changeLine(round: HotTopicsPatrolRound, text: HotTopicsText): string {
  return fillLabelParams(text.changeLine, {
    newTopics: text.newTopics,
    newCount: String(round.change.newTopics.length),
    dropped: text.dropped,
    droppedCount: String(round.change.dropped.length),
    surges: text.surges,
    surgeCount: String(round.change.surges.length)
  })
}

function roundSummary(round: HotTopicsPatrolRound, text: HotTopicsText): string {
  return fillLabelParams(text.roundSummary, {
    newTopics: text.newTopics,
    newCount: String(round.change.newTopics.length),
    dropped: text.dropped,
    droppedCount: String(round.change.dropped.length),
    surges: text.surges,
    surgeCount: String(round.change.surges.length)
  })
}

function RoundDetail(props: { round: HotTopicsPatrolRound; text: HotTopicsText }) {
  const { round, text } = props
  const failure = hotTopicsFailureText(round.failureCode, text)
  // 失败码优先于「没变化」：本地模型不可用那一轮根本没判，说成「榜单没变化」是假话。
  const failureLine = failure === undefined
    ? undefined
    : `${round.agentCalled ? text.failurePrefix : text.degradedPrefix}${failure}`
  return (
    <div className="mi-hot-topics__detail">
      <section className="mi-hot-topics__section">
        <h4>{text.changeTitle}</h4>
        <p className="mi-hot-topics__change">{changeLine(round, text)}</p>
      </section>
      <section className="mi-hot-topics__section">
        {failureLine !== undefined
          ? <p className="mi-hot-topics__failure" role="status">{failureLine}</p>
          : !round.agentCalled
            ? <p className="mi-hot-topics__muted">{text.noChange}</p>
            : (
              <>
                <h4>{text.interpretationTitle}</h4>
                {round.interpretation === undefined
                  ? <p className="mi-hot-topics__muted">{text.noInterpretation}</p>
                  : <p className="mi-hot-topics__interpretation">{round.interpretation}</p>}
              </>
            )}
      </section>
      {round.agentCalled
        ? (
          <section className="mi-hot-topics__section">
            <h4>{text.postWorthyTitle}</h4>
            {round.postWorthySnapshot.length === 0
              ? <p className="mi-hot-topics__muted">{text.postWorthyEmpty}</p>
              : (
                <ul className="mi-hot-topics__post-worthy">
                  {round.postWorthySnapshot.map((entry) => (
                    <li key={entry.slug}>
                      <span className="mi-hot-topics__topic">{entry.topicTag}</span>
                      {entry.reason === undefined
                        ? null
                        : <span className="mi-hot-topics__reason">{fillLabelParams(text.postWorthyReason, { reason: entry.reason })}</span>}
                    </li>
                  ))}
                </ul>
              )}
          </section>
        )
        : null}
    </div>
  )
}

function PatrolView(props: {
  text: HotTopicsText
  rounds: readonly HotTopicsPatrolRound[]
  formatRoundTime: (iso: string) => string
}) {
  const { text, rounds, formatRoundTime } = props
  if (rounds.length === 0) {
    // 空态归平台：还没有巡榜记录（不是「今天没跑」——读口取的是最近若干轮，不按天过滤）。
    // 用 `not-yet` 而不是 `never-ran`：后者的动作契约要求必须给「立即运行」，而这里读口只读、
    // 不能真触发一轮巡榜，给那颗按钮就是假控件。
    return <StateView state="empty" reasonCode="not-yet" />
  }
  return <PatrolRounds text={text} rounds={rounds} formatRoundTime={formatRoundTime} />
}

function PatrolRounds(props: {
  text: HotTopicsText
  rounds: readonly HotTopicsPatrolRound[]
  formatRoundTime: (iso: string) => string
}) {
  const { text, rounds, formatRoundTime } = props
  // 始终有一轮展开：默认第一轮；点同一轮不收起（原型定案，不提供「全收起」）。
  const [expanded, setExpanded] = useState<string | undefined>(rounds[0]?.at)
  const expandedRound = rounds.find((round) => round.at === expanded) ?? rounds[0]
  return (
    <div className="mi-hot-topics">
      <ul className="mi-hot-topics__list">
        {rounds.map((round) => {
          const open = expandedRound?.at === round.at
          return (
            <li key={round.at} className="mi-hot-topics__round">
              <button
                type="button"
                className="mi-hot-topics__round-head"
                aria-expanded={open}
                onClick={() => setExpanded(round.at)}
              >
                <span className="mi-hot-topics__round-time">{formatRoundTime(round.at)}</span>
                <span className="mi-hot-topics__round-summary">{roundSummary(round, text)}</span>
                <span className="mi-hot-topics__round-flag">
                  {round.agentCalled ? text.agentCalled : text.agentNotCalled}
                </span>
              </button>
              {open ? (
                <div className="mi-hot-topics__inline">
                  <RoundDetail round={round} text={text} />
                </div>
              ) : null}
            </li>
          )
        })}
      </ul>
      <div className="mi-hot-topics__pane">
        {expandedRound === undefined ? null : <RoundDetail round={expandedRound} text={text} />}
      </div>
    </div>
  )
}

function DailyView(props: {
  text: HotTopicsText
  summaries: readonly HotTopicsDailySummary[]
  formatTime: (iso: string) => string
  todayDayKey: string | null
}): React.ReactElement {
  const { text, summaries, formatTime, todayDayKey } = props
  if (summaries.length === 0) {
    return <StateView state="empty" reasonCode="not-yet" />
  }
  const bySlotKey = new Map(summaries.map((summary) => [summary.slotKey, summary]))
  // 时段标签取自服务端的时段枚举（数据），不是把存储键 `日期T时段` 印上屏。
  const todaySlots = todayDayKey === null
    ? []
    : SQUARE_HOT_TOPICS_DAILY_SUMMARY_SLOTS.map((slot) => ({
      slot,
      summary: bySlotKey.get(`${todayDayKey}T${slot}`)
    }))
  const todayKeys = new Set(todaySlots.map(({ slot }) => `${todayDayKey}T${slot}`))
  const history = summaries.filter((summary) => !todayKeys.has(summary.slotKey))
  return (
    <div className="mi-hot-topics__daily">
      {todaySlots.length === 0 ? null : (
        <section className="mi-hot-topics__daily-section">
          <h4>{text.dailyTodayTitle}</h4>
          <ul className="mi-hot-topics__daily-today">
            {todaySlots.map(({ slot, summary }) => (
              <li key={slot}>
                <h5>{slot}</h5>
                {summary === undefined
                  ? <p className="mi-hot-topics__muted">{text.dailySlotMissing}</p>
                  : <p className="mi-hot-topics__daily-summary">{summary.summary}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {history.length === 0 ? null : (
        <section className="mi-hot-topics__daily-section">
          <h4>{text.dailyHistoryTitle}</h4>
          <ul className="mi-hot-topics__daily-history">
            {history.map((summary) => (
              <li key={summary.slotKey}>
                {/* 历史行印的是这条综述的真实产生时刻（UTC 瞬时按读者时区格式化），不印存储键。 */}
                <p className="mi-hot-topics__daily-time">{formatTime(summary.createdAt)}</p>
                <p className="mi-hot-topics__daily-summary">{summary.summary}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

/** `productText` 的键是整条点分路径，短一截就是未知键、解析成空串（页签标签会空着）。 */
const HOT_TOPICS_KEYS = 'pages.intelligence.portal.newsSentiment.hotTopics'

export function HotTopicsPatrolPanel(props: HotTopicsPatrolPanelProps): React.ReactElement {
  const resolveProductText = useProductTextKey()
  // 巡榜读口的状态只属于巡榜/综述两块内容：它读失败不许把一张正常的新闻列表变成错误页，
  // 先读着的几百毫秒也不许把「舆情」那一块换成转圈。所以状态落在页签里面，不在组件顶上早退。
  const readPane = props.loading
    ? <LoadingState label={props.text.loading} />
    : props.failed
      ? (
        <StateView
          state="error"
          reasonCode="unreadable"
          action={{ labelKey: 'ui.state.action.retry', onSelect: props.onRetry }}
        />
      )
      : undefined
  return (
    <Tabs
      value={props.value}
      onChange={(key) => props.onChange(key as 'sentiment' | 'patrol' | 'daily')}
      resolveText={resolveProductText}
      ariaLabelKey={`${HOT_TOPICS_KEYS}.tabsLabel`}
      items={[
        { value: 'sentiment', labelKey: `${HOT_TOPICS_KEYS}.tabSentiment` },
        { value: 'patrol', labelKey: `${HOT_TOPICS_KEYS}.tabPatrol` },
        { value: 'daily', labelKey: `${HOT_TOPICS_KEYS}.tabDaily` }
      ]}
      panels={{
        sentiment: props.sentiment,
        patrol: readPane ?? <PatrolView text={props.text} rounds={props.rounds} formatRoundTime={props.formatRoundTime} />,
        daily: readPane ?? (
          <DailyView text={props.text} summaries={props.summaries} formatTime={props.formatTime} todayDayKey={props.todayDayKey} />
        )
      }}
    />
  )
}
