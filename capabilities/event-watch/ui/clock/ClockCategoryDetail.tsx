import type { ClockRingArrow, ClockRingArrowEntry } from './clockCardModel'
import type { ClockCardText } from './ClockCard'
import { shortMonthDay } from './clockCardTextFormat'

/**
 * 名字浮层里的**内容**：大类名 + 两个分组标题 + 每行「名字 + 值」。
 *
 * 从 `ClockCard.tsx` 搬出来（那个文件撞上 500 行门禁，2026-11-30）：这里只有排版，没有角度、
 * 没有让位、没有可交互元素——环上那部分仍在 `ClockCard`。文案一条都没搬：句式和着色规则
 * 仍走 `ClockCardText`，橘色只上在预期值上（已发布那行写「已发布」，颜色不承担语义）。
 */
/**
 * 浮层：大类名 + **两个分组标题**，行内只有名字和值（用户 2026-11-26）。
 *
 * 原来每一行都带 `· 11-25 · 1 天前`，一屏九个时间。现在时间只出现两次：
 * 已发布那组的标题写日期（`11-25`，不带「1 天前」），未来那组的标题写日期加倒计时
 * （`12-23 · 27 天后`）——注意只有未来那组带倒计时，已经发生的不用再说还剩多少时间。
 *
 * 行里只留「名字 + 值」；已发布那行写「已发布」、未来那行写「预期」，靠这两个词分辨，
 * 颜色只作强化（橘色只上在预期值上）。
 */
export function ClockCategoryDetail({ arrow, text }: Readonly<{ arrow: ClockRingArrow; text: ClockCardText }>): React.ReactElement {
  const released = arrow.entries.filter((entry) => entry.released === true)
  const upcoming = arrow.entries.filter((entry) => entry.released !== true)
  return <div className="mi-clock__category-detail">
    <strong>{text.categories?.[arrow.category] ?? String(arrow.category)}</strong>
    {released.length === 0 ? null : <>
      <span className="mi-clock__category-group" data-group="released">{shortMonthDay(released[0]!.date)}</span>
      <ul>{released.map((entry) => detailRow(entry, text, false))}</ul>
    </>}
    {upcoming.length === 0 ? null : <>
      {/* 未来组：日期 + 倒计时（`12–23 · 27 天后`）。 */}
      <span className="mi-clock__category-group" data-group="upcoming">
        {text.categoryNext.replace('{date}', shortMonthDay(upcoming[0]!.date)).replace('{days}', String(upcoming[0]!.daysUntil ?? 0))}
      </span>
      <ul>{upcoming.map((entry) => detailRow(entry, text, true))}</ul>
    </>}
  </div>
}

/** 浮层里的一行：名字 + 值（利率那行的盘口概率也是一种值）。行内不再带任何时间。 */
function detailRow(entry: ClockRingArrowEntry, text: ClockCardText, colourValue: boolean): React.ReactElement {
  const name = text.names[entry.nameKey] ?? entry.nameKey
  const key = `${entry.metricKey}:${entry.released === true ? 'past' : 'future'}`
  if (entry.probability !== undefined) {
    return <li key={key}>{text.categoryEntryOdds.replace('{name}', name).replace('{value}', entry.probability)}</li>
  }
  if (entry.released === true) {
    // 已发布：有值就写实际值（不上色），没有就写「未提供」——绝不拿预期顶。
    return <li key={key}>{entry.value === undefined
      ? text.categoryEntryNoValue.replace('{name}', name)
      : text.categoryEntryReleased.replace('{name}', name).replace('{value}', entry.value)}</li>
  }
  if (entry.value === undefined) {
    return <li key={key}>{text.categoryEntryNoValue.replace('{name}', name)}</li>
  }
  return <li key={key}>{colourValue
    ? entryWithValue(text.categoryEntry, name, entry.value)
    : text.categoryEntry.replace('{name}', name).replace('{value}', entry.value)}</li>
}

/**
 * 有预期值的那一行：**只把数字包成独立节点**，好让它单独上色（用户 2026-11：预期值标橘黄）。
 *
 * 句子本身仍是文案表里那一条（`{name} {value} · {when}`），这里只负责把 `{value}` 从句子中间
 * 切出来——不另写第二份句式，翻译改了，着色位置也跟着改。概率行与「未提供」行不走这里。
 */
function entryWithValue(template: string, name: string, value: string): React.ReactElement {
  const [head = '', tail = ''] = template.split('{value}')
  const fill = (part: string): string => part.replace('{name}', name)
  return <>{fill(head)}<span className="mi-clock__category-value">{value}</span>{fill(tail)}</>
}
