import { useState } from 'react'
import { Button, Select } from 'antd'

import { NEWS_SENTIMENT_WINDOWS, type NewsSentimentWindow } from '../../schema/newsSentiment'
import type { NewsSentimentClientPort } from '../../contracts/newsSentimentUiContracts'
import { withTimeout } from './newsSentimentTimeout'
import { useNewsSentimentUi } from './runtime'

const BASE = 'pages.intelligence.portal.newsSentiment'

/**
 * 抽屉动作条：时间窗、刷新、设置、重评、重建。
 *
 * 它留在三视图切换之外：这些动作对整个抽屉成立（重评/重建重算判定，刷新重读），界面设计
 * 2026-12-10 的原型定的是「切视图只换内容区，刷新/设置不动」。真正只对「舆情」视图生效的是
 * 正文里那排四维筛选——切走时整行不渲染，不归这条工具栏管。
 *
 * 重评/重建的忙碌态与结果句归工具栏自己：正文不需要知道按钮按到哪一步，也不需要把两个状态
 * 往下传。按钮在忙碌时同批禁用，避免重评没回来又按重建。
 */
export function NewsSentimentDrawerToolbar(props: {
  window: NewsSentimentWindow
  onWindowChange: (window: NewsSentimentWindow) => void
  onRefresh: () => void
  onOpenSettings?: () => void
  client: Pick<NewsSentimentClientPort, 'rescore' | 'rebuild'>
}): React.ReactElement {
  const { text } = useNewsSentimentUi()
  const [actionBusy, setActionBusy] = useState<'rescore' | 'rebuild'>()
  const [actionNotice, setActionNotice] = useState<string>()
  return (
    <>
      <header className="mi-news-drawer__toolbar">
        <Select
          aria-label={text(`${BASE}.drawer.filters.direction`)}
          className="mi-news-drawer__time"
          onChange={(value: NewsSentimentWindow) => props.onWindowChange(value)}
          options={[
            ...NEWS_SENTIMENT_WINDOWS.map((window) => ({ value: window, label: window })),
            // The widest window is not "all history": the query returns at most 100 rows, and the
            // label has to say so or the reader believes the list is complete.
            { value: 'all', label: text(`${BASE}.windowAll`) }
          ]}
          popupMatchSelectWidth={false}
          size="small"
          value={props.window}
        />
        <Button className="mi-news-drawer__action" onClick={props.onRefresh} size="small">{text(`${BASE}.refresh`)}</Button>
        {props.onOpenSettings === undefined ? null : (
          <Button className="mi-news-drawer__action" onClick={props.onOpenSettings} size="small">{text(`${BASE}.drawer.settings`)}</Button>
        )}
        <Button
          className="mi-news-drawer__action"
          disabled={Boolean(actionBusy)}
          onClick={() => {
            setActionBusy('rescore')
            setActionNotice(undefined)
            void withTimeout(props.client.rescore())
              .then(() => setActionNotice(text(`${BASE}.settingsModal.rescored`)))
              .catch(() => setActionNotice(text(`${BASE}.settingsModal.rescoreFailed`)))
              .finally(() => setActionBusy(undefined))
          }}
          size="small"
        >
          {actionBusy === 'rescore' ? text(`${BASE}.settingsModal.rescoring`) : text(`${BASE}.settingsModal.rescore`)}
        </Button>
        <Button
          className="mi-news-drawer__action"
          disabled={Boolean(actionBusy)}
          onClick={() => {
            setActionBusy('rebuild')
            setActionNotice(undefined)
            if (typeof props.client.rebuild !== 'function') {
              setActionBusy(undefined)
              setActionNotice(text(`${BASE}.settingsModal.rebuildFailed`))
              return
            }
            void withTimeout(props.client.rebuild())
              .then((result) => setActionNotice(
                result.quarantinedCopy ? text(`${BASE}.settingsModal.rebuiltWithCopy`) : text(`${BASE}.settingsModal.rebuilt`)
              ))
              .catch(() => setActionNotice(text(`${BASE}.settingsModal.rebuildFailed`)))
              .finally(() => setActionBusy(undefined))
          }}
          size="small"
        >
          {actionBusy === 'rebuild' ? text(`${BASE}.settingsModal.rebuilding`) : text(`${BASE}.settingsModal.rebuild`)}
        </Button>
      </header>
      {actionNotice ? <p className="mi-news-drawer__notice" role="status">{actionNotice}</p> : null}
    </>
  )
}
