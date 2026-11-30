import type { ReactElement } from 'react'

/**
 * 月格里那几行事件**怎么画**（从 `MiniReleaseCalendar` 抽出来，那支文件顶在 500 行门禁上）。
 *
 * 两件事的差别人眼要能看出来（界面设计 2026-12-01 定）：
 * - **发布行**：状态点 + 短国名 + 名字（+ `×N` 表示这一期发过多次）；
 * - **结构日行**：只有名字——它不是发布，没有状态点、没有国家；与发布行的区分靠这两点，
 *   以及格子左缘那条竖边。把点或国名挂上去，读者会以为那天有一条数据发布（而那正是要避免的误解）。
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

export function MinicalEventRows({ items, structure }: Readonly<{
  items: readonly MinicalRowItem[]
  /** 这一格要露名字的那条结构日（同一天最多一条）；没有就不画。 */
  structure: MinicalRowItem | undefined
}>): ReactElement {
  return <>
    {items.map(item => <span className="mk-mcell__row" key={`${item.name}-${item.at}`}>
      <i className={`mk-mdot mk-mdot--${item.state}`} />
      {/* 国家在名字前、次级色紧挨名字；只有国名会被截，事件名不截。 */}
      <em className="mk-mcell__country" data-mcell-country>{item.country}</em>
      {item.name}
      {/* 格内用紧凑记号（`×2`）：整句「本期 2 次」在当日列表那一行里，格子里塞句子会挤掉名字。 */}
      {item.releaseCount !== undefined && item.releaseCount > 1
        ? <em className="mk-mcell__repeat" data-release-count={item.releaseCount}>{`×${item.releaseCount}`}</em>
        : null}
    </span>)}
    {structure === undefined ? null
      : <span className="mk-mcell__row" data-cell-structure-name>{structure.name}</span>}
  </>
}
