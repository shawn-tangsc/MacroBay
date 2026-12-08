import { Calendar } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'
import { helpTrigger } from '@platform/ui/components/popover'

import { Popover } from '@platform/ui/components/popover'

import type { ClockCardModel, ClockCenterFace, ClockRingArrow, ClockRingArrowEntry, ClockRingStructureMark } from './clockCardModel'
import { clockCardCenter, clockCardGeometry, clockRingPointSvg } from './clockCardModel'
import { clockArrowGeometry } from './clockCardModel'
import {
  clockFlowHeadCorePath, clockFlowHeadPoint, clockFlowRingMaskPath, clockFlowWedges, clockTickLines
} from './clockCardSvg'
import rimUrl from './assets/clock-rim.webp'
import { ClockCategoryDetail } from './ClockCategoryDetail'
import { ClockStructureDetail } from './ClockStructureDetail'
import { ClockFace } from './ClockFace'
import { shortMonthDay } from './clockCardTextFormat'
import './clockCard.css'

/**
 * 宏观时钟卡。
 *
 * 唯一依据：`docs-private/05-desktop/ui-audit/prototypes/FINAL-时钟卡-实现依据.html`。
 * 形状、颜色、字体、过渡、流光参数全部照搬；只有这些位置接数据：四块牌的角度与坐标、
 * 牌的不透明度、主位的指标/天数/值、没上环那几行的说明。
 *
 * 圆心只有一处来源：`clockCardGeometry`（CARD 252×248、PAD 9），组件里不写第二份。
 * 环与刻度环的路径在 `clockCardSvg` 里：照原型逐字搬，再按 A 方案的系数等比缩一次
 * （用户 2026-11：整体小四分之一），组件里不写死任何一个坐标。
 */
