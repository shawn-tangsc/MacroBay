import { Drawer as AntDrawer } from 'antd'
import { X } from 'lucide-react'
import { useEffect, useId, type ReactElement, type ReactNode } from 'react'

import { IconButton } from '../icon-button'
import { useOverlayOcclusion } from '../../shell/overlayOcclusion'
import { DRAWER_CLOSE_KEY, useDrawerText } from './drawerText'

import './drawer.css'

import { fillLabelParams } from '../textKeyParams'

/**
 * 抽屉（契约：`docs-private/05-desktop/ui-component-genericity.md` §3）。包 antd `Drawer`，
 * 不另起一套：焦点陷阱、滚动锁、portal、遮罩、Esc 与焦点回位都是它的能力，重写一遍只会漏。
 *
 * **选型判据**（三件并存，各写一处）：读者还能看到并点到主内容 → `side-panel/`；
 * 需要「只有正文一条滚动、遮罩只盖容器、容器内其余 `inert`、Esc 栈、关掉后回焦」→ `side-drawer/`；
 * 其余普通层（浮层 / inline 面板，遮罩与焦点交给 antd）→ 就是这里。
 *
 * 三条写进类型或结构、不靠评审：
 * - `size` 是四档闭集（`narrow` 420 / `large` 640 / `wide` 860 / `full` 1280），**不收 `width`、
 *   不收 `style`、不收 `styles`**；超宽屏上限 `94vw` 也在这里定，调用方不写第二份。正文只开一个
 *   **类名**挂载点（`bodyClassName`），照样不收样式——挂容器查询是第一用途，改内距不是；
 * - 头部只有两档：`titleKey`（有标题）或 `ariaLabelKey`（无头，但必须有名字）——没有名字的
 *   对话框，读屏只会念「对话框」；
 * - `mode` 只有 `modal` / `inline`，遮罩、Esc、焦点锁定、容器归它决定，不收对应布尔；
 * - `side` 是**几何轴**，与 `mode` 正交：两种模式都能左置，默认右。它只交给 `placement`，
 *   不顺带改上面那四件事——只放几何，不放语义（2026-11-26 架构师裁定）。
 *
 * `mode` 与 `side` 曾经被绑在一起：`side` 只许写在 `inline` 分支里、`modal` 的 `placement` 写死
 * `right`，理由是「浮层一律右置」。那不是技术限制，是实现的副产品（早先 `mode` 有默认值时
 * `<Drawer mode="modal" side="left" />` 会被静默丢掉，联合类型只是把静默换成编译错）。左置浮层
 * antd 原生支持，平台侧没有任何规则依赖朝向右，所以两者拆开；拆开后仍由 `placement` 一处推导。
 *
 * `inline` 与 `modal` 在焦点上不是一套规则，这也是这里唯一按模式分叉的行为：
 * - **打开不移动焦点**：流内面板嵌在页面里，读者正在页面上操作，把他拽进面板就是丢位置；
 * - **Esc 在文档层监听**：焦点在页面别处时也要能关——一块嵌在页面流里的面板「按 Esc 没反应」
 *   对任何使用者都不成立；
 * - **关闭不动焦点**：没有进过面板，也就没有「还回去」这回事。
 *
 * 这三条对 `modal` 一条都不适用：浮层必须锁焦点、Esc 归 antd。
 *
 * 关闭控件归组件：`ui.drawer.close` 一条平台键，16 个抽屉共用；调用方不再各画一个。
 * 标题行两个槽**一处一个意思**：标题旁的解释走 `titleExtra`，右端针对内容的动作走 `actions`。
 */

/** 四档，仅此四档。宽度只在下面这张表里出现一次。 */
export const DRAWER_SIZES = ['narrow', 'large', 'wide', 'full'] as const

export type DrawerSize = (typeof DRAWER_SIZES)[number]

const SIZE_PX: Record<DrawerSize, number> = { narrow: 420, large: 640, wide: 860, full: 1280 }

/** 超宽屏上限：档位像素与 94vw 取小。调用方写一份就是两套规则。 */
const VIEWPORT_CAP = '94vw'

export type DrawerMode = 'modal' | 'inline'
export type DrawerSide = 'left' | 'right'

