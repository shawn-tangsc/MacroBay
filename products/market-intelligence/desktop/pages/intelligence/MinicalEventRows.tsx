import type { ReactElement } from 'react'

import type { CellSlot } from './minicalCellCount'

/**
 * 月格里那几行事件**怎么画**（从 `MiniReleaseCalendar` 抽出来，那支文件顶在 500 行门禁上）。
 *
 * 两件事的差别人眼要能看出来（界面设计 2026-12-01 定）：
 * - **发布行**：状态点 + 短国名 + 名字（+ `×N` 表示这一期发过多次）；
 * - **结构日行**：只有名字——它不是发布，没有状态点、没有国家；与发布行的区分靠这两点，
 *   以及格子左缘那条竖边。同一天几条结构日**一行一个**（用户 2026-12-01 否掉了合并成一行：
 *   截断后成了「四巫日 · 指数季度调整 · 纳…」），行高与省略规则跟发布行完全一致；
 * - **重要到期行**：同样只有名字（`期权到期` / `季度大到期`），理由一样——它不是一条发布数据，
 *   名字后面没有值可给。
 */
export type MinicalRowItem = Readonly<{
  name: string
  at: string
  state: 'done' | 'todo'
  metricKey: string
  releaseCount?: number
  /** 短国名（与右列、卡片同一份解析）；没有国家就是 `—`。 */
  country: string
}>

export function MinicalEventRows({ slots }: Readonly<{ slots: readonly CellSlot<MinicalRowItem>[] }>): ReactElement {
  return <>
    {slots.map((slot, index) => slot.kind !== 'event'
      ? <span className="mk-mcell__row" key={`${slot.kind}-${index}`}
        {...(slot.kind === 'structure' ? { 'data-cell-structure-name': true } : { 'data-cell-expiry-name': true })}>
        {slot.kind === 'structure' ? slot.item.name : slot.name}
      </span>
      // 同名同刻可能有两行（同一天既有官方行又有 provider 行），只按「名字-时刻」拼会撞 key。
      : <span className="mk-mcell__row" key={`${slot.item.name}-${slot.item.at}-${slot.item.state}-${index}`}>
        <i className={`mk-mdot mk-mdot--${slot.item.state}`} />
        {/* 国家在名字前、次级色紧挨名字；只有国名会被截，事件名不截。 */}
        <em className="mk-mcell__country" data-mcell-country>{slot.item.country}</em>
        {slot.item.name}
        {/* 格内用紧凑记号（`×2`）：整句「本期 2 次」在当日列表那一行里，格子里塞句子会挤掉名字。 */}
        {slot.item.releaseCount !== undefined && slot.item.releaseCount > 1
          ? <em className="mk-mcell__repeat" data-release-count={slot.item.releaseCount}>{`×${slot.item.releaseCount}`}</em>
          : null}
      </span>)}
  </>
}