export type ClockCardText = Readonly<{
  ariaLabel: string
  /** 指标缩写：牌上第一行。 */
  names: Readonly<Record<string, string>>
  /** 主位第一行的全名（原型：中央写全名，环上那块写缩写）。 */
  centerNames: Readonly<Record<string, string>>
  /** 主位：预期那一行（现在放在数值**上方**，否则读者会把数值当成实际值）。 */
  expectation: string
  /**
   * 政策利率那一格：值来自盘口**主推档**的概率，标签必须按主推档生成
   * （写死「维持不变」在 2026-11-20 那天就是错的：主推档其实是加息 25bp）。
   */
  policyOutcomeLabel: string
  policyOutcomeNames: Readonly<Record<string, string>>
  /** 预期拿不到时的那一行（绝不拿示例值顶）。 */
  expectationMissing: string
  /** 前值那一行的前缀。 */
  previous: string
  /** 主位倒计时：`{days} 天后`。 */
  daysUntil: string
  /** 过去牌的距离：`{days} 天前`。 */
  daysAgo: string
  /** 当天发布不写「0 天后」，写这个。 */
  today: string
  /** 12 点位置标记。 */
  now: string
  /** 底部状态行。 */
  live: string
  detail: string
  calendarAction: string
  /** ⓘ 里那句来源说明。 */
  sourceNote: string
  /* ── 四支大类箭头（用户 2026-11 第三版）：环上只写这四个词 ── */
  categories: Readonly<Record<'rate' | 'cpi' | 'payrolls' | 'pce', string>>
  /** 名字按钮的可访问名：`{name}，{date} · {days} 天后`。 */
  categoryAria: string
  categoryNext: string
  /** 过去区（用户 2026-11-26）：读屏名用 `{name}，{date} · 今天` / `… · {days} 天前`。 */
  categoryAriaAgo: string
  categoryAriaToday: string
  /** 已发布那一行：`{name} 已发布 {value} · {when}`（不上色，靠这两个字说明）。 */
  categoryEntryReleased: string
  categoryEntry: string
  categoryEntryNoValue: string
  categoryEntryOdds: string
  categoryScheduleUnreadable: string
  categoryNoRelease: string
  categoryNameDemoted: string
  /** 数据形状不合时那一句（宿主没跟上新契约），不白屏。 */
  shapeUnreadable: string
  /** 近 30 天仓位变化期：标题 + 每行「日期 · 名称 · N 天后」（当天写「今天」）。 */
  structureTitle: string
  structureLine: string
  /** 名字卡浮层里逐条（用户 2026-12-01）：名字在前，与 §清单那几行的「日期在前」是两种排版。 */
  structureEntry: string
  structureEntryToday: string
  structureEntryPast: string
  structureToday: string
  structurePast: string
  /** 没上环的指标那一行：`{name} 未上环：{reason}`。 */
  unplaced: Readonly<Record<'no-period' | 'period-out-of-range' | 'no-next-release' | 'crowded', string>>
  unplacedLine: string
  /** 政策块的两种降级（只在政策那块表达，整张卡不降级）。 */
  policyDisabled: string
  policyUnreadable: string
  /** 政策未启用时那条去开启数据源的路（复用宿主现有的设置入口，不新造）。 */
  openSources: string
  /** 撞牌让位那条：`{name} {days} 天后`。 */
  crowdedLine: string
  /** 交代行头：`另有 {count} 项未上环：{items}`。 */
  crowdedLead: string
  /** 超过 3 项时的尾巴：`另有 {count} 项`。 */
  crowdedMore: string
  /** 每个发布日一块牌；同一天没被选上的发布在这行里（`{count}` 个），点 ⓘ 列全。 */
  overflowLine: string
  /** 溢出逐条：`{name} · {date} · {days} 天后`。 */
  overflowItem: string
  /* ── 中央两张面（用户 2026-11-21 拍板，42 号文件）── */
  /** 平时的面名：`利率路径`。 */
  facePath: string
  /** 档名：`{month} 月{outcome}`，月份来自会议日，动作名按主推档生成。 */
  policyOutcomeLead: string
  /** 会议那一行：`{date} · {days} 天`。 */
  meetingLine: string
  probabilityMissing: string
  pathUnreadable: string
  pathDisabled: string
  actualLabel: string
  waitingResult: string
  /** 窗口内读不到：`{name}暂时读不到`。 */
  metricUnreadable: string
  /** 窗口内没有盘口预期：`暂无预期（盘未开）`。 */
  /** 预期来源与空态（用户 2026-12-04）。 */
  expectationMarket: string
  expectationConsensusLabel: string
  previousLabel: string
  /** 第四行合并成一行（共识 · 前值）的三种形态。 */
  centerFactsBoth: string
  centerPrevOnly: string
  centerConsensusOnly: string
  expectationEmpty: string
  expectationEmptyReason: string
  /** 倒计时胶囊：`{hours} 小时前` / `{hours} 小时后发布` / `已过 {hours} 小时`。 */
  pillHoursAgo: string
  pillReleasesIn: string
  pillOverdue: string
  /** 已发布那态的副行：`预期 {expected} · 前值 {previous}`。 */
  expectPrevShort: string
  prevOnly: string
  deltaAbove: string
  deltaBelow: string
  retry: string
  enableSource: string
}>

