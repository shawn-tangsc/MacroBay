import { useCallback, useEffect, useRef } from 'react'

import { X } from 'lucide-react'

import { DRAWER_CLOSE_KEY, useDrawerText } from '../drawer'
import { createPortal } from 'react-dom'

import { IconButton } from '../icon-button'

import './sideDrawer.css'

/**
 * 同时打开的侧抽屉，后挂载的在上。Escape 只关最上面那层。平台 modal Drawer 自己处理 Esc，
 * 且焦点在它的另一棵 portal 树里，不会走到这里。
 */
const escapeStack: { close: () => void }[] = []

/**
 * 侧抽屉壳：同一套宽度、左缘、滑入与关闭路径（按钮 + Escape）。
 *
 * **选型判据**（与另外两件并存的理由，写在这里一处）：
 * - 出现时读者**还能看到并点到主内容** → `side-panel/`（无遮罩、不锁焦点、不挂全局 Esc）；
 * - 平台普通层（antd `Modal` / inline 面板）→ `drawer/`，它自己处理 Esc 与焦点陷阱；
 * - **要遮罩 / `inert` / Esc 栈 / 关掉后回焦** → 就是这里。自己写一个 `position: fixed` 面板
 *   会与其它抽屉漂移，更糟的是页头会落进窗口拖拽带里，关闭键点不动。
 *
 * **两档，一处刻意的不同**：
 * - `inline`（默认，盖半个容器的那类层）：**有遮罩**——读 `var(--scrim)`（与平台 modal 同一个
 *   45%）、点遮罩关闭、遮罩在时容器里其余内容 `inert`（指针 + Tab + 读屏都进不去）。Esc 与关闭键
 *   照旧。**没有 `aria-modal`**：遮罩只盖容器，容器外的外壳导航照旧能点，写「其余内容不可用」是
 *   过度承诺；而且它挂在 `role="complementary"` 上，这个属性只对 `dialog` / `alertdialog` 有语义。
 *   划界由 `inert` 表达，够了。
 * - `overlay`（叠在另一只抽屉上的第二层）：**没有遮罩**，也不是漏做。下面那层是读者自己刚打开的，
 *   再压一次暗像换了页。所以两档不一样是**口子**，不是待办：谁要「统一」，先改这条裁定。
 *
 * 迁移期说明：根节点与各部件同时带一组旧类名（`mi-analysis-drawer*` 与
 * `data-mi-side-drawer-scrim`）。那是给还在别的批次里、按旧类名取节点的调用点与用例留的窗口，
 * 不是第二套实现；那些批次落地后删掉 `LEGACY_CLASS` 与旧属性。
 */
const LEGACY_ROOT = ' mi-analysis-drawer'
const LEGACY_OVERLAY = ' mi-analysis-drawer--overlay'
const LEGACY_SCRIM = ' mi-analysis-drawer__scrim'
const LEGACY_HEADER = ' mi-analysis-drawer__header'
const LEGACY_HEADER_SLOT = ' mi-analysis-drawer__header--slot'
const LEGACY_CONTROLS = ' mi-analysis-drawer__controls'
const LEGACY_META = ' mi-analysis-drawer__meta'
const LEGACY_BODY = ' mi-analysis-drawer__body'
const LEGACY_FOOTER = ' mi-analysis-drawer__footer'

