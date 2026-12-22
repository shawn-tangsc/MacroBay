import { useEffect, useState, type ReactElement } from 'react'

import monkeyOrb from './assets/monkey-orb.png'
import { bazaarKey, type BazaarResolveText } from './bazaarModel'
import type { BazaarTime } from './bazaarTime'

export type BazaarTopBarProps = Readonly<{
  busy: boolean
  resolveText: BazaarResolveText
  time: BazaarTime
  /** 页签隐藏/窗口后台时停掉时钟（回到可见时立刻校正）。 */
  active?: boolean
  /** 宿主需要避免嵌套 `<header>` 时用 `div`；默认 header。 */
  as?: 'header' | 'div'
  /** 抽屉里的平台标题已是 h2：品牌标题降为非 heading（视觉不变）；页面保留 h1。 */
  brandHeading?: 'h1' | 'div'
}>

/** 顶栏（设计 `.top`）：品牌 + 四枚药丸（空闲/忙、真实抓取、规则、读者时区时钟）。 */
export function BazaarTopBar(props: BazaarTopBarProps): ReactElement {
  const { busy, resolveText: t, time, active = true, as = 'header', brandHeading = 'h1' } = props
  const [now, setNow] = useState<Date>(() => new Date())
  useEffect(() => {
    if (!active) return undefined
    setNow(new Date())
    const id = setInterval(() => { setNow(new Date()) }, 1000)
    return () => { clearInterval(id) }
  }, [active])
  const Tag = as
  const BrandTitle = brandHeading
  return (
    <Tag className="top">
      <div className="brand">
        <img className="mark" src={monkeyOrb} alt="" aria-hidden="true" />
        <div>
          <BrandTitle className="brand-title">{t(bazaarKey('brand.title'))} <em>{t(bazaarKey('brand.badge'))}</em></BrandTitle>
          <div className="sub">{t(bazaarKey('brand.sub'))}</div>
        </div>
      </div>
      <div className="pills">
        <div className={busy ? 'pill live' : 'pill'}>{t(bazaarKey(busy ? 'pill.busy' : 'pill.idle'))}</div>
        <div className="pill">{t(bazaarKey('pill.source'))}</div>
        <div className="pill warn">{t(bazaarKey('pill.rule'))}</div>
        <div className="pill">{time.clock(now)}</div>
      </div>
    </Tag>
  )
}
