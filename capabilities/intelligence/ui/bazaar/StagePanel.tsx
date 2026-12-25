import type { ReactElement } from 'react'

import {
  bazaarAnalysisTag,
  bazaarKey,
  bazaarNewsKindText,
  bazaarSourceText,
  formatBazaarNumber,
  type BazaarAnalysisTagTone,
  type BazaarDeckItem,
  type BazaarResolveText
} from './bazaarModel'
import { DeputyTerminal } from './DeputyTerminal'
import { BazaarErrorState, BazaarLoading } from './BazaarStatus'
import { StageCanvas } from './StageCanvas'
import type { BazaarTime } from './bazaarTime'
import type { BazaarLiveSquad } from './useBazaarLiveData'
import type { MonkeySquadMember } from '../../contracts/monkeySquadStatus'
import monkeyStage from './assets/monkey-stage.png'

export type StagePanelProps = Readonly<{
  reducedMotion: boolean
  active: boolean
  deckItems: readonly BazaarDeckItem[]
  deckIndex: number
  leaving: BazaarDeckItem | undefined
  transition: number
  hotCapturedAt: string
  squad: BazaarLiveSquad
  squadFailureReason: string
  onRetrySquad: () => void
  resolveText: BazaarResolveText
  time: BazaarTime
}>

type StageTone = BazaarAnalysisTagTone | 'unknown'
type StageOwner = 'qing' | 'mo'

type StageState = Readonly<{
  /** 热点/博主帖的旧归属或新闻实际作者的角色色；作者未知时省略（不挂申猴）。 */
  owner?: StageOwner
  /** 作者未知时不画 who-mini、不写申猴。 */
  ownerName?: string
  tone: StageTone
  state: string
  subject: string
  /** 只有未触发带原因（hover / aria），不上屏。 */
  title?: string
  aria?: string
}>

/**
 * 当前条目在舞台上的归属与真实状态：
 * 舆情看 autoAnalysis（无值/未知 → 状态未知，不推断）；热点/博主帖暂无真实任务读口 → 状态未知（不编造活动）。
 */
function bloggerHandleOf(handle: string): string {
  return handle.startsWith('@') ? handle : `@${handle}`
}

type NewsAuthor = Readonly<{ agentId: string; name: string; owner: StageOwner }>

/** 当前新闻条目的实际执行作者（autoAnalysis 的 run 绑定；旧行/未知省略，不回落申猴）。 */
function newsAuthorOf(item: BazaarDeckItem, time: BazaarTime): NewsAuthor | undefined {
  if (item.kind !== 'news') return undefined
  const auto = item.item.autoAnalysis
  if (auto === undefined || auto.authorAgentId === undefined || auto.authorName === undefined) return undefined
  const localized = auto.authorName[time.language]
  const name = (localized ?? auto.authorName['zh-CN'] ?? auto.authorName['en-US'] ?? '').trim()
  if (name === '') return undefined
  return {
    agentId: auto.authorAgentId,
    name,
    owner: auto.authorAgentId === 'zodiac-monkey-fetch' ? 'qing' : 'mo'
  }
}

function stageStateOf(item: BazaarDeckItem, t: BazaarResolveText, time: BazaarTime): StageState {
  if (item.kind === 'hot') {
    return {
      owner: 'qing',
      ownerName: t(bazaarKey('stage.deputyQing')),
      tone: 'unknown',
      state: t(bazaarKey('stage.stateUnknown')),
      subject: item.item.tag
    }
  }
  if (item.kind === 'blogger') {
    return {
      owner: 'mo',
      ownerName: t(bazaarKey('stage.deputyMo')),
      tone: 'unknown',
      state: t(bazaarKey('stage.stateUnknown')),
      subject: bloggerHandleOf(item.item.handle)
    }
  }
  const tag = bazaarAnalysisTag(item.item.autoAnalysis, t)
  const author = newsAuthorOf(item, time)
  if (tag === null) {
    return {
      tone: 'unknown',
      state: t(bazaarKey('stage.stateUnknown')),
      subject: item.item.title,
      ...(author === undefined ? {} : { owner: author.owner, ownerName: author.name })
    }
  }
  return {
    ...(author === undefined ? {} : { owner: author.owner, ownerName: author.name }),
    tone: tag.tone,
    state: tag.label,
    subject: item.item.title,
    ...(tag.title === null ? {} : { title: tag.title }),
    aria: tag.aria
  }
}

function scanTextOf(state: StageState, t: BazaarResolveText): string {
  if (state.ownerName === undefined) return state.state
  return t(bazaarKey('slip.scanPattern'), { who: state.ownerName, state: state.state })
}

