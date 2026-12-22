import { useMemo, type ReactElement } from 'react'

import {
  bazaarKey,
  bazaarNewsKindText,
  bazaarSourceText,
  formatBazaarNumber,
  type BazaarDeckItem,
  type BazaarResolveText
} from './bazaarModel'
import { bazaarMoLines, bazaarQingLines, type BazaarTerminalLine } from './bazaarTerminal'
import { DeputyTerminal } from './DeputyTerminal'
import { StageCanvas } from './StageCanvas'
import type { BazaarTime } from './bazaarTime'
import monkeyStage from './assets/monkey-stage.png'

export type StagePanelProps = Readonly<{
  busy: boolean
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

const EMPTY_LINES: readonly BazaarTerminalLine[] = Object.freeze([])

function SlipContent(props: Readonly<{
  item: BazaarDeckItem
  hotCapturedAt: string
  resolveText: BazaarResolveText
  time: BazaarTime
}>): ReactElement {
  const { item, hotCapturedAt, resolveText: t, time } = props
  if (item.kind === 'hot') {
    const hot = item.item
    const dash = t(bazaarKey('common.dash'))
    return (
      <>
        <div className="sh">
          <span className="k">{t(bazaarKey('slip.hot'), { rank: hot.rank })}</span>
          <span>{t(bazaarKey('slip.captured'), { time: time.dateTime(hotCapturedAt) })}</span>
          <span className="scan">{t(bazaarKey('slip.scanHot'))}</span>
        </div>
        <div className="st">{hot.tag}</div>
        <div className="sf">
          <span className="chip">{t(bazaarKey('slip.importance'), { n: hot.importance ?? dash })}</span>
          <span className="chip">{t(bazaarKey('slip.discussing'), { n: formatBazaarNumber(hot.discussing, time.locale) })}</span>
        </div>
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
        <span className="scan">{t(bazaarKey('slip.scanNews'))}</span>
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
    item.kind === 'hot' ? `slip ${suffix} hot` : `slip ${suffix}`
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

/** 左班组舞台：立绘 + 全息盘 + 情报条卡堆 + 申猴状态 + 流转标签 + 青尾/墨尾终端。 */
export function StagePanel(props: StagePanelProps): ReactElement {
  const { busy, reducedMotion, active, deckItems, deckIndex, leaving, transition, hotCapturedAt, resolveText: t, time } = props
  const length = deckItems.length
  const current = length === 0 ? undefined : deckItems[deckIndex % length]
  const title = current === undefined ? '' : current.kind === 'hot' ? current.item.tag : current.item.title
  const qingLines = useMemo(
    () => (busy && current !== undefined ? bazaarQingLines(current, t, time) : EMPTY_LINES),
    [busy, current, t, time]
  )
  const moLines = useMemo(
    () => (busy && current !== undefined ? bazaarMoLines(current, t) : EMPTY_LINES),
    [busy, current, t]
  )
  const animating = busy && !reducedMotion && active
  const itemKey = current === undefined
    ? 'empty'
    : current.kind === 'hot' ? `hot-${current.item.rank}` : `news-${current.item.id}`
  const status = !busy
    ? t(bazaarKey('stage.statusIdle'))
    : current === undefined
      ? t(bazaarKey('stage.statusIdle'))
      : current.kind === 'hot'
        ? <>{t(bazaarKey('stage.statusHotPrefix'))}<b>{t(bazaarKey('stage.statusHotRank'), { rank: current.item.rank })}</b>{t(bazaarKey('stage.statusHotSuffix'), { tag: current.item.tag.replace(/^#/u, '') })}</>
        : t(bazaarKey('stage.statusNews'), { title: current.item.title })
  const qingStatus = busy ? t(bazaarKey('stage.busyQing')) : t(bazaarKey('stage.idle'))
  const moStatus = busy ? t(bazaarKey('stage.busyMo')) : t(bazaarKey('stage.idle'))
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
      <div className="monkey-status">
        <span className="dot" />
        <span className="who-mini">{t(bazaarKey('stage.monkey'))}</span>
        <span>{status}</span>
      </div>
      <div className="flow-label">
        <span>{t(bazaarKey('stage.flowQing'))}</span>
        <i>{t(bazaarKey('stage.arrow'))}</i>
        <span>{t(bazaarKey('stage.flowMo'))}</span>
        <i>{t(bazaarKey('stage.arrow'))}</i>
        <span>{t(bazaarKey('stage.flowMonkey'))}</span>
      </div>
      <div className="deputies">
        <DeputyTerminal
          key={`qing-${itemKey}-${transition}`}
          who="qing"
          name={t(bazaarKey('stage.deputyQing'))}
          role={t(bazaarKey('stage.roleQing'))}
          status={qingStatus}
          idle={!busy}
          title={busy ? title : ''}
          lines={qingLines}
          animate={animating}
          delayMs={0}
          resolveText={t}
        />
        <DeputyTerminal
          key={`mo-${itemKey}-${transition}`}
          who="mo"
          name={t(bazaarKey('stage.deputyMo'))}
          role={t(bazaarKey('stage.roleMo'))}
          status={moStatus}
          idle={!busy}
          title={busy ? title : ''}
          lines={moLines}
          animate={animating}
          delayMs={900}
          resolveText={t}
        />
      </div>
    </aside>
  )
}