type DrawerBase = {
  open: boolean
  onClose: () => void
  /** 每次调用回答一次「这只抽屉要多宽」。不给默认值。 */
  size: DrawerSize
  /** 全出血内容（预览、编辑器这类自带 chrome 的正文）用 `flush`。 */
  contentPadding?: 'default' | 'flush'
  /** 底部动作区；**不传即不渲染**，不是 `footer={null}` 那种开关。 */
  footer?: ReactNode
  children: ReactNode
  className?: string
  /**
   * 正文节点的**挂载点**类名，透传给 antd 的 `classNames.body`。
   *
   * 用途只有一个：调用方要在正文上挂 `container-type` 之类、按抽屉自身宽度做收放时，有一个**属于
   * 我们**的类可用，不必依赖 `.ant-drawer-body` 这个内部类名（antd 改一次，容器就静默消失）。
   *
   * **平台样式里对这个类不写任何声明**：内距仍归 `drawer.css` 的 `--default` / `--flush` 两档，
   * 滚动容器仍是 antd 的 body。给样式就等于允许调用方改正文内距，第二个「正文内距」的来源就是事故。
   */
  bodyClassName?: string
  resolveText: (key: string) => string
  /**
   * **本层被推时的位移距离**：嵌套的抽屉打开时，动的是**父层**，距离取父层自己的这个值（antd 默认
   * 180px，`false` = 0，`{ distance: n }` 指定）。所以 **`push` 要写在会被推的那一层上**——
   * 「打开详情，主抽屉自己往左挪 180」正是父层没写 `push={false}` 的后果。
   *
   * 写在子层上**对父层零作用**：它只决定子层将来被它自己的子抽屉推多远（`rc-drawer`
   * `DrawerPopup`：子层打开只调 `parentContext.push()`，置的是父层的 `pushed`）。
   * 不传＝antd 默认（保持既有行为，历史调用方一行不用改）。
   */
  push?: boolean | { distance?: number }
  /**
   * **生命周期开关**：关闭后是否卸载内容。原样透传给 antd，**不传即 antd 默认**（不加隐式行为）。
   *
   * 判据：改变「内容何时存在」→ 透传；改变「长什么样」→ 进规格。清单见 `drawer.md`。
   */
  destroyOnHidden?: boolean
  /**
   * **语义轴**：遮罩、锁焦点、Esc 归谁、容器在哪里，全由它决定（不收对应布尔）。
   * 必填——不传就静默落进某一档，比编译不过贵得多。
   */
  mode: DrawerMode
  /**
   * **关掉开合过渡**（只此一档，且只收字面量 `false`；不传＝保持现状，16 个既有调用点不受影响）。
   *
   * 为什么需要：里面挂的是**原生子视图**时，HTML 过渡它跟不上——要么面板在滑、视图已在终点，
   * 要么反过来；而量坐标必须在终值上。用时限去追动画（「等 350ms」）是猜的：它一改时长就又错。
   *
   * 只改「动」这一维：`mode` / `side` / `size` / `push` / `destroyOnHidden` 一个字不动。
   */
  motion?: false
  /**
   * **几何轴**：抽屉贴哪一边。与 `mode` **正交**：两种模式都可以左置，默认右。
   *
   * 它只交给 antd 的 `placement`，不碰遮罩、焦点、容器与 Esc——那四件归 `mode`。
   */
  side?: DrawerSide
}

/**
 * 头部两档：有标题，或整块不要但必须给读屏名。
 * `titleExtra` 只挂有标题那一档——无头抽屉没有标题行，传了也画不出来。
 */
type DrawerHeaderShape =
  | {
      header?: 'titled'
      /** 标题的 i18n 键；不收句子。 */
      titleKey: string
      /**
       * 填标题模板里 `{name}` 的值，**只收已经格式化好的名词与数字**（`3 条`、`10–2`）。
       *
       * 与 `Popover.labelParams` 同形、共用同一份填充实现。有它之前，带计数的标题只有两条路：
       * 调用点自己拼好句子传进来（违反「不收句子」），或把计数挪到 `titleExtra` 变成徽章
       * （那是可见结构变更）。两者都比一个参数贵。
       */
      titleParams?: Readonly<Record<string, string>>
      /** 标题旁的**解释**（徽标、问号这类），不是自定义整个标题栏的入口。右端动作走 `actions`。 */
      titleExtra?: ReactNode
      /**
       * 标题行**右端**的动作，渲染在关闭键左侧（间距 12，组件决定，不是 prop）。
       *
       * 只收**一个元素**：一个头里两个动作意味着这一页没有动作层级，第二个该进正文。
       * 类型上收成单个 `ReactElement` 能挡住「传数组」，但挡不住「传一个 Fragment 里塞两个」——
       * 那一条靠评审与调用点用例，不为此造一套重型机制。
       */
      actions?: ReactElement
    }
  | {
      header: 'none'
      /** 无头抽屉的读屏名；缺了它读屏只会念「对话框」。 */
      ariaLabelKey: string
    }

