import type { ReactElement } from 'react'

import { Button } from 'antd'

import { newsroomKey, type NewsroomResolveText } from './newsroomModel'

/** 已有数据后的静默刷新失败：块内容顶部一行「没读到最新…」+ 重试（不替换列表、不置 loading）。 */
export function RefreshStaleLine(props: Readonly<{
  resolveText: NewsroomResolveText
  onRetry: () => void
}>): ReactElement {
  const { resolveText: t, onRetry } = props
  return (
    <div className="refresh-stale" role="status">
      <span>{t(newsroomKey('refresh.stale'))}</span>
      <Button type="text" size="small" className="text-action" onClick={onRetry}>
        {t(newsroomKey('action.retry'))}
      </Button>
    </div>
  )
}