function SlipContent(props: Readonly<{
  item: BazaarDeckItem
  hotCapturedAt: string
  resolveText: BazaarResolveText
  time: BazaarTime
}>): ReactElement {
  const { item, hotCapturedAt, resolveText: t, time } = props
  const state = stageStateOf(item, t, time)
  if (item.kind === 'hot') {
    const hot = item.item
    const dash = t(bazaarKey('common.dash'))
    return (
      <>
        <div className="sh">
          <span className="k">{t(bazaarKey('slip.hot'), { rank: hot.rank })}</span>
          <span>{t(bazaarKey('slip.captured'), { time: time.dateTime(hotCapturedAt) })}</span>
          <span className={`scan tone-${state.tone}`}>{scanTextOf(state, t)}</span>
        </div>
        <div className="st">{hot.tag}</div>
        <div className="sf">
          <span className="chip">{t(bazaarKey('slip.importance'), { n: hot.importance ?? dash })}</span>
          {hot.discussing === null ? null : (
            <span className="chip">{t(bazaarKey('slip.discussing'), { n: formatBazaarNumber(hot.discussing, time.locale) })}</span>
          )}
        </div>
        <div className="prog"><i /></div>
      </>
    )
  }
  if (item.kind === 'blogger') {
    const post = item.item
    return (
      <>
        <div className="sh">
          <span className="k">{t(bazaarKey('slip.blogger'))}</span>
          <span>{bloggerHandleOf(post.handle)} · {time.dateTime(post.postedAt)}</span>
          <span className={`scan tone-${state.tone}`}>{scanTextOf(state, t)}</span>
        </div>
        <div className="st">{post.text}</div>
        <div className="prog"><i /></div>
      </>
    )
  }
  const news = item.item
  const kind = bazaarNewsKindText(news.eventKind, t)
  const source = bazaarSourceText(news.source, t)
  const sourceLine = [time.dateTime(news.publishedAt), source].filter((part) => part !== '').join(' · ')
  return (
    <>
      <div className="sh">
        <span className="k">{t(bazaarKey('slip.news'))}</span>
        <span>{sourceLine}</span>
        <span className={`scan tone-${state.tone}`}>{scanTextOf(state, t)}</span>
      </div>
      <div className="st">{news.title}</div>
      {kind === '' ? null : <div className="sf"><span className="badge-kind">{kind}</span></div>}
      <div className="prog"><i /></div>
    </>
  )
}

function Deck(props: Readonly<{
  deckItems: readonly BazaarDeckItem[]
  deckIndex: number
  leaving: BazaarDeckItem | undefined
  transition: number
  hotCapturedAt: string
  resolveText: BazaarResolveText
  time: BazaarTime
}>): ReactElement {
  const { deckItems, deckIndex, leaving, transition, hotCapturedAt, resolveText: t, time } = props
  if (deckItems.length === 0) return <div className="deck" aria-live="off" />
  const length = deckItems.length
  const current = deckItems[deckIndex % length]
  const back1 = deckItems[(deckIndex + 1) % length]
  const back2 = deckItems[(deckIndex + 2) % length]
  const classes = (item: BazaarDeckItem, suffix: string): string =>
    item.kind === 'hot'
      ? `slip ${suffix} hot`
      : item.kind === 'blogger' ? `slip ${suffix} blogger` : `slip ${suffix}`
  return (
    <div className="deck" aria-live="off">
      {back2 === undefined ? null : (
        <div key="b2" className={classes(back2, 'b2')}><SlipContent item={back2} hotCapturedAt={hotCapturedAt} resolveText={t} time={time} /></div>
      )}
      {back1 === undefined ? null : (
        <div key="b1" className={classes(back1, 'b1')}><SlipContent item={back1} hotCapturedAt={hotCapturedAt} resolveText={t} time={time} /></div>
      )}
      {leaving === undefined ? null : (
        <div key={`front-${transition - 1}`} className={classes(leaving, 'out')}>
          <SlipContent item={leaving} hotCapturedAt={hotCapturedAt} resolveText={t} time={time} />
        </div>
      )}
      {current === undefined ? null : (
        <div key={`front-${transition}`} className={classes(current, leaving === undefined ? 'front' : 'front enter')}>
          <SlipContent item={current} hotCapturedAt={hotCapturedAt} resolveText={t} time={time} />
        </div>
      )}
    </div>
  )
}

const CREW_TASK_LABEL_KEYS: Readonly<Record<string, string>> = Object.freeze({
  classify: 'hotClassify',
  patrol: 'hotPatrol',
  summary: 'hotSummary',
  lead: 'bloggerLead',
  value: 'bloggerValue'
})

/**
 * 班组任务名：真实 `task.title`（新闻 run 标题）优先；否则按真实 `label` 映射产品文案
 * （direct/其它/无法识别 → 处理中）；标题和标签都没有 → 留空不编。只在 running/queued 显示。
 */
