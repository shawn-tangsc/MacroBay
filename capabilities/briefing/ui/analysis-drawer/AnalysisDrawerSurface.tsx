import type { ReactNode, Ref } from 'react'
import { X } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'
import { drawerSlidePercent } from '../page/analysisDrawerDrag'

/** 分析抽屉的宽/窄形态（与页面布局的同一组字面量）。 */
export type AnalysisDrawerTier = 'side' | 'full'
/** 自绘层槽位：后开的那层拿 `above`。 */
export type AnalysisDrawerLayerSlot = 'above' | 'below'

/**
 * 窄档右缘那张抽屉（最新 AI 结论 + 重点舆情）：**只负责画**。
 *
 * 状态机在 `useAnalysisDrawerDrag`（拖动 / 吸附）与布局（开合、焦点、互斥），这里只把
 * 数据变成一棵树。抽出来的理由很具体：布局文件已经贴着 500 行，判据与呈现再挤在一起就没人敢动。
 *
 * 三条不写在别处的约束：
 * - **位移语义在 `drawerSlidePercent`**：合上 = 100%（在右缘外）、跟手 = 宽 − 位移、开着 = 0。
 *   这里只把它变成一条 CSS，别自己算正负——2026-11-24 真机就是 `translateX(-offset)` 让抽屉
 *   跑到看板左半边、右边漏一条。
 * - **两档都有遮罩**（用户 2026-11-27：所有侧边抽屉外面都要有遮罩）。并排档露出来的左半就是
 *   遮罩，**点它关闭**；整幅档 `width: 100%` 且 z 更高，压在自己那块遮罩上，点了也点不到——
 *   那条关闭路不存在，不是没接。X 与 Esc 两档照旧。
 * - 把手开着时 `inert`：焦点已经在关闭键上，别再 Tab 回一个被盖住的入口。
 * - **聊天框开着时把手整块不渲染**：它 z 比聊天框遮罩高、又竖直居中，聊天框没铺满时会在上沿
 *   露半截，成为第二个入口（2026-11-24 复核 A）。比降 z 干净。
 */
export function AnalysisDrawerSurface({ chatSheetOpen, children, closeRef, headerActions, draggable = false, dragging, edge, gripRef, layerSlot, newsHostRef, offset, onClose, onOpen, open, resolveText, settling, text, tier, width }: Readonly<{
  /** 底部聊天框开着：它是另一个面，把手这时不该在树上。 */
  chatSheetOpen: boolean
  /** 抽屉正文（两张卡由调用方构造）。 */
  children: ReactNode
  /**
   * 标题行右端的动作（关闭键左边）。
   *
   * 这里只放「进完整列表」那一颗：它原来自己占一整行，用户 2026-12-01 说不要那一行。
   */
  headerActions?: ReactNode
  closeRef: Ref<HTMLButtonElement>
  /** 正在跟手拖动：抽屉要看得见、且**不加过渡**。 */
  dragging: boolean
  /** 靠哪一边：只认 `MARKET_ANALYSIS_DRAWER.edge` 一处。 */
  edge: 'left' | 'right'
  gripRef: Ref<HTMLButtonElement>
  /** 这一层在这屏里的槽位：后开的那层拿 `above`（槽位与数字都在样式表一处，见 `sideLayerOrder.ts`）。 */
  layerSlot: AnalysisDrawerLayerSlot
  newsHostRef: (node: HTMLDivElement | null) => void
  /** 跟手位移（px），0 = 合上。 */
  offset: number
  onClose: () => void
  onOpen: () => void
  open: boolean
  /** 读屏名解析器（由布局注入）：`IconButton` 只收键，句子从文案表取。 */
  resolveText: (key: string) => string
  /** 松手后的 160ms 吸附/回弹：这时才挂过渡。 */
  settling: boolean
  text: Readonly<{ openAnalysisDrawer: string; analysisDrawerTitle: string }>
  /** 并排档（看板让位不了、仍可读）还是整幅档（模态）。 */
  tier: AnalysisDrawerTier
  /** 抽屉宽（并排 454、整幅页宽）：位移百分比按它算。 */
  width: number
  /**
   * 边缘把手是否可拖。并排覆盖档退休后（2026-12-11）恒为 false：
   * 把手只剩「点开」这一个作用，不再挂拖动热区（代码与判据保留待翻案）。
   */
  draggable?: boolean
}>): React.ReactElement {
  return <>
    {/* 边缘把手：视觉 4px、命中 22×128，竖直居中。整幅档没有热区，只能点它。
        聊天框开着时**整块不渲染**（见上面的第三条约束）：它露在聊天框上沿之上，是第二个入口。 */}
    {chatSheetOpen ? null : <button aria-label={text.openAnalysisDrawer} className="mi-agent-drawer__grip"
      data-drag-handle={draggable ? 'true' : undefined}
      data-edge={edge}
      data-layer={layerSlot}
      inert={open || chatSheetOpen}
      onClick={onOpen}
      ref={gripRef}
      type="button"><i /></button>}
    {/* 遮罩两档都有，`aria-hidden`：它只是「点外面关掉」的靶子，读屏没有可念的东西。
        并排档点得到（左半露着）；整幅档点不到（抽屉 100% 压在上面），关闭仍是 X 与 Esc。 */}
    {open
      ? <div aria-hidden="true" className="mi-agent-drawer__scrim" data-analysis-drawer-scrim data-layer={layerSlot} onClick={onClose} />
      : null}
    {/* `aria-modal` 只在**打开且整幅**时报：关着的抽屉不该在可达树里，报了就等于承诺「外面全被盖住」；
        并排档早已退休（2026-12-11），`tier === 'full'` 是单栏唯一形态。 */}
    <aside aria-labelledby="mi-analysis-drawer-title" aria-modal={open && tier === 'full' ? 'true' : undefined}
      className="mi-agent-drawer" data-edge={edge} data-layer={layerSlot}
      data-open={open}
      data-drag={dragging || settling ? 'true' : undefined}
      data-settling={settling ? 'true' : undefined}
      data-tier={tier}
      data-analysis-drawer
      role="dialog"
      /* 从右缘外滑进来：合上 = 100%、跟手 = 宽 − 位移、开着 = 0（语义在 `drawerSlidePercent`）。 */
      style={{ transform: `translateX(${drawerSlidePercent({ offset, width, edge, open })}%)` }}>
      <header className="mi-agent-drawer__head">
        <h2 id="mi-analysis-drawer-title">{text.analysisDrawerTitle}</h2>
        {headerActions === undefined ? null : <div className="mi-agent-drawer__head-actions">{headerActions}</div>}
        <IconButton ariaLabelKey="pages.intelligence.portal.calendarCard.closeAgent" icon={X} onSelect={onClose} ref={closeRef} resolveText={resolveText} size="md" />
      </header>
      <div className="mi-agent-drawer__body">
        {children}
        {/* 重点舆情：块由 workspace 构造（它拥有选中舆情那份状态），portal 到这里——不是复制一份。 */}
        <div className="mi-agent-drawer__news" data-analysis-news-host ref={newsHostRef} />
      </div>
    </aside>
  </>
}
