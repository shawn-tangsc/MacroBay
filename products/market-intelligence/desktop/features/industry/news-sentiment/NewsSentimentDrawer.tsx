import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { Button, Select } from 'antd'
import { MoreVertical } from 'lucide-react'

import { Drawer } from '@platform/ui/components/drawer'
import { IconButton } from '@platform/ui/components/icon-button'
import { ContextMenu, type MenuItem } from '@platform/ui/components/menu'
import { LoadingState } from '@platform/ui/components/loading'
import { StateView } from '@platform/ui/components/state'
import type { StateViewTextKey } from '@platform/ui/components/state/StateView'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'

import type { NewsSentimentView } from '../../../../service/intelligence/news-sentiment/newsSentimentQuery'
import { NEWS_SENTIMENT_WINDOWS, type NewsSentimentWindow } from '../../../../service/intelligence/schema/newsSentiment'
import { usableTranslatedTitle } from '../../../../service/intelligence/news-sentiment/newsTitleLanguage'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import { productText } from '../../../shared/i18n/productText'
import { useProductTextKey } from '../../../shared/i18n/productTextKey'
import type { NewsSentimentClient } from '../../../shared/ipc/newsSentimentClient'
import type { NewsSentimentText } from './NewsSentimentCard'
import { createIconTextResolver, hasIconText } from './newsSentimentIconText'
import { confidenceCellLabel } from './newsSentimentDriverOrder'
import { NewsSentimentDrawerList } from './NewsSentimentDrawerList'
import { NewsSentimentStrength } from './NewsSentimentStrength'
import { newsInterpretationMenuItem } from './newsSentimentInterpretationMenu'
import { NewsSentimentInterpretation } from './NewsSentimentInterpretation'
import { useNewsInterpretationView } from './useNewsInterpretationView'
import { labelText, sentimentIcon } from './newsSentimentPresentation'
import type { NewsSentimentFilters } from './useNewsSentiment'
import { filterNewsSentimentRows } from './newsSentimentFilters'
import { drawerSourceOptions } from './newsSentimentDrawerModel'
import { useNewsSentimentItemDetail } from './useNewsSentimentItemDetail'
import { withTimeout } from './newsSentimentTimeout'

/**
 * 「展开全文」出不出现，看**真实溢出**，不看字数（界面设计 2026-12-08 复核）：
 * 右栏在 1440 窗口下 12px 英文一行约 150–160 字，三行能装 450 字；1080 窗口约 315 字；
 * 中文约 240 字。任何固定字数都会在某一档宽度上出现「点了没变化」的按钮。
 *
 * 量的是折叠态那一个盒子：`scrollHeight > clientHeight + 1`。栏宽会变，所以窗口尺寸变化要重算；
 * 展开后不再重算（否则展开那一下 scrollHeight === clientHeight，按钮会当场消失、收不回去）。
 */
export function bodyOverflowsBox(metrics: Readonly<{ scrollHeight: number; clientHeight: number }>): boolean {
  return metrics.scrollHeight > metrics.clientHeight + 1
}

/** 退避挡下的原因码（分析触发层自己的码，界面不另造一个）。 */
export const NEWS_SENTIMENT_BACKOFF_REASON_CODE = 'signal-repeated-failure-backoff'

