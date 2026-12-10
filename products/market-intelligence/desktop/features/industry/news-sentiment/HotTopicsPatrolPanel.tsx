import { useState } from 'react'
import { Tabs } from '@platform/ui/components/tabs'

import { LoadingState } from '@platform/ui/components/loading'
import { StateView } from '@platform/ui/components/state'
import { useProductTextKey } from '../../../shared/i18n/productTextKey'

/**
 * 热点巡榜 / 每日综述面板（界面设计 2026-12-10 原型定稿）。
 *
 * 入口收进舆情抽屉：标题栏右侧「舆情 / 热点巡榜 / 每日综述」，不新开页；默认停舆情。
 * 宽档左列表右详情；窄档（≤900）CSS 切换成手风琴：点某一轮原地展开、其余折叠，始终有一轮展开。
 * 判读与综述只有中文：英文界面下保持中文原文，不写「未翻译」、不假装有译文。
 */
export type HotTopicsText = Readonly<{
  tabSentiment: string
  tabPatrol: string
  tabDaily: string
  notRun: string
  notRunHint: string
  readFailed: string
  loading: string
  noChange: string
  changeTitle: string
  newTopics: string
  dropped: string
  surges: string
  countUnit: string
  interpretationTitle: string
  noInterpretation: string
  postWorthyTitle: string
  postWorthyEmpty: string
  reason: string
  failurePrefix: string
  failureTimeout: string
  failureBudget: string
  failureUnavailable: string
  failureEmpty: string
  failureOther: string
  dailyEmpty: string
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
  if (code === 'invalid-output' || code === 'hot-topic-no-output' || code === 'empty-output') return text.failureEmpty
  return text.failureOther
}

function RoundDetail(props: { round: HotTopicsPatrolRound; text: HotTopicsText }) {
  const { round, text } = props
  const failure = hotTopicsFailureText(round.failureCode, text)
  return (
    <div className="mi-hot-topics__detail">
      <section className="mi-hot-topics__section">
        <h4>{text.changeTitle}</h4>
        <p className="mi-hot-topics__change">
          {text.newTopics}：{round.change.newTopics.length} · {text.dropped}：{round.change.dropped.length} · {text.surges}：{round.change.surges.length}
        </p>
      </section>
      <section className="mi-hot-topics__section">
        {!round.agentCalled
          ? <p className="mi-hot-topics__muted">{text.noChange}</p>
          : failure !== undefined
            ? <p className="mi-hot-topics__failure" role="status">{text.failurePrefix}{failure}</p>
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
                      {entry.reason === undefined ? null : <span className="mi-hot-topics__reason">{text.reason}：{entry.reason}</span>}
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

function PatrolView(props: { text: HotTopicsText; rounds: readonly HotTopicsPatrolRound[]; formatTime: (iso: string) => string }) {
  const { text, rounds, formatTime } = props
  // 始终有一轮展开：默认第一轮；点同一轮不收起（原型定案，不提供「全收起」）。
  const [expanded, setExpanded] = useState<string | undefined>(rounds[0]?.at)
  if (rounds.length === 0) {
    return (
      <div className="mi-hot-topics__empty">
        <p className="mi-hot-topics__empty-title">{text.notRun}</p>
        <p className="mi-hot-topics__muted">{text.notRunHint}</p>
      </div>
    )
  }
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
                <span className="mi-hot-topics__round-time">{formatTime(round.at)}</span>
                <span className="mi-hot-topics__round-summary">
                  {text.newTopics} {round.change.newTopics.length} · {text.dropped} {round.change.dropped.length} · {text.surges} {round.change.surges.length}
                </span>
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

function DailyView(props: { text: HotTopicsText; summaries: readonly HotTopicsDailySummary[] }) {
  const { text, summaries } = props
  if (summaries.length === 0) {
    return (
      <div className="mi-hot-topics__empty">
        <p className="mi-hot-topics__empty-title">{text.dailyEmpty}</p>
      </div>
    )
  }
  return (
    <ul className="mi-hot-topics__daily">
      {summaries.map((summary) => (
        <li key={summary.slotKey} className="mi-hot-topics__daily-item">
          <h4>{summary.slotKey.replace('T', ' ')}</h4>
          <p>{summary.summary}</p>
        </li>
      ))}
    </ul>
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
        patrol: readPane ?? <PatrolView text={props.text} rounds={props.rounds} formatTime={props.formatTime} />,
        daily: readPane ?? <DailyView text={props.text} summaries={props.summaries} />
      }}
    />
  )
}