export function ClockCard({ model, text, actionLabelKey, onOpenDetail, onOpenCalendar, resolveText, policyState, onOpenPolicySources, policyNotice }: Readonly<{
  model: ClockCardModel
  /** 政策那一块的状态：读到就正常画牌；未启用/读不到都只影响这一块，别的牌照旧。 */
  policyState?: 'disabled' | 'unreadable'
  /** 未启用时点「去启用数据源」：走宿主原来的打开设置那条路。 */
  onOpenPolicySources?: () => void
  /**
   * 政策那一块的说明句：由宿主按**原来那三支判断**给出（未启用哪一格 / 源自己关着 / 读不到），
   * 这里只负责显示——句子怎么来的不搬到卡里，否则两处各判一次必然长歪。
   */
  policyNotice?: Readonly<{ sentence: string; actionLabel?: string; onAction?: () => void }>
  text: ClockCardText
  /** 日历图标的读屏名（`IconButton` 只收键）。 */
  actionLabelKey: string
  onOpenDetail: () => void
  onOpenCalendar: () => void
  resolveText: (key: string) => string
}>): React.ReactElement {
  const notice = policyNotice
    ?? (policyState === undefined ? undefined : {
      sentence: policyState === 'disabled' ? text.policyDisabled : text.policyUnreadable,
      ...(policyState === 'disabled' && onOpenPolicySources !== undefined
        ? { actionLabel: text.openSources, onAction: onOpenPolicySources } : {})
    })
  /**
   * **旧形状不要白屏**（2026-11-24 真机崩过）：热更新或宿主没跟上时，`arrows` / `notes` /
   * `text.categories` 可能还是上一版的样子。这里是首屏的一张卡，缺字段就按「这一类没画出来」处理，
   * 不许整页跟着炸。
   */
  const arrows = Array.isArray(model.arrows) ? model.arrows : []
  const notes = Array.isArray(model.notes) ? model.notes : []
  const categories = text.categories ?? {}
  const categoryLabel = (category: keyof typeof categories): string => categories[category] ?? String(category)
  const center = model.center
  // 卡本体就是这个 section（原型也是 `<section class="n">`）：多包一层会让 min-width/flex 计算值变化。
  // 用户 2026-11 拍板 A 方案后卡是 252×248（几何常量一处来源），仍**不用 transform 缩放**：
  // `transform` 为单位矩阵，只由外层容器决定它放在哪、旁边是谁。
  /**
   * 环上那道流光的圆心：**从几何常量来**，CSS 里不存第二份。
   * 它曾经写死过 `transform-origin: 156px 153px`——卡一缩小，旋转轴就偏出去 39px，光斑转到环外，
   * 用户看到的只是「流光不见了」。现在两个变量由这里给，改尺寸只改几何常量。
   */
  /**
   * 数据形状不合（宿主还在传上一版）时**不白屏**：整卡换成一句「暂时读不到」。
   * 2026-11-24 真机崩过一次——`arrows` / `notes` / `categories` 缺任何一个都会抛在渲染里。
   */
  if (!Array.isArray(model.arrows) || !Array.isArray(model.notes) || text.categories === undefined) {
    return <section className="mi-clock mi-clock--shape" aria-label={text.ariaLabel}>
      <p className="mi-clock__shape-unreadable" data-clock-shape-unreadable>{text.shapeUnreadable}</p>
    </section>
  }
  return <section className="mi-clock" aria-label={text.ariaLabel}
    style={{ '--mi-clock-center-x': `${clockCardCenter.svgX}px`, '--mi-clock-center-y': `${clockCardCenter.svgY}px` } as React.CSSProperties}>
      {/* 底图：用户的原图（用户 2026-12-08：「别动我的图」），只等比缩放，**一个像素都不改**。
          它自带内孔（≤82.2）、粉蓝渐变弧（84.3–99.8）、密集刻度（100–114）与金属外圈（114–122.6），
          所以自绘的刻度、色带、区域底色、r101 发丝线全部删掉。 */}
      <img className="mi-clock__rim" src={rimUrl} alt="" aria-hidden="true" />

      {/* 自绘层覆盖**整卡**：viewBox 就是 0 0 252 248、圆心 (126,124)，与底图同一个心。
          这一层只有两样东西（用户 2026-12：原来那两样自绘元素必须保留）——
          内圈细刻度 76→80.5、流光带 81.3–83.3；其余（渐变弧、密集刻度、金属圈）都在底图里。 */}
      <svg className="mi-clock__svg" viewBox={`0 0 ${clockCardGeometry.cardWidth} ${clockCardGeometry.cardHeight}`} aria-hidden="true">
        <defs>
          {/* 硬边那层的遮罩：环带 81.3–83.3，210°–240° 挖空（evenodd）。 */}
          <mask id="miClockFlowMask" maskUnits="userSpaceOnUse" x="0" y="0" width="252" height="248">
            <path d={clockFlowRingMaskPath()} fill="#fff" fillRule="evenodd" />
          </mask>
          {/* 柔光层的遮罩：80.5–85.0（允许外溢），同样在 7–8 点挖空。 */}
          <mask id="miClockFlowGlowMask" maskUnits="userSpaceOnUse" x="0" y="0" width="252" height="248">
            <path d={clockFlowRingMaskPath(clockCardGeometry.flowGlow)} fill="#fff" fillRule="evenodd" />
          </mask>
          <filter id="miClockFlowGlowBlur" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation={clockCardGeometry.flowGlow.blur} />
          </filter>
        </defs>

        {/* 浅色主题那条 1px 发丝线（r101）。**只在浅色画**：浅色不铺底图，靠它把环立出来；
            暗色里图自带同一位置的密集刻度，再画就是两层颜色（哪个主题画哪一层只在样式里写一处）。 */}
        <circle className="mi-clock__ring" cx={clockCardCenter.svgX} cy={clockCardCenter.svgY}
          r={clockCardGeometry.hairline.radius} strokeWidth={clockCardGeometry.hairline.strokeWidth}
          opacity={clockCardGeometry.hairline.opacity} />

        {/* 内圈细刻度：每 15° 一根、240°（8 点断口）那根不画。 */}
        {clockTickLines().map((line) => <line key={`tick-${line.angle}`} className="mi-clock__tick"
          x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2} />)}

        {/* 尚未到发布的四类 + 结构日：箭头（小三角，72.5→80.5，弧内侧指向刻度）。 */}
        {(model.structure?.marks ?? []).map((mark) => <path key={`structure-${mark.key}`}
          className={`mi-clock__arrow is-structure zone-${mark.zone}`} d={mark.path} aria-hidden="true" />)}
        {arrows.map((arrow: ClockRingArrow) => <path key={arrow.category} className={`mi-clock__arrow is-${arrow.category}`}
          d={arrow.path} aria-hidden="true" />)}

        {/* 流光 = **渐变扇形 + 环带 mask**（用户 2026-12 说明的老做法）：
            底下一个 72° 的扇形、沿角度从头 1.0 衰减到尾 0；上面用 mask 裁成 81.3–83.3 那一圈，
            并在 210°–240°（7–8 点，对着两个金属旋钮）**挖空**——那一段是断的，不是变暗。
            扇形与 mask 一起绕圆心转，8 秒一圈，头在前；减弱动效时停转但仍是一头亮一头淡。 */}
        {/* mask 必须挂在**不旋转**的外层：mask 内容按被遮罩元素所在的 user space 解析，
            挂进旋转组里断口就会跟着光一起转（用户 2026-12 报「流光又断」的真因）。
            所以这里一层静态遮罩、里面一层旋转的扇形。 */}
        <g mask="url(#miClockFlowGlowMask)">
          <g className="mi-clock__flow-spin">
            {/* 柔光层：允许外溢到 80.5–85.0（只有它压到图上，硬边仍被夹在 81.3–83.3）。 */}
            <g className="mi-clock__flow-glow" filter="url(#miClockFlowGlowBlur)">
              {clockFlowWedges().map((wedge, index) => <path key={`glow-${index}`} className="mi-clock__flow-wedge"
                d={wedge.d} style={{ opacity: wedge.opacity }} />)}
            </g>
          </g>
        </g>
        <g mask="url(#miClockFlowMask)">
          <g className="mi-clock__flow-spin">
            {/* 硬边层：2px 的芯线，被裁成 81.3–83.3；头端那 10° 再加一块白芯。 */}
            {clockFlowWedges().map((wedge, index) => <path key={`core-${index}`} className="mi-clock__flow-wedge"
              d={wedge.d} style={{ opacity: wedge.opacity }} />)}
            <path className="mi-clock__flow-head-core" d={clockFlowHeadCorePath()} />
            <circle className="mi-clock__flow-head" cx={clockFlowHeadPoint().x} cy={clockFlowHeadPoint().y} r="3" />
          </g>
        </g>
      </svg>

      {/* 中央两张面（用户 2026-11-21 拍板，42 号文件）：平时利率路径，±24 小时内切成指标。
          几何不动：还是这个 `mi-clock__core`，只换里面的行（最多 5 行，界面设计实测）。 */}
      {center === undefined ? null : <div className="mi-clock__core" data-clock-center={center.kind}>
        <ClockFace center={center} text={text}
          {...(policyState === undefined ? {} : { policyState })}
          {...(notice === undefined ? {} : { notice })} />
      </div>}

      {/* 结构日的名字卡（用户 2026-12-01）：与四类名字同一套盒子与位置规则。
          卡上只写优先级最高的那条 + 省略号；移上去（或 Tab 聚焦）弹浮层列**当天全部**结构日——
          所以它现在是真按钮：有内容可看，不是假控件。推不开时这一枚不画名字，箭头与 ⓘ 清单仍在。 */}
      {(model.structure?.marks ?? []).filter((mark) => mark.nameBox !== undefined).map((mark) => <div
        key={`structure-name-${mark.key}`} className="mi-clock__structure" data-structure-day={mark.date}
        style={{ left: mark.nameBox!.x, top: mark.nameBox!.y } as React.CSSProperties}>
        <Popover
          content={<ClockStructureDetail mark={mark} text={text} />}
          trigger={({ expanded, onSelect, onMouseEnter, onMouseLeave, onFocus, onBlur }) => <button
            type="button"
            className="mi-clock__structure-name"
            data-structure-name={mark.key}
            aria-expanded={expanded}
            aria-label={structureAria(mark, text)}
            onClick={onSelect}
            onMouseEnter={onMouseEnter}
            onMouseLeave={onMouseLeave}
            onFocus={onFocus}
            onBlur={onBlur}>{mark.name}</button>} />
      </div>)}

      {/* 四类的名字（用户 2026-11 第三版）：挂在轨道外侧、箭头正外侧、水平居中，用正文色。
          名字是**真按钮**：hover / Tab 聚焦打开同一浮层，click 钉住，Esc 关且焦点回位——
          环上唯一的可点元素就是这四个名字，箭头本身是装饰。 */}
      {arrows.map((arrow: ClockRingArrow) => {
        const name = arrow.name
        if (name === undefined) return null
        return <div key={arrow.category} className="mi-clock__category" data-category={arrow.category}
          style={{ left: name.x, top: name.y } as React.CSSProperties}>
          <Popover
            content={<ClockCategoryDetail arrow={arrow} text={text} />}
            trigger={({ expanded, onSelect, onMouseEnter, onMouseLeave, onFocus, onBlur }) => <button
              type="button"
              className="mi-clock__category-name"
              aria-expanded={expanded}
              aria-label={categoryAria(arrow, text)}
              onClick={onSelect}
              onMouseEnter={onMouseEnter}
              onMouseLeave={onMouseLeave}
              onFocus={onFocus}
              onBlur={onBlur}>{categoryLabel(arrow.category)}</button>} />
        </div>
      })}

      {/* 叠在右上角：绝对定位，不挤动卡内任何计算值。点击复用「请求序号 → 打开抽屉」那条路。 */}
      <div className="mi-clock__action">
        <IconButton ariaLabelKey={actionLabelKey} icon={Calendar} size="sm" variant="overlay" resolveText={resolveText} onSelect={onOpenCalendar} />
      </div>

      {/* 政策块的降级说明：**看得见**的一行（不是只藏在 ⓘ 里），未启用时还带一条去设置的路。
          只在政策那一块表达：主位与另外三块牌照常画。 */}
      {notice === undefined ? null : <div className="mi-clock__policy-note" data-clock-policy={policyState ?? (notice.actionLabel === undefined ? 'unreadable' : 'disabled')}>
        <span>{notice.sentence}</span>
        {notice.onAction === undefined || notice.actionLabel === undefined
          ? null
          : <button type="button" className="mi-clock__policy-action" onClick={notice.onAction}>{notice.actionLabel}</button>}
      </div>}

      {/* 状态行（用户 2026-11-15）：只留 ⓘ——「● 实时 · 详细 ↗」删掉；ⓘ 不能删，
          里面装着来源说明、撞牌让位与其他没上环的原因（`not-selected` 那条在上一行的溢出行里，
          不重复搬到这里——两处各说一半，读者会以为漏了）。容器保留（它是 ⓘ 的定位上下文）。 */}
      <div className="mi-clock__foot">
        {/* 底部这格也是 ⓘ，与溢出行那颗**同一套交互**（`helpTrigger` → Popover）：一张卡上不留两种
            交互（原生 `title` 在键盘/触屏上唤不出来，且与上面的浮层不一致）。
            内容只放这里该说的：来源说明 + 撞牌让位 + 其他没上环的原因；`not-selected`（同一天没被选为代表）由上面那行溢出行单独表达，**两处不重复**。 */}
        <span className="mi-clock__info">
          {helpTrigger({ text: [text.sourceNote, ...ringNoteLines(notes, text), ...structureLines(model, text)].join('｜') })}
        </span>
      </div>
  </section>
}

