import { useEffect, useState, type ReactElement } from 'react'

import snakeOrb from './assets/snake-orb.png'
import { newsroomKey, type NewsroomResolveText, type NewsroomStaticSnapshot } from './newsroomModel'
import type { NewsroomTime } from './newsroomTime'

export type NewsroomTopBarProps = Readonly<{
  snapshot: NewsroomStaticSnapshot
  resolveText: NewsroomResolveText
  time: NewsroomTime
}>

/** 顶栏：品牌 + 三枚药丸（BUSY/发帖库/时钟）。设计的 warn 药丸已删。 */
export function NewsroomTopBar(props: NewsroomTopBarProps): ReactElement {
  const { snapshot, resolveText: t, time } = props
  const [now, setNow] = useState<Date>(() => new Date())
  useEffect(() => {
    const id = setInterval(() => { setNow(new Date()) }, 1000)
    return () => { clearInterval(id) }
  }, [])
  const published = snapshot.published.length
  const writing = snapshot.writing.length
  return (
    <header className="top">
      <div className="brand">
        <img className="mark" src={snakeOrb} alt="" aria-hidden="true" />
        <div>
          <h1>{t(newsroomKey('brand.title'))} <em>{t(newsroomKey('brand.badge'))}</em></h1>
          <div className="sub">{t(newsroomKey('brand.sub'))}</div>
        </div>
      </div>
      <div className="pills">
        <div className="pill live">{t(newsroomKey('pill.busy'))}</div>
        <div className="pill">{t(newsroomKey('pill.source'), { published, writing })}</div>
        <div className="pill">{time.clock(now)}</div>
      </div>
    </header>
  )
}
