import { useEffect, useState, type ReactElement } from 'react'

import monkeyOrb from './assets/monkey-orb.png'
import { bazaarKey, type BazaarResolveText } from './bazaarModel'
import type { BazaarTime } from './bazaarTime'

export type BazaarTopBarProps = Readonly<{
  busy: boolean
  resolveText: BazaarResolveText
  time: BazaarTime
}>

/** 顶栏（设计 `.top`）：品牌 + 四枚药丸（空闲/忙、真实抓取、规则、读者时区时钟）。 */
export function BazaarTopBar(props: BazaarTopBarProps): ReactElement {
  const { busy, resolveText: t, time } = props
  const [now, setNow] = useState<Date>(() => new Date())
  useEffect(() => {
    const id = setInterval(() => { setNow(new Date()) }, 1000)
    return () => { clearInterval(id) }
  }, [])
  return (
    <header className="top">
      <div className="brand">
        <img className="mark" src={monkeyOrb} alt="" aria-hidden="true" />
        <div>
          <h1>{t(bazaarKey('brand.title'))} <em>{t(bazaarKey('brand.badge'))}</em></h1>
          <div className="sub">{t(bazaarKey('brand.sub'))}</div>
        </div>
      </div>
      <div className="pills">
        <div className={busy ? 'pill live' : 'pill'}>{t(bazaarKey(busy ? 'pill.busy' : 'pill.idle'))}</div>
        <div className="pill">{t(bazaarKey('pill.source'))}</div>
        <div className="pill warn">{t(bazaarKey('pill.rule'))}</div>
        <div className="pill">{time.clock(now)}</div>
      </div>
    </header>
  )
}
