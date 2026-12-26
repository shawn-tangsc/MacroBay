import { Button } from 'antd'
import type { ReactElement } from 'react'

import { MARKET_OPEN_AGENT_AVATAR_URL } from '@capabilities/market-open/ui'
import { LoadingState } from '@platform/ui/components/loading'
import { Segmented } from '@platform/ui/components/segmented'

import type { RoosterRevisionView } from '../../shared/rooster/roosterAnalysis'

const KEYS = {
  hall: 'pages.roosterAnalysis.nav.hall',
  past: 'pages.roosterAnalysis.nav.past',
  backToAnalysis: 'pages.roosterAnalysis.nav.backToAnalysis',
  title: 'pages.roosterAnalysis.page.title',
  brand: 'pages.roosterAnalysis.page.brand',
  historyTitle: 'pages.roosterAnalysis.history.title',
  more: 'pages.roosterAnalysis.more.title',
  versionLabel: 'pages.roosterAnalysis.version.label',
  versionAria: 'pages.roosterAnalysis.version.menuAria',
  refresh: 'pages.roosterAnalysis.refresh.button',
  refreshRunning: 'pages.roosterAnalysis.refresh.running',
  refreshKeep: 'pages.roosterAnalysis.refresh.keep'
} as const

type VersionSwitcher = Readonly<{
  current: number
  latest: number
  versions: RoosterRevisionView['versions']
  onSelect: (version: number) => void
}>

export type RoosterTopBarProps = Readonly<{
  resolveText: (key: string, params?: Readonly<Record<string, string | number>>) => string
  view: 'analysis' | 'history'
  onBackToHall: () => void
  onBackToAnalysis: () => void
  onOpenHistory: () => void
  version?: VersionSwitcher
  canRefresh: boolean
  refreshRunning: boolean
  onRefresh: () => void
  onOpenMore?: () => void
}>

function RoosterBrand({ resolveText }: Readonly<{ resolveText: RoosterTopBarProps['resolveText'] }>): ReactElement {
  return (
    <div className="rooster-brand">
      <img className="rooster-brand__mark" src={MARKET_OPEN_AGENT_AVATAR_URL} alt="" />
      <div className="rooster-brand__text">
        <h1>{resolveText(KEYS.brand)}</h1>
        <em>{resolveText(KEYS.title)}</em>
      </div>
    </div>
  )
}

export function RoosterTopBar({
  resolveText,
  view,
  onBackToHall,
  onBackToAnalysis,
  onOpenHistory,
  version,
  canRefresh,
  refreshRunning,
  onRefresh,
  onOpenMore
}: RoosterTopBarProps): ReactElement {
  if (view === 'history') {
    return (
      <header className="rooster-topbar">
        <div className="rooster-topbar__left">
          <Button type="text" size="small" className="text-action" onClick={onBackToAnalysis}>
            {resolveText(KEYS.backToAnalysis)}
          </Button>
          <h1 className="rooster-topbar__title">{resolveText(KEYS.historyTitle)}</h1>
        </div>
        <RoosterBrand resolveText={resolveText} />
      </header>
    )
  }
  return (
    <header className="rooster-topbar">
      <div className="rooster-topbar__left">
        <Button type="text" size="small" className="text-action" onClick={onBackToHall}>
          {resolveText(KEYS.hall)}
        </Button>
        <Button type="text" size="small" className="text-action" onClick={onOpenHistory}>
          {resolveText(KEYS.past)}
        </Button>
        <RoosterBrand resolveText={resolveText} />
      </div>
      <div className="rooster-topbar__right">
        {onOpenMore === undefined ? null : (
          <Button onClick={onOpenMore}>{resolveText(KEYS.more)}</Button>
        )}
        {version === undefined ? null : version.versions.length > 1 ? (
          <Segmented
            ariaLabelKey={KEYS.versionAria}
            value={String(version.current)}
            items={version.versions.map((entry) => ({
              value: String(entry.version),
              labelKey: KEYS.versionLabel,
              labelParams: { version: String(entry.version) }
            }))}
            onChange={(next) => {
              const parsed = Number(next)
              if (Number.isFinite(parsed)) version.onSelect(parsed)
            }}
            resolveText={resolveText}
          />
        ) : (
          <span className="rooster-version-label">
            {resolveText(KEYS.versionLabel, { version: String(version.current) })}
          </span>
        )}
        {refreshRunning ? (
          <LoadingState layout="inline" size="sm" label={resolveText(KEYS.refreshRunning)} />
        ) : canRefresh ? (
          <Button type="primary" onClick={onRefresh}>{resolveText(KEYS.refresh)}</Button>
        ) : null}
      </div>
    </header>
  )
}
