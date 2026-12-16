import { Button, Input } from 'antd'
import { RefreshCw, Search } from 'lucide-react'
import { useState } from 'react'

import { resolveJobTitle } from '@platform/jobs/runtime/jobTitle'
import type { AppLanguage } from '@platform/settings/schema/appSettings'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'

import { platformText } from '../../../i18n/platformText'
import { formatJobSchedule, formatJobTimestamp, resolveJobSourceName } from './scheduledJobFormat'
import { useResourceJobSchedules } from './useResourceJobSchedules'

/**
 * 设置 › 定时作业：只列 `@platform/jobs` 里用户可见的资源作业（只读投影），
 * 旧本地智能体的定时任务与投递策略不在此页。
 */
export function ScheduledJobsSettingsPage({ language }: { language: AppLanguage }): React.ReactElement {
  const labels = platformText[language].taskAutomation
  const controller = useResourceJobSchedules({ language })
  const timeZone = useShellTimeZone()
  const [query, setQuery] = useState('')

  const needle = query.trim().toLowerCase()
  const filtered = needle === ''
    ? controller.items
    : controller.items.filter((job) => resolveJobTitle(job.title, job.titleParams, language).toLowerCase().includes(needle))

  return (
    <section className="settings-workspace task-automation-settings">
      <header className="task-automation-page-header">
        <div>
          <strong>{labels.title}</strong>
          <span>{labels.subtitle}</span>
        </div>
        <Button
          size="small"
          icon={<RefreshCw size={14} aria-hidden="true" />}
          onClick={() => void controller.reload()}
        >
          {labels.refresh}
        </Button>
      </header>
      <section className="task-automation-block" aria-busy={controller.loading}>
        {controller.loading ? (
          <StateView state="loading" />
        ) : controller.error ? (
          <div className="task-automation-block-body">
            <StateView
              state="error"
              reasonCode="unreadable"
              size="md"
              action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: () => void controller.reload() }}
            />
          </div>
        ) : controller.items.length === 0 ? (
          <div className="task-automation-block-body">
            <StateView state="empty" reasonCode="not-yet" size="md" />
            <p className="task-automation-note">{labels.resourceEmptyBody}</p>
          </div>
        ) : (
          <>
            <div className="task-automation-filters">
              <Input
                size="small"
                allowClear
                className="task-automation-search"
                prefix={<Search size={13} aria-hidden="true" />}
                placeholder={labels.searchTasks}
                aria-label={labels.searchTasks}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              <span className="task-automation-count task-automation-mono">
                {labels.resourceCount(controller.items.length, filtered.length)}
              </span>
            </div>
            {filtered.length === 0 ? (
              <div className="task-automation-block-body">
                <StateView
                  state="empty"
                  reasonCode="filtered-out"
                  size="md"
                  action={{ labelKey: STATE_VIEW_ACTION_KEYS.clear_filter, onSelect: () => setQuery('') }}
                />
              </div>
            ) : (
              <table className="task-automation-table">
                <thead>
                  <tr>
                    <th>{labels.columns.name}</th>
                    <th>{labels.columns.source}</th>
                    <th>{labels.columns.schedule}</th>
                    <th>{labels.columns.nextRun}</th>
                    <th>{labels.columns.lastRun}</th>
                    <th>{labels.columns.lastResult}</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((job) => {
                    const jobTitle = resolveJobTitle(job.title, job.titleParams, language)
                    return (
                      <tr key={job.id} className="task-automation-row">
                        <td title={jobTitle}><span className="task-automation-name">{jobTitle}</span></td>
                        <td>{resolveJobSourceName(controller.productNames, job.productId, labels.product)}</td>
                        <td className="task-automation-mono">{formatJobSchedule(job.trigger, labels.schedule)}</td>
                        <td className="task-automation-mono">
                          {formatJobTimestamp(job.nextRunAt, language, timeZone) ?? labels.emptyValue}
                        </td>
                        <td className="task-automation-mono">
                          {formatJobTimestamp(job.lastRunAt, language, timeZone) ?? labels.emptyValue}
                        </td>
                        <td>{labels.outcome[job.lastOutcome]}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </>
        )}
      </section>
    </section>
  )
}
