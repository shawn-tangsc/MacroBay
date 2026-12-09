import { useCallback, useEffect, useRef } from 'react'

import { X } from 'lucide-react'

import { DRAWER_CLOSE_KEY, useDrawerText } from '@platform/ui/components/drawer'
import { createPortal } from 'react-dom'

import { IconButton } from '@platform/ui/components/icon-button'

/**
 * 同时打开的侧抽屉，后挂载的在上。Escape 只关最上面那层（用户 2026-11-20：政策抽屉要叠在
 * 日历抽屉上，一次 Esc 不许把两层都关掉）。平台 modal Drawer 自己处理 Esc，且焦点在它的
 * 另一棵 portal 树里，不会走到这里。
 */
const escapeStack: { close: () => void }[] = []

/**
 * The product's one side drawer.
 *
 * Every product drawer uses this shell: same width, same left edge, same slide, same close
 * affordances (button and Escape). A drawer built as its own `position: fixed` panel drifts from the
 * others and, worse, its header can land under the window's drag band where clicks never reach the
 * close button.
 *
 * **Two tiers, one deliberate difference**（用户 2026-11-27：所有侧边抽屉都要有遮罩；同日又裁
 * 利率路径那一档保留例外）：
 * - `inline`（默认，分析详情这类「盖半个容器」的层）：**有遮罩**——读 `var(--scrim)`（与平台 modal
 *   同一个 45%）、点遮罩关闭、遮罩在时容器里其余内容 `inert`（指针 + Tab + 读屏都进不去）。
 *   Esc 与关闭键照旧。**没有 `aria-modal`**（界面设计 2026-11-27）：遮罩只盖容器，容器外的外壳
 *   导航照旧能点，写「其余内容不可用」是过度承诺；而且它挂在 `role="complementary"` 上，这个属性
 *   只对 `dialog` / `alertdialog` 有语义，写在这里等于没写。划界由 `inert` 表达，够了。
 * - `overlay`（利率路径，叠在另一只抽屉上的第二层）：**没有遮罩**，也**不是漏做**。用户 2026-11-20
 *   的原话是「别把下面那层盖暗」——下面那层是他自己刚打开的，再压一次暗像换了页；2026-11-27 再次
 *   裁定「保留例外，不加」。所以两档不一样是**口子**，不是待办：谁要「统一」，先改这条裁定。
 */
