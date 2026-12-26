import { Button } from 'antd'
import type { ReactElement } from 'react'

import { agentAvatarUrlOf } from '@platform/agent-hall/desktop/avatarUrls'
import { LoadingState } from '@platform/ui/components/loading'
import { Segmented } from '@platform/ui/components/segmented'

import type { RoosterRevisionView } from '../../shared/rooster/roosterAnalysis'

const KEYS = {
  past: 'pages.roosterAnalysis.nav.past',
  analysis: 'pages.roosterAnalysis.nav.analysis',
  brand: 'pages.roosterAnalysis.page.brand',
  badge: 'pages.roosterAnalysis.page.badge',
  sub: 'pages.roosterAnalysis.page.sub',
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
  onOpenAnalysis: () => void
  onOpenHistory: () => void
  version?: VersionSwitcher
  canRefresh: boolean
  refreshRunning: boolean
  onRefresh: () => void
  onOpenMore?: () => void
}>

function RoosterBrand({ resolveText }: Readonly<{ resolveText: RoosterTopBarProps['resolveText'] }>): ReactElement {
  const avatarUrl = agentAvatarUrlOf('zodiac-rooster')
  return (
    <div className="rooster-brand">
      {avatarUrl === undefined ? null : <img className="rooster-brand__mark" src={avatarUrl} alt="" />}
      <div className="rooster-brand__text">
        <h1>
          {resolveText(KEYS.brand)}
          <em>{resolveText(KEYS.badge)}</em>
        </h1>
        <div className="rooster-brand__sub">{resolveText(KEYS.sub)}</div>
      </div>
    </div>
  )
}

export function RoosterTopBar({
  resolveText,
  view,
  onOpenAnalysis,
  onOpenHistory,
  version,
  canRefresh,
  refreshRunning,
  onRefresh,
  onOpenMore
}: RoosterTopBarProps): ReactElement {
  return (
    <header className="rooster-topbar">
      <RoosterBrand resolveText={resolveText} />
      <div className="rooster-topbar__right">
        {view === 'history' ? (
          <Button type="text" size="small" className="text-action" onClick={onOpenAnalysis}>
            {resolveText(KEYS.analysis)}
          </Button>
        ) : (
          <>
            <Button type="text" size="small" className="text-action" onClick={onOpenHistory}>
              {resolveText(KEYS.past)}
            </Button>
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
              <span className="rooster-topbar__running">
                <LoadingState layout="inline" size="sm" label={resolveText(KEYS.refreshRunning)} />
                {version === undefined ? null : (
                  <span className="rooster-panel__meta">
                    {resolveText(KEYS.refreshKeep, { version: String(version.current) })}
                  </span>
                )}
              </span>
            ) : canRefresh ? (
              <Button type="primary" onClick={onRefresh}>{resolveText(KEYS.refresh)}</Button>
            ) : null}
          </>
        )}
      </div>
    </header>
  )
}