export type DrawerProps = DrawerBase & DrawerHeaderShape

export function Drawer(props: DrawerProps): ReactElement {
  const { open, onClose, size, footer, children, className, bodyClassName, resolveText, destroyOnHidden, push, motion } = props
  const inline = props.mode === 'inline'
  const headless = props.header === 'none'
  const width = `min(${SIZE_PX[size]}px, ${VIEWPORT_CAP})`
  // 关闭键的读屏名由组件自己的文案表给：调用方的 `resolveText` 可以把未知键解析成空串，
  // 那会让这个按钮没有名字。标题仍由调用方解析，两者不共用一条路径。
  const closeLabel = useDrawerText()()

  /**
   * 模态抽屉压在内容区上：登记「现在有浮层」，让原生子视图（内嵌 AI 页）让开。
   * `inline` 不登记——它是流内面板，不盖任何东西（2026-12-14 用户报通知面板被 AI 视图盖住）。
   */
  const occlusionId = useId()
  useOverlayOcclusion(occlusionId, open && !inline)

  // 流内面板的 Esc：焦点不在面板里也要能关，所以监听落在 document 上（仅在打开期间）。
  useEffect(() => {
    if (!inline || !open) return undefined
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [inline, open, onClose])

  const title = headless ? (
      // 无头也要有名字：标题块视觉隐藏，但仍作为 `aria-labelledby` 的落点。
      <span className="drawer__sr-only">{resolveText(props.ariaLabelKey)}</span>
    ) : (
      <span className="drawer__title-row">
        <span className="drawer__title">{fillLabelParams(resolveText(props.titleKey), props.titleParams)}</span>
        {props.titleExtra === undefined ? null : <span className="drawer__title-extra">{props.titleExtra}</span>}
      </span>
    )

  return (
    <AntDrawer
      open={open}
      onClose={onClose}
      width={width}
      placement={props.side ?? 'right'}
      closable={false}
      title={title}
      extra={
        <span className="drawer__header-actions">
          {props.header === 'none' || props.actions === undefined ? null : (
            <span className="drawer__actions">{props.actions}</span>
          )}
          <IconButton
            ariaLabelKey={DRAWER_CLOSE_KEY}
            icon={X}
            onSelect={onClose}
            // 组件之间也只传键：IconButton 拿键、我们的 resolver 把这一条映射成句子。
            resolveText={(value) => (value === DRAWER_CLOSE_KEY ? closeLabel : value)}
            size="sm"
            variant="plain"
          />
        </span>
      }
      footer={footer}
      {...(push === undefined ? {} : { push })}
      {...(destroyOnHidden === undefined ? {} : { destroyOnHidden })}
      mask={!inline}
      maskClosable={!inline}
      keyboard={!inline}
      // 流内面板不抢焦点；浮层保持 antd 默认（锁焦点、Esc 归它）。
      /*
        流内面板也不许自称模态：antd 的面板把 `aria-modal="true"` 写死，而 `inline` 没有遮罩、
        不锁焦点、背景照样能操作——读屏却被告诉「其余内容不可用」。显式传 `undefined` 让这个属性
        不输出（面板的 rest 展开在我们这个值之后）；`modal` 一个字不改，那句话仍由 antd 说。
      */
      {...(inline ? { autoFocus: false, getContainer: false as const, 'aria-modal': undefined } : {})}
      {...(headless ? { styles: { header: { display: 'none' } } } : {})}
      /*
        不传就不发：`classNames` 只在有值时出现，antd 那边的 DOM 与今天一模一样。
        传了只补正文这一类；头与页脚不开口子，那两个槽各有各的组件规则。
      */
      {...(bodyClassName === undefined ? {} : { classNames: { body: bodyClassName } })}
      rootClassName={['drawer', `drawer--${size}`, `drawer--${props.mode}`, `drawer--${props.side ?? 'right'}`,
        motion === false ? 'drawer--instant' : '']
        .filter(Boolean)
        .join(' ')}
      className={['drawer__panel', `drawer__panel--${props.contentPadding ?? 'default'}`, className]
        .filter(Boolean)
        .join(' ')}>
      {children}
    </AntDrawer>
  )
}
