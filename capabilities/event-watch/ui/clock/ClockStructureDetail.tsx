import type { ClockRingStructureMark } from './clockCardModel'
import type { ClockCardText } from './ClockCard'
import { shortMonthDay } from './clockCardTextFormat'

/**
 * 结构日名字卡的**浮层内容**（用户 2026-12-01）：同一天有几条结构日就列几行。
 *
 * 名字卡上只写优先级最高的那条 + 省略号（写全会被卡截成半截），完整清单在这里：
 * 每行「名称 · 日期 · N 天后」，当天写「今天」、已过去的写「N 天前」。
 *
 * 数据直接取 `mark.entries`（与名字卡同一个集合，模型里已经排好优先级）——这里不重算日期、
 * 也不再看事件码表：两处各算一次，迟早出现「卡上写四巫日、浮层里排第一个是年度重排」。
 */
export function ClockStructureDetail({ mark, text }: Readonly<{ mark: ClockRingStructureMark; text: ClockCardText }>): React.ReactElement {
  // 同一天的多条共用同一个 `daysUntil`（`mark` 是按天合并出来的）。
  const date = shortMonthDay(mark.date)
  return <div className="mi-clock__category-detail">
    <ul>{mark.entries.map((entry) => <li key={entry.code || entry.name}>
      {(mark.daysUntil === 0
        ? text.structureEntryToday
        : mark.daysUntil < 0 ? text.structureEntryPast : text.structureEntry)
        .replace('{name}', entry.name)
        .replace('{date}', date)
        .replace('{days}', String(Math.abs(mark.daysUntil)))}
    </li>)}</ul>
  </div>
}