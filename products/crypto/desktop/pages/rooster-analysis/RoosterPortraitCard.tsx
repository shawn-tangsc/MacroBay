import type { ReactElement } from 'react'

import { MARKET_OPEN_ROOSTER_HERO_URL } from '@capabilities/market-open/ui'

import type { RoosterCallView } from '../../shared/rooster/roosterAnalysis'

const BASE = 'pages.roosterAnalysis'
type ResolveText = (key: string, params?: Readonly<Record<string, string | number>>) => string

/** 左列竖幅立绘整卡：按用户设计稿 portraitHTML（hero / 扫光 / 全息盘 / 定调中 tag / 名称职责 / 今日定调两格）。 */
export function RoosterPortraitCard({ calls, resolveText, kpiState }: Readonly<{
  calls: readonly RoosterCallView[]
  resolveText: ResolveText
  kpiState?: string
}>): ReactElement {
  const name = resolveText(`${BASE}.portrait.name`)
  return (
    <aside className="portrait">
      <img className="hero" src={MARKET_OPEN_ROOSTER_HERO_URL} alt={name} />
      <div className="scan" aria-hidden="true" />
      <div className="holo" aria-hidden="true">
        <i className="ring r1" />
        <i className="ring r2" />
        <i className="ring r3" />
        <i className="sweep" />
        <i className="beam" />
      </div>
      <div className="fade" />
      <div className="tag"><i />{resolveText(`${BASE}.portrait.tag`)}</div>
      <div className="id">
        <b>{name}</b>
        <span>{resolveText(`${BASE}.portrait.duty`)}</span>
        <div className="kpis">
          {(['btc', 'eth'] as const).map((asset) => {
            const call = calls.find((entry) => entry.instrument === asset)
            const value = kpiState !== undefined
              ? `${asset.toUpperCase()} ${kpiState}`
              : call === undefined
                ? resolveText(`${BASE}.common.dash`)
              : `${asset.toUpperCase()} ${resolveText(`${BASE}.dir.${call.direction24h}`)}`
            return (
              <div className="kpi" key={asset}>
                <span>{resolveText(`${BASE}.portrait.today`)}</span>
                <b>{value}</b>
              </div>
            )
          })}
        </div>
      </div>
    </aside>
  )
}