/**
 * ⓘ 里「近期仓位变化期」那一节：**最多三条**，每条「日期 · 名称 · N 天后」（当天写「今天」，
 * 已过去的写「N 天前」）。
 *
 * 与环上那几支箭头是同一批数据：让位给四类箭头的、超过 5 枚的，在这里照样读得到——
 * 让位不等于消失。窗口是**前 15 天到后 3 天**，窗外的一条都不进来。
 */
function structureLines(model: ClockCardModel, text: ClockCardText): string[] {
  const notes = model.structure?.notes ?? []
  if (notes.length === 0) return []
  return [text.structureTitle, ...notes.map((note) => {
    const date = shortMonthDay(note.day)
    if (note.daysUntil === 0) return text.structureToday.replace('{date}', date).replace('{name}', note.name)
    // 已过去的写「N 天前」：环上那半圈说的是刚发生的事，用「天后」说一件已经发生的事是错的。
    if (note.daysUntil < 0) {
      return text.structurePast.replace('{date}', date).replace('{name}', note.name)
        .replace('{days}', String(-note.daysUntil))
    }
    return text.structureLine.replace('{date}', date).replace('{name}', note.name).replace('{days}', String(note.daysUntil))
  })]
}

/**
 * 环上没画出来的原因写成一行（ⓘ 里）：排期读不到、30 天内没有发布、名字被降级。
 * 溢出行删掉了（用户 2026-11：「本来就是几个大类」），但这些原因**不能跟着消失**。
 */