export function SideDrawer({
  title, meta, headerSlot, actions, footer, placement = 'left', widthPx, closeLabel, onClose,
  returnFocusTo, escYields = false, layer = 'inline', children
}: Readonly<{
  title: string
  /**
   * 自定义页头内容（可选）：给了就用它替掉「标题 + meta」那一块，右上角控件与关闭键照旧。
   * 页头要放头像与大字时用它——壳的 `title` 只收字符串。
   */
  headerSlot?: React.ReactNode
  /** 标题与关闭键之间的头控件（一个外链、一个模式开关）。 */
  actions?: React.ReactNode
  /** 正文下面一条安静的横带：归属、计数、许可行。 */
  footer?: React.ReactNode
  /** 从哪条边滑入。左是工作区的阅读抽屉，右是报告。 */
  placement?: 'left' | 'right'
  /** 标题下的第二行：时点、状态、会议。 */
  meta?: React.ReactNode
  /**
   * @deprecated 关闭键的读屏名归组件（平台 `ui.drawer.close`）。本属性仅为旧调用点的迁移保留：
   * 删掉它要同时改两处调用，那两处不在本批范围。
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
   * `overlay` = 挂到 body、用 `--layer-modal-top` 叠在平台 modal 之上，**不加遮罩、不设焦点陷阱**。
   * 只有确实要「叠在另一层上」的调用点才开，别当默认。
   */
  layer?: 'inline' | 'overlay'
  /**
   * 这一层自己的宽度（px）。默认沿用壳里的 520——宽窄是**实例**的事，不是壳的事。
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
   * 从壳里做而不是要求调用点自己做——多一个调用点就多漏一次。`overlay` 档不动：它是叠在另一层上的第二层。
   *
   * **关闭顺序**：先撤 `inert`，再把焦点还给触发元素——而且**在同一次 clean 里**。
   * 触发元素通常就在被 `inert` 的那棵子树里，focus 落在还 `inert` 的子树上是**空操作**，读者关掉
   * 抽屉后焦点会掉回 body（键盘读者从头走）。真机实验就是这一条：光把 `returnFocusTo` 传进来仍然
   * 回不去，把它延后一个微任务才生效——延后改变的是顺序，不是值。
   */
  const asideRef = useRef<HTMLElement | null>(null)
  const scrimRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    // 两档共用这一支：`inert` 只有 inline 有，回焦两档都要。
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
    ? <div
        aria-hidden="true"
        className={`side-drawer__scrim${LEGACY_SCRIM}`}
        data-side-drawer-scrim=""
        data-mi-side-drawer-scrim=""
        onClick={onClose}
        ref={scrimRef}
      />
    : null
  const panel = <aside
    ref={asideRef}
    className={`side-drawer${layer === 'overlay' ? ` side-drawer--overlay${LEGACY_OVERLAY}` : ''}${LEGACY_ROOT}`}
    role="complementary"
    aria-label={title}
    data-placement={placement}
    data-side-drawer=""
    {...(widthPx === undefined ? {} : {
      // 迁移期同时写旧变量名：还有调用点的用例按 `--mi-drawer-width` 取值，那批落地后删掉旧键。
      style: { '--side-drawer-width': `${widthPx}px`, '--mi-drawer-width': `${widthPx}px` } as React.CSSProperties
    })}
  >
    <header className={`side-drawer__header${LEGACY_HEADER}${headerSlot === undefined ? '' : ` side-drawer__header--slot${LEGACY_HEADER_SLOT}`}`}>
      {headerSlot === undefined
        ? (
            <div>
              <h2>{title}</h2>
              {meta ? <div className={`side-drawer__meta${LEGACY_META}`}>{meta}</div> : null}
            </div>
          )
        : headerSlot}
      {/* 关闭键是共享的那一枚：22px、平台键、焦点环——壳保留自己的 Escape 监听与布局，
          因为这是非模态层，不是平台 Drawer。 */}
      <div className={`side-drawer__controls${LEGACY_CONTROLS}`}>
        {actions}
        <IconButton ariaLabelKey={DRAWER_CLOSE_KEY} icon={X} onSelect={onClose} resolveText={resolveText} size="sm" />
      </div>
    </header>
    <div className={`side-drawer__body${LEGACY_BODY}`}>{children}</div>
    {footer ? <footer className={`side-drawer__footer${LEGACY_FOOTER}`}>{footer}</footer> : null}
  </aside>
  // portal 追加在 body 末尾：DOM 顺序就是「后打开的在上面」，Tab 也按这个顺序走，不会倒过来。
  // inline 档返回「遮罩 + 面板」两个兄弟：遮罩必须和面板同属一个定位上下文，才会盖住同一个容器。
  return layer === 'overlay' ? createPortal(panel, document.body) : <>{scrim}{panel}</>
}
