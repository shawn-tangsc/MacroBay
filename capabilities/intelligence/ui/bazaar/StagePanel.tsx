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
import { StageCanvas } from './StageCanvas'
import type { BazaarTime } from './bazaarTime'
import monkeyStage from './assets/monkey-stage.png'

export type StagePanelProps = Readonly<{
  reducedMotion: boolean
  active: boolean
  deckItems: readonly BazaarDeckItem[]
  deckIndex: number
  leaving: BazaarDeckItem | undefined
  transition: number
  hotCapturedAt: string
  resolveText: BazaarResolveText
  time: BazaarTime
}>

type StageTone = BazaarAnalysisTagTone | 'unknown'
type StageOwner = 'monkey' | 'qing' | 'mo'

type StageState = Readonly<{
  owner: StageOwner
  ownerName: string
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

function stageStateOf(item: BazaarDeckItem, t: BazaarResolveText): StageState {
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
  if (tag === null) {
    return {
      owner: 'monkey',
      ownerName: t(bazaarKey('stage.monkey')),
      tone: 'unknown',
      state: t(bazaarKey('stage.stateUnknown')),
      subject: item.item.title
    }
  }
  return {
    owner: 'monkey',
    ownerName: t(bazaarKey('stage.monkey')),
    tone: tag.tone,
    state: tag.label,
    subject: item.item.title,
    ...(tag.title === null ? {} : { title: tag.title }),
    aria: tag.aria
  }
}

function scanTextOf(state: StageState, t: BazaarResolveText): string {
  return t(bazaarKey('slip.scanPattern'), { who: state.ownerName, state: state.state })
}

function SlipContent(props: Readonly<{
  item: BazaarDeckItem
  hotCapturedAt: string
  resolveText: BazaarResolveText
  time: BazaarTime
}>): ReactElement {
  const { item, hotCapturedAt, resolveText: t, time } = props
  const state = stageStateOf(item, t)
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

/** 左班组舞台：立绘 + 全息盘 + 情报条卡堆 + 当前条目归属/真实状态 + 职责图例 + 青尾/墨尾终端。 */
export function StagePanel(props: StagePanelProps): ReactElement {
  const { reducedMotion, active, deckItems, deckIndex, leaving, transition, hotCapturedAt, resolveText: t, time } = props
  const length = deckItems.length
  const current = length === 0 ? undefined : deckItems[deckIndex % length]
  const title = current === undefined
    ? ''
    : current.kind === 'hot'
      ? current.item.tag
      : current.kind === 'blogger' ? bloggerHandleOf(current.item.handle) : current.item.title
  const animating = !reducedMotion && active
  const state = current === undefined ? undefined : stageStateOf(current, t)
  const status = state === undefined ? '' : t(bazaarKey('stage.statusPattern'), { state: state.state, subject: state.subject })
  const ownerName = state?.ownerName ?? t(bazaarKey('stage.monkey'))
  const unknownState = t(bazaarKey('stage.stateUnknown'))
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
        data-owner={state?.owner ?? 'monkey'}
        {...(state?.title === undefined ? {} : { title: state.title })}
      >
        <span className="dot" />
        <span className="who-mini">{ownerName}</span>
        <span
          {...(state?.title === undefined ? {} : { title: state.title })}
          {...(state?.aria === undefined ? {} : { 'aria-label': state.aria })}
        >
          {status}
        </span>
      </div>
      <div className="flow-label">{flow}</div>
      <div className="deputies">
        <DeputyTerminal
          who="qing"
          name={t(bazaarKey('stage.deputyQing'))}
          role={t(bazaarKey('stage.roleQing'))}
          status={unknownState}
          title={title}
          animate={animating}
          reducedMotion={reducedMotion}
          slot={0}
          idle
        />
        <DeputyTerminal
          who="mo"
          name={t(bazaarKey('stage.deputyMo'))}
          role={t(bazaarKey('stage.roleMo'))}
          status={unknownState}
          title={title}
          animate={animating}
          reducedMotion={reducedMotion}
          slot={1}
          idle
        />
      </div>
    </aside>
  )
}