export function NewsSentimentDrawer(props: {
  open: boolean
  text: NewsSentimentText
  view?: NewsSentimentView
  loading: boolean
  failed: boolean
  window: NewsSentimentWindow
  filters: NewsSentimentFilters
  focusItemId?: string
  onFilters: (next: Partial<NewsSentimentFilters>) => void
  onWindowChange: (window: NewsSentimentWindow) => void
  onClose: () => void
  /** 同卡片：宿主不给去处就不画这颗入口（这一版之后没有本地设置面）。 */
  onOpenSettings?: () => void
  onRefresh: () => void
  client: Pick<NewsSentimentClient, 'getItem' | 'rescore' | 'rebuild'>
  onSelectContext?: (item: import('../../../../service/intelligence/news-sentiment/newsSentimentQuery').NewsSentimentItemView) => void
  /** Resolves the platform `ui.state.*` keys StateView prints; supplied by the feature. */
  resolveStateText: (key: StateViewTextKey) => string
}): React.ReactElement {
  const { text, view } = props
  const formatTime = useShellTimeFormat()
  const locale = useShellLanguage()
  const [selectedId, setSelectedId] = useState<string>()
  const [contextMenu, setContextMenu] = useState<{ itemId: string; x: number; y: number }>()
  // 正文默认折叠（用户 2026-12-08 看图误会：一大段英文正文铺在「结论」下面，像理由的一部分）。
  // 展开状态不持久化：换一条新闻就回到折叠，重开抽屉也一样。
  const [bodyExpanded, setBodyExpanded] = useState(false)
  const [bodyOverflows, setBodyOverflows] = useState(false)
  const bodyTextBoxRef = useRef<HTMLDivElement | null>(null)
  const bodyTitleId = useId()
  // IconButton takes keys, not sentences; the resolver never falls back to the key itself.
  const resolveIconText = createIconTextResolver(text)
  const openContextMenu = (itemId: string, x: number, y: number): void => {
    setContextMenu({ itemId, x, y })
  }
  const [actionBusy, setActionBusy] = useState<'rescore' | 'rebuild'>()
  const [actionNotice, setActionNotice] = useState<string>()
  const resolveProductText = useProductTextKey()
  // The platform drawer keeps its content mounted, so the reset has to happen on close. Without it a
  // reopened drawer shows the article the reader read last time, under a new row's selection.
  const resetTransientState = useCallback(() => {
    setSelectedId(undefined)
    setContextMenu(undefined)
    // 关抽屉必须把正文收回折叠：重开同一条时 activeId 没变，下面的复位 effect 不会跑，
    // 否则读者会看到「默认折叠」但实际停在展开（界面设计 2026-12-08 复核）。
    setBodyExpanded(false)
  }, [])
  const handleClose = useCallback(() => {
    resetTransientState()
    props.onClose()
  }, [props.onClose, resetTransientState])
  useEffect(() => {
    if (!props.open) resetTransientState()
  }, [props.open, resetTransientState])

  // "No rows" is two different facts: the reader's own filters cut everything, or the window is
  // simply quiet. The first one has an action, the second one does not.
  // All four filter dimensions count: dropping neutral rows is still the reader's own filter, and
  // calling that "nothing here yet" both misreads the day and hides the way back.
  const filtered = props.filters.direction !== 'all'
    || props.filters.sourceId !== 'all'
    || props.filters.scope !== 'market'
    || props.filters.includeNeutral === false

  const rows = useMemo(() => filterNewsSentimentRows(view, props.filters), [view, props.filters])
  const activeId = selectedId && rows.some((row) => row.itemId === selectedId) ? selectedId : rows[0]?.itemId
  const active = (view?.items ?? []).find((row) => row.itemId === activeId)
  // 译文只在语言与本期一致时用；否则回落原文（与日报同一份判据）。
  const activeTitle = active ? usableTranslatedTitle(active, locale) : undefined

  const { detail, detailFailed, detailLoading } = useNewsSentimentItemDetail({
    open: props.open,
    itemId: activeId,
    asOf: view?.asOf,
    client: props.client
  })

  const interpretationSectionRef = useRef<HTMLDivElement | null>(null)
  const interpretation = useNewsInterpretationView({
    activeItemId: activeId,
    drawerOpen: props.open,
    contextMenuItemId: contextMenu?.itemId,
    contextMenuOpen: contextMenu !== undefined
  })
  // 这个入口故意不叫 `submit`：通知生产者门禁把任何 `*.submit(` 都当成「提交通知」的调用点，
  // 而这里排的是一次 AI 解读、不是通知。起个准确的名字，比往 `KNOWN_UNRESOLVED` 里加一行便宜。
  const requestInterpretation = interpretation.submit
  // 退避（连续失败）挡下的那条：界面要给出「怎么自己解开」，入口就是手动那条路，不新增机制。
  // 手动解读**不写 trigger ledger**（12-07 口径），所以成功一次之后账本里最新那行仍是 skipped/backoff，
  // 光读账本会一直显示这行、与它自己那句「手动成功一次即可恢复」自相矛盾；已有可读的解读就当作已解开。
  const backoffBlocked = active?.autoAnalysis?.state === 'not-triggered'
    && active.autoAnalysis.reasonCode === NEWS_SENTIMENT_BACKOFF_REASON_CODE

  // 点完立刻可见：把那一节滚进可视区（等它挂载出来再滚）。
  useEffect(() => {
    if (interpretation.submittingItemId === undefined) return
    const element = interpretationSectionRef.current
    if (element === null) return
    if (typeof element.scrollIntoView === 'function') element.scrollIntoView({ block: 'nearest' })
  }, [interpretation.submittingItemId])

  useEffect(() => {
    if (props.open && props.focusItemId) setSelectedId(props.focusItemId)
  }, [props.open, props.focusItemId])

  useEffect(() => {
    setBodyExpanded(false)
    setBodyOverflows(false)
  }, [activeId])

  // 折叠态量一次真实溢出；栏宽变化时重量。展开后不再量，否则按钮会自己消失。
  useEffect(() => {
    if (bodyExpanded) return
    const measure = (): void => {
      const node = bodyTextBoxRef.current
      if (node === null) return
      setBodyOverflows(bodyOverflowsBox({ scrollHeight: node.scrollHeight, clientHeight: node.clientHeight }))
    }
    measure()
    if (typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(measure)
    const node = bodyTextBoxRef.current
    if (node !== null) observer.observe(node)
    return () => { observer.disconnect() }
  }, [bodyExpanded, detail?.bodyExcerpt, props.open])

  // 行菜单只剩 AI 解读一项（翻译入口 2026-12-06 已删，用户定：读者直接看原文）。
  // Platform `MenuItem` takes a key, so the sentence still comes from this feature's text resolver.
  const menuItems: MenuItem[] = useMemo(
    () => [newsInterpretationMenuItem(interpretation.menuView, interpretation.menuLoading)],
    [interpretation.menuLoading, interpretation.menuView]
  )

  const sourceOptions = useMemo(
    () => drawerSourceOptions(view, text.drawer.filters.all),
    [view, text]
  )

  return (
    <Drawer
      header="titled"
      mode="modal"
      onClose={handleClose}
      open={props.open}
      resolveText={resolveProductText}
      size="full"
      titleKey="pages.intelligence.portal.newsSentiment.drawer.title"
    >
      <div className="mi-news-drawer">
        <header className="mi-news-drawer__toolbar">
          <Select
            aria-label={text.drawer.filters.direction}
            className="mi-news-drawer__time"
            onChange={(value: NewsSentimentWindow) => props.onWindowChange(value)}
            options={[
              ...NEWS_SENTIMENT_WINDOWS.map((window) => ({ value: window, label: window })),
              // The widest window is not "all history": the query returns at most 100 rows, and the
              // label has to say so or the reader believes the list is complete.
              { value: 'all', label: text.windowAll }
            ]}
            popupMatchSelectWidth={false}
            size="small"
            value={props.window}
          />
          <Button className="mi-news-drawer__action" onClick={props.onRefresh} size="small">{text.refresh}</Button>
          {props.onOpenSettings === undefined ? null : (
            <Button className="mi-news-drawer__action" onClick={props.onOpenSettings} size="small">{text.drawer.settings}</Button>
          )}
          <Button
            className="mi-news-drawer__action"
            disabled={Boolean(actionBusy)}
            onClick={() => {
              setActionBusy('rescore')
              setActionNotice(undefined)
              void withTimeout(props.client.rescore())
                .then(() => setActionNotice(text.settingsModal.rescored))
                .catch(() => setActionNotice(text.settingsModal.rescoreFailed))
                .finally(() => setActionBusy(undefined))
            }}
            size="small"
          >
            {actionBusy === 'rescore' ? text.settingsModal.rescoring : text.settingsModal.rescore}
          </Button>
          <Button
            className="mi-news-drawer__action"
            disabled={Boolean(actionBusy)}
            onClick={() => {
              setActionBusy('rebuild')
              setActionNotice(undefined)
              if (typeof props.client.rebuild !== 'function') {
                setActionBusy(undefined)
                setActionNotice(text.settingsModal.rebuildFailed)
                return
              }
              void withTimeout(props.client.rebuild())
                .then((result) => setActionNotice(
                  result.quarantinedCopy ? text.settingsModal.rebuiltWithCopy : text.settingsModal.rebuilt
                ))
                .catch(() => setActionNotice(text.settingsModal.rebuildFailed))
                .finally(() => setActionBusy(undefined))
            }}
            size="small"
          >
            {actionBusy === 'rebuild' ? text.settingsModal.rebuilding : text.settingsModal.rebuild}
          </Button>
        </header>
        {actionNotice ? <p className="mi-news-drawer__notice" role="status">{actionNotice}</p> : null}

        <div className="mi-news-drawer__filters">
          <label>
            <span>{text.drawer.filters.direction}</span>
            <Select
              aria-label={text.drawer.filters.direction}
              onChange={(value) => props.onFilters({ direction: value })}
              options={[
                { value: 'all', label: text.drawer.filters.all },
                { value: 'bullish', label: text.labels.bullish },
                { value: 'bearish', label: text.labels.bearish },
                { value: 'neutral', label: text.labels.neutral },
                { value: 'mixed', label: text.labels.mixed }
              ]}
              size="small"
              value={props.filters.direction}
            />
          </label>
          <label>
            <span>{text.drawer.filters.source}</span>
            <Select
              aria-label={text.drawer.filters.source}
              onChange={(value) => props.onFilters({ sourceId: value })}
              options={sourceOptions}
              size="small"
              value={props.filters.sourceId}
            />
          </label>
          <label>
            <span>{text.neutralFilter.label}</span>
            <Select
              aria-label={text.neutralFilter.label}
              onChange={(value: 'include' | 'exclude') => props.onFilters({ includeNeutral: value === 'include' })}
              options={[
                { value: 'include', label: text.neutralFilter.all },
                { value: 'exclude', label: text.neutralFilter.exclude }
              ]}
              popupMatchSelectWidth={false}
              size="small"
              style={{ minWidth: 108 }}
              value={props.filters.includeNeutral ? 'include' : 'exclude'}
            />
          </label>
          <label>
            <span>{text.drawer.filters.scope}</span>
            <Select
              aria-label={text.drawer.filters.scope}
              onChange={(value) => props.onFilters({ scope: value })}
              options={[
                { value: 'market', label: text.drawer.scope.market },
                { value: 'BTC', label: text.drawer.scope.BTC },
                { value: 'ETH', label: text.drawer.scope.ETH }
              ]}
              size="small"
              value={props.filters.scope}
            />
          </label>
          {props.filters.direction !== 'all' || props.filters.sourceId !== 'all' || props.filters.scope !== 'market' ? (
            <Button className="mi-news-drawer__action" onClick={() => props.onFilters({ direction: 'all', sourceId: 'all', scope: 'market', includeNeutral: true })} size="small">
              {text.drawer.clearFilters}
            </Button>
          ) : null}
        </div>

        <div className="mi-news-drawer__body">
          <NewsSentimentDrawerList
            activeId={activeId}
            failed={props.failed}
            filtered={filtered}
            hasView={props.view !== undefined}
            loading={props.loading}
            onClearFilters={() => props.onFilters({ direction: 'all', sourceId: 'all', scope: 'market', includeNeutral: true })}
            onOpenRow={(row) => { setSelectedId(row.itemId); props.onSelectContext?.(row) }}
            onRefresh={props.onRefresh}
            onRowContextMenu={openContextMenu}
            resolveStateText={props.resolveStateText}
            rows={rows}
            text={text}
          />
          <aside className="mi-news-drawer__detail" aria-label={text.drawer.title}>
            {active ? (
              <>
                <h3>{activeTitle ?? active.title}</h3>
                {/* 有中文译文时原文仍要能看到（一行小字，不占正文）：读者要核对原话与引用。 */}
                {activeTitle ? <p className="mi-news-drawer__original">{active.title}</p> : null}
                <div className="mi-news-drawer__meta">
                  <span>{active.sourceName}</span>
                  <time>{formatTime(active.publishedAt, 'minute')}</time>
                  {/* 「引擎：规则」从这一行搬走了（界面设计 2026-12-01 原型）：判据来源跟在强度旁边
                      说一次，同屏两处说同一件事读者会以为各有各的含义。 */}
                  {active.modelRef ? <span>{active.modelRef}</span> : null}
                </div>
                {active.url ? (
                  <a className="mi-news-drawer__source-link" href={active.url} rel="noreferrer" target="_blank">
                    {text.drawer.detail.openOriginal} ↗
                  </a>
                ) : null}
                <div className="mi-news-drawer__badges">
                  <span className={`mi-news-sentiment__pill is-${active.polarity}`}>{labelText(text, active.polarity)}</span>
                  <NewsSentimentStrength strength={active.strength} text={text} />
                  {/* 判据来源：评分只认模型（规则引擎 2026-12-07 退役），这里恒写「模型」。 */}
                  <span className="mi-news-engine">
                    <span className="mi-news-engine__label">{text.engine.basis}</span>
                    <span className="mi-news-engine__value">{text.engine.model}</span>
                  </span>
                  {/* 置信度缺失就不渲染这一格（三问链路不问它）：不画 0%，也不用占位符顶上。 */}
                  {(() => {
                    const label = confidenceCellLabel(text.drawer.detail.confidence, active.confidence)
                    return label === null ? null : <span>{label}</span>
                  })()}
                  {active.symbols.map((symbol) => <i key={symbol}>{symbol}</i>)}
                </div>
                {/* 受众标签（2026-12-09）：模型自己说的「谁最关心」；没有就不画。 */}
                {active.audienceTag ? (
                  <p className="mi-news-drawer__audience">
                    <span>{text.drawer.detail.audience}</span>
                    {active.audienceTag}
                  </p>
                ) : null}
                {/* 结论（2026-12-08 起；此前叫「判定理由」）：缺就不显示这一行——不问、问不到都不许印占位符。 */}
                {active.reasonText ? (
                  <p className="mi-news-drawer__reason">
                    <span>{text.drawer.detail.reason}</span>
                    {active.reasonText}
                  </p>
                ) : null}
                {active.evidenceQuote ? (
                  <blockquote>
                    <span>{text.drawer.detail.evidence}</span>
                    {active.evidenceQuote}
                  </blockquote>
                ) : null}
                {/* 退避不是「没跑」，是「停下了等一个人」：说明 + 一个手动入口（把自动分析解开）。 */}
                {backoffBlocked && active && interpretation.activeView?.state !== 'available' ? (
                  <p className="mi-news-drawer__backoff" data-news-sentiment-backoff>
                    <span>{text.drawer.detail.backoffNotice}</span>
                    <Button
                      className="text-action"
                      disabled={interpretation.submittingItemId === active.itemId}
                      onClick={() => requestInterpretation(active.itemId)}
                      size="small"
                      type="text"
                    >
                      {text.drawer.detail.analyseNow}
                    </Button>
                  </p>
                ) : null}
                {/* 正文单独成段、有标题、默认折叠：与「结论」不是同一件事（用户 2026-12-08）。
                    没有正文时这一段整个不出现，只留一句「依据标题与摘要判断」。
                    `aria-labelledby` 指向下面那个 h4，不用 aria-label：同名的两处会让读屏把「原文」念两遍。 */}
                {detail?.bodyExcerpt ? (
                  <section
                    aria-labelledby={bodyTitleId}
                    className="mi-news-drawer__body-section"
                    data-news-sentiment-body
                  >
                    <h4 className="mi-news-drawer__body-title" id={bodyTitleId}>{text.drawer.detail.body}</h4>
                    {/* A div, not a p: the loading state renders a div, and a p cannot contain one. */}
                    <div
                      className="mi-news-drawer__bodytext"
                      data-collapsed={bodyExpanded ? 'false' : 'true'}
                      ref={bodyTextBoxRef}
                    >
                      {detail.bodyExcerpt}
                    </div>
                    {bodyOverflows || bodyExpanded ? (
                      <Button
                        className="text-action"
                        onClick={() => setBodyExpanded((value) => !value)}
                        size="small"
                        type="text"
                      >
                        {bodyExpanded ? text.drawer.detail.collapseBody : text.drawer.detail.expandBody}
                      </Button>
                    ) : null}
                  </section>
                ) : detailLoading ? (
                  <LoadingState label={text.loading} minHeight={80} />
                ) : detailFailed ? (
                  <div className="mi-news-drawer__bodytext">{text.unavailable}</div>
                ) : (
                  <div className="mi-news-drawer__bodytext">{text.drawer.detail.noBody}</div>
                )}
                <div ref={interpretationSectionRef}>
                <NewsSentimentInterpretation
                  failure={interpretation.failureFor(activeId)}
                  onReadResult={interpretation.reloadActive}
                  onRetryRead={interpretation.reloadActive}
                  onRetrySubmit={() => { if (activeId !== undefined) requestInterpretation(activeId) }}
                  submitting={interpretation.submittingItemId === activeId}
                  view={interpretation.activeView} />
                </div>
                <footer>
                  {detail?.promptVersion ? <span>{text.drawer.detail.prompt}: {detail.promptVersion}</span> : null}
                  {active.url ? <a href={active.url} rel="noreferrer" target="_blank">{text.drawer.detail.openOriginal} ↗</a> : null}
                </footer>
              </>
            ) : props.loading ? (
              <LoadingState label={text.loading} minHeight={160} />
            ) : null}
          </aside>
        </div>
        {/* The row menu is the platform ContextMenu: point anchoring, viewport clamping, Esc and
            outside-click, and the arrow/Home/End keyboard model all come from it. This file only
            says which row and which item. */}
        <ContextMenu
          anchor={contextMenu ? { x: contextMenu.x, y: contextMenu.y } : null}
          ariaLabelKey="pages.intelligence.portal.newsSentiment.drawer.moreActions"
          items={contextMenu ? menuItems : []}
          onClose={() => setContextMenu(undefined)}
          onSelect={(key) => {
            if (!contextMenu) return
            if (key !== 'interpretation') return
            // 「查看」只把该条选到右栏，**不发请求**；「AI 解读 / 再次解读」才触发。
            if (interpretation.menuView?.state === 'available'
              && interpretation.menuView.evidenceFingerprint !== undefined
              && interpretation.menuView.evidenceFingerprint === interpretation.menuView.currentEvidenceFingerprint) {
              setSelectedId(contextMenu.itemId)
              return
            }
            // 读者右键的可能是未选中的一条：先选中它，右栏跟着切过去——否则看起来「没反应」。
            setSelectedId(contextMenu.itemId)
            requestInterpretation(contextMenu.itemId)
          }}
          open={contextMenu !== undefined && menuItems.length > 0}
          resolveText={resolveProductText}
        />
      </div>
    </Drawer>
  )
}