export function MiSideDrawer({ title, meta, headerSlot, actions, footer, placement = 'left', widthPx, closeLabel, onClose, returnFocusTo, escYields = false, layer = 'inline', children }: Readonly<{
  title: string
  /**
   * 自定义页头内容（可选）：给了就用它替掉「标题 + meta」那一块，右上角控件与关闭键照旧。
   * 驾驶舱页头要放头像与大字（2026-12-09），而壳的 title 只收字符串。
   */
  headerSlot?: React.ReactNode
  /** Header controls between the title and the close button (a link out, a mode switch). */
  actions?: React.ReactNode
  /** A quiet strip under the body: attribution, counts, the licence line. */
  footer?: React.ReactNode
  /** Which screen edge it slides from. Left is the workspace's reading drawer; right is a report. */
  placement?: 'left' | 'right'
  /** A second line under the title: the time, the state, the meeting. */
  meta?: React.ReactNode
  /**
   * @deprecated 关闭键的读屏名归组件（平台 `ui.drawer.close`）。本属性仅为两个调用点的迁移保留：
   * 删掉它要同时改 `PolicyPathDrawer` 与 `AnalysisDetailDrawer`，那两处不在本批范围。
   */
  closeLabel?: string
  onClose: () => void
  /** 关闭后焦点回到哪里（触发这颗抽屉的按钮）；不传就维持原行为。 */
  returnFocusTo?: HTMLElement | null
  /**
   * 让出 Esc（默认 false）：为真时这一层**不进 Esc 队位、也不挂监听**，按键落到压在它上面的那层。
   *
   * 给「屏幕上在下、挂载却在前」的那一层用——同一屏两层按「后开在上」排视觉，队位却按挂载先后排；
   * 上层一开就会让下层重渲染（`onClose` 是新身份）并重新登记，下层因此被顶回队尾，一次 Esc 反而
   * 关掉下面那层。谁在上由调用点算（`detailSlot === 'below' && 上层开着`），壳不猜 DOM。
   */
  escYields?: boolean
  /**
   * `overlay` = 挂到 body、用 `--layer-modal-top` 叠在平台 modal 之上，**不加遮罩、不设焦点陷阱**
   * （用户 2026-11-20：下面那层是自己刚打开的，盖暗它像换了页）。默认 `inline` 保持原行为。
   * 只有确实要「叠在另一层上」的调用点才开，别当默认。
   */
  layer?: 'inline' | 'overlay'
  /**
   * 这一层自己的宽度（px）。默认沿用壳里的 520——宽窄是**实例**的事，不是壳的事：
   * 驾驶舱要 800（技术文档第三版 §4.2），其它抽屉不该跟着变宽。
   */
  widthPx?: number
  children: React.ReactNode
}>): React.ReactElement {
  useEffect(() => {
    if (escYields) return
    const entry = { close: onClose }
    escapeStack.push(entry)
    const onKeyDown = (event: KeyboardEvent) => {
      // 不是最上层就让路：下层抽屉等上层卸载后才接棒，第二下 Esc 才轮到它。
      if (event.key !== 'Escape' || escapeStack[escapeStack.length - 1] !== entry) return
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      const index = escapeStack.indexOf(entry)
      if (index >= 0) escapeStack.splice(index, 1)
    }
  }, [escYields, onClose])

  // 焦点回位与 `inert` 的撤销**必须在同一次 clean 里按顺序做**——分成两个 effect 时，React 按声明
  // 顺序执行清理，谁先声明谁先跑，改一次顺序就悄悄坏一次（见下面那个 effect 的注释）。
  const returnFocusRef = useRef<HTMLElement | null>(returnFocusTo ?? null)
  useEffect(() => { returnFocusRef.current = returnFocusTo ?? null }, [returnFocusTo])

  /**
   * `inline` 档的遮罩在 = 这一层模态：容器里除「遮罩 + 面板」外的兄弟节点在它开着时 `inert`。
   * 从壳里做而不是要求调用点自己做——多一个调用点就多漏一次（`MarketAnalysisDashboardLayout:387`
   * 就只覆盖了整幅档）。`overlay` 档不动：它是叠在另一层上的第二层，见组件注释里的裁定。
   *
   * **关闭顺序（Chief 2026-11-27）**：先撤 `inert`，再把焦点还给触发元素——而且**在同一次 clean 里**。
   * 触发元素通常就在被 `inert` 的那棵子树里，focus 落在还 `inert` 的子树上是**空操作**，读者关掉
   * 抽屉后焦点会掉回 body（键盘读者从头走）。简报线 2026-11-27 的真机实验就是这一条：光把
   * `returnFocusTo` 传进来仍然回不去，把它延后一个微任务才生效——延后改变的是顺序，不是值。
   * 撤完属性再放进微任务里回焦：让这次 DOM 变更先落地，别在同一个 commit 里赌浏览器的时序。
   */
  const asideRef = useRef<HTMLElement | null>(null)
  const scrimRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    // 两档共用这一支：`inert` 只有 inline 有，回焦两档都要（政策抽屉也传 `returnFocusTo`）。
    const muted: { node: Element; previous: string | null }[] = []
    if (layer === 'inline') {
      const panel = asideRef.current
      const scrim = scrimRef.current
      const parent = panel?.parentElement
      if (panel && scrim && parent) {
        for (const child of Array.from(parent.children)) {
          if (child === panel || child === scrim) continue
          muted.push({ node: child, previous: child.getAttribute('inert') })
          child.setAttribute('inert', '')
        }
      }
    }
    return () => {
      for (const { node, previous } of muted) {
        if (previous === null) node.removeAttribute('inert')
        else node.setAttribute('inert', previous)
      }
      // 撤完 `inert` 再回焦，见上面那段：两件事的顺序就是这条链能不能成立的全部。
      // `overlay` 档没有 `inert`，维持原来「关掉即回焦」的时序，不额外拖一个微任务。
      const target = returnFocusRef.current
      if (!target) return
      if (layer === 'inline') queueMicrotask(() => { if (target.isConnected) target.focus() })
      else if (target.isConnected) target.focus()
    }
  }, [layer])

  const closeName = useDrawerText()
  // `IconButton` asks its resolver with `(key: string)`, while the drawer's own table owns exactly one
  // key. Every key therefore resolves to that sentence: an unknown key must never blank the button's
  // only name — the same rule the drawer text table states for its own callers.
  const resolveText = useCallback((_key: string) => closeName(), [closeName])
  /**
   * 遮罩只负责变暗与关闭：`aria-hidden`、不可聚焦、不含文字（UI 规则 7）。
   * 点击它等于关闭——与 Esc、关闭键同一条 `onClose`。
   */
  const scrim = layer === 'inline'
    ? <div aria-hidden="true" className="mi-analysis-drawer__scrim" data-mi-side-drawer-scrim onClick={onClose} ref={scrimRef} />
    : null
  const panel = <aside
    ref={asideRef}
    className={`mi-analysis-drawer${layer === 'overlay' ? ' mi-analysis-drawer--overlay' : ''}`}
    role="complementary"
    aria-label={title}
    data-placement={placement}
    {...(widthPx === undefined ? {} : { style: { '--mi-drawer-width': `${widthPx}px` } as React.CSSProperties })}
  >
    <header className={`mi-analysis-drawer__header${headerSlot === undefined ? '' : ' mi-analysis-drawer__header--slot'}`}>
      {headerSlot === undefined
        ? (
            <div>
              <h2>{title}</h2>
              {meta ? <div className="mi-analysis-drawer__meta">{meta}</div> : null}
            </div>
          )
        : headerSlot}
      {/* The close control is the shared one: 22px, platform key, focus ring — the shell keeps its own
          Escape listener and layout, because this is a non-modal overlay, not a platform drawer. */}
      <div className="mi-analysis-drawer__controls">
        {actions}
        <IconButton ariaLabelKey={DRAWER_CLOSE_KEY} icon={X} onSelect={onClose} resolveText={resolveText} size="sm" />
      </div>
    </header>
    <div className="mi-analysis-drawer__body">{children}</div>
    {footer ? <footer className="mi-analysis-drawer__footer">{footer}</footer> : null}
  </aside>
  // portal 追加在 body 末尾：DOM 顺序就是「后打开的在上面」，Tab 也按这个顺序走，不会倒过来。
  // inline 档返回「遮罩 + 面板」两个兄弟：遮罩必须和面板同属一个定位上下文，才会盖住同一个容器。
  return layer === 'overlay' ? createPortal(panel, document.body) : <>{scrim}{panel}</>
}