function ringNoteLines(notes: ClockCardModel['notes'], text: ClockCardText): string[] {
  return (notes ?? []).map((note) => {
    const name = text.categories?.[note.category] ?? String(note.category)
    if (note.reason === 'schedule-unreadable') return text.categoryScheduleUnreadable.replace('{name}', name)
    if (note.reason === 'name-demoted') return text.categoryNameDemoted.replace('{name}', name)
    return text.categoryNoRelease.replace('{name}', name)
  })
}

/**
 * 名字按钮的可访问名：未来区 `利率，12-09 · 15 天后`；过去区 `利率，11-25 · 今天` / `… · 3 天前`。
 * 两半圈说的是两件事（要发生的 / 刚发生的），所以念法也跟着换，不用「天后」去说一件已经发生的事。
 */
/**
 * 结构日名字卡的**可访问名**：同一天只有一条时就是那一行「名称 · 日期 · N 天后」；
 * 有多条时把全部条目念一遍（读屏用户看不见浮层，光念「四巫日…」等于什么都没说）。
 */
function structureAria(mark: ClockRingStructureMark, text: ClockCardText): string {
  const date = shortMonthDay(mark.date)
  return mark.entries.map((entry) => (mark.daysUntil === 0
    ? text.structureEntryToday
    : mark.daysUntil < 0 ? text.structureEntryPast : text.structureEntry)
    .replace('{name}', entry.name).replace('{date}', date).replace('{days}', String(Math.abs(mark.daysUntil))))
    .join('；')
}

function categoryAria(arrow: ClockRingArrow, text: ClockCardText): string {
  const name = text.categories?.[arrow.category] ?? String(arrow.category)
  const date = shortMonthDay(arrow.date)
  if (arrow.zone === 'past') {
    return (arrow.daysAgo === 0 ? text.categoryAriaToday : text.categoryAriaAgo)
      .replace('{name}', name).replace('{date}', date).replace('{days}', String(arrow.daysAgo ?? 0))
  }
  return text.categoryAria
    .replace('{name}', name)
    .replace('{date}', date)
    .replace('{days}', String(arrow.daysUntil))
}