function crewTaskTitleOf(member: MonkeySquadMember, t: BazaarResolveText): string {
  if (member.status !== 'running' && member.status !== 'queued') return ''
  const task = member.task
  if (task === undefined) return ''
  const title = task.title?.trim()
  if (title !== undefined && title !== '') return title
  const label = task.label?.trim().toLowerCase()
  if (label === undefined || label === '') return ''
  return t(bazaarKey(`stage.crewTask.${CREW_TASK_LABEL_KEYS[label] ?? 'working'}`))
}

function crewStatusKeyOf(status: MonkeySquadMember['status']): string {
  return status === 'unknown' ? 'stage.stateUnknown' : `stage.crew.${status}`
}

function CrewArea(props: Readonly<{
  squad: BazaarLiveSquad
  failureReason: string
  onRetry: () => void
  animating: boolean
  reducedMotion: boolean
  resolveText: BazaarResolveText
  time: BazaarTime
}>): ReactElement | null {
  const { squad, failureReason, onRetry, animating, reducedMotion, resolveText: t, time } = props
  if (squad.state === 'loading') {
    return (
      <div className="deputies">
        <BazaarLoading className="crew-loading" fill />
      </div>
    )
  }
  if (squad.state === 'unavailable') {
    return (
      <div className="deputies">
        <BazaarErrorState
          reasonKey={bazaarKey('state.squadUnavailable')}
          reasonParams={{ reason: failureReason }}
          resolveText={t}
          onRetry={onRetry}
          reasonCode="unreadable"
        />
      </div>
    )
  }
  if (squad.members.length === 0) return null
  return (
    <div className="deputies">
      {squad.members.map((member, index) => (
        <DeputyTerminal
          key={member.agentId}
          tone={member.tone}
          name={member.name[time.language]}
          role={member.roleTitle[time.language]}
          status={member.status}
          statusText={t(bazaarKey(crewStatusKeyOf(member.status)))}
          taskTitle={crewTaskTitleOf(member, t)}
          animate={animating && member.status === 'running'}
          reducedMotion={reducedMotion}
          slot={index}
        />
      ))}
    </div>
  )
}

/** 左班组舞台：立绘 + 全息盘 + 情报条卡堆 + 当前条目归属/真实状态 + 职责图例 + 动态班组卡。 */
export function StagePanel(props: StagePanelProps): ReactElement {
  const {
    reducedMotion, active, deckItems, deckIndex, leaving, transition, hotCapturedAt,
    squad, squadFailureReason, onRetrySquad, resolveText: t, time
  } = props
  const length = deckItems.length
  const current = length === 0 ? undefined : deckItems[deckIndex % length]
  const animating = !reducedMotion && active
  const state = current === undefined ? undefined : stageStateOf(current, t, time)
  const status = state === undefined ? '' : t(bazaarKey('stage.statusPattern'), { state: state.state, subject: state.subject })
  const flow = current?.kind === 'hot'
    ? <span>{t(bazaarKey('stage.flowQingWatch'))}</span>
    : current?.kind === 'blogger'
      ? <span>{t(bazaarKey('stage.flowMo'))}</span>
      : (
        <>
          <span>{t(bazaarKey('stage.flowQing'))}</span>
          <i>{t(bazaarKey('stage.arrow'))}</i>
          <span>{t(bazaarKey('stage.flowMo'))}</span>
          <i>{t(bazaarKey('stage.arrow'))}</i>
          <span>{t(bazaarKey('stage.flowMonkey'))}</span>
        </>
      )
  return (
    <aside className="stage-panel">
      <StageCanvas animate={animating} reducedMotion={reducedMotion} />
      <div className="scene" id="scene">
        <img className="hero" src={monkeyStage} alt="" aria-hidden="true" />
        <div className="scene-fade" />
        <div className="holo" aria-hidden="true">
          <i className="ring r1" />
          <i className="ring r2" />
          <i className="ring r3" />
          <i className="sweep" />
          <i className="beam" />
        </div>
        <Deck deckItems={deckItems} deckIndex={deckIndex} leaving={leaving} transition={transition} hotCapturedAt={hotCapturedAt} resolveText={t} time={time} />
      </div>
      <div
        className="monkey-status"
        data-state={state?.tone ?? 'unknown'}
        {...(state?.owner === undefined ? {} : { 'data-owner': state.owner })}
        {...(state?.title === undefined ? {} : { title: state.title })}
      >
        <span className="dot" />
        {state?.ownerName === undefined ? null : <span className="who-mini">{state.ownerName}</span>}
        <span
          {...(state?.title === undefined ? {} : { title: state.title })}
          {...(state?.aria === undefined ? {} : { 'aria-label': state.aria })}
        >
          {status}
        </span>
      </div>
      <div className="flow-label">{flow}</div>
      <CrewArea
        squad={squad}
        failureReason={squadFailureReason}
        onRetry={onRetrySquad}
        animating={animating}
        reducedMotion={reducedMotion}
        resolveText={t}
        time={time}
      />
    </aside>
  )
}
