import { useEffect, useState, type ReactElement } from 'react'

import { CrewStation } from './CrewStation'
import {
  chainContentOf,
  deskContentOf,
  NEWSROOM_CREW,
  NEWSROOM_DESK_INTERVAL_MS,
  NEWSROOM_DESK_SPEED_MS,
  type NewsroomCrewId
} from './newsroomCrewModel'
import { newsroomKey, type NewsroomResolveText, type NewsroomStaticSnapshot } from './newsroomModel'

export type CrewBoardProps = Readonly<{
  snapshot: NewsroomStaticSnapshot
  stepIndex: number
  resolveText: NewsroomResolveText
  reducedMotion: boolean
}>

type DeskId = 'bai' | 'qing' | 'jin' | 'yin'

const DESK_IDS: readonly DeskId[] = Object.freeze(['bai', 'qing', 'jin', 'yin'])
const CHAIN_DELAY_MS: Readonly<Record<'cang' | 'mo', number>> = Object.freeze({ cang: 150, mo: 450 })
const CHAIN_SPEED_MS: Readonly<Record<'cang' | 'mo', number>> = Object.freeze({ cang: 42, mo: 36 })

/** 6 工位班组：苍/墨跟当前步走，白/青/金/银按自己的节奏循环（静态阶段照设计跑）。 */
export function CrewBoard(props: CrewBoardProps): ReactElement {
  const { snapshot, stepIndex, resolveText: t, reducedMotion } = props
  const [deskTicks, setDeskTicks] = useState<Readonly<Record<DeskId, number>>>({
    bai: 0, qing: 0, jin: 0, yin: 0
  })

  useEffect(() => {
    if (reducedMotion) return undefined
    const timers = DESK_IDS.map((id) => setInterval(() => {
      setDeskTicks((previous) => ({ ...previous, [id]: previous[id] + 1 }))
    }, NEWSROOM_DESK_INTERVAL_MS[id]))
    return () => { for (const timer of timers) clearInterval(timer) }
  }, [reducedMotion])

  const typingEnabled = !reducedMotion
  return (
    <div className="crew" id="crew">
      <div className="crew-h">
        <span className="crew-t">{t(newsroomKey('crew.title'))}</span>
        <span className="crew-n">{t(newsroomKey('crew.count'), { n: NEWSROOM_CREW.length })}</span>
        <span className="crew-live"><i></i>{t(newsroomKey('crew.live'))}</span>
      </div>
      <div className="crew-grid">
        {NEWSROOM_CREW.map((member, index) => {
          const isChain = member.kind === 'chain'
          const content = isChain
            ? chainContentOf(member.id as 'cang' | 'mo', stepIndex, snapshot, t)
            : deskContentOf(member.id as DeskId, deskTicks[member.id as DeskId], snapshot, t)
          const delayMs = isChain ? CHAIN_DELAY_MS[member.id as 'cang' | 'mo'] : 0
          const speedMs = isChain
            ? CHAIN_SPEED_MS[member.id as 'cang' | 'mo']
            : NEWSROOM_DESK_SPEED_MS[member.id as DeskId]
          return (
            <CrewStation
              key={member.id}
              member={member}
              content={content}
              index={index}
              delayMs={delayMs}
              speedMs={speedMs}
              typingEnabled={typingEnabled}
              resolveText={t}
            />
          )
        })}
      </div>
    </div>
  )
}
