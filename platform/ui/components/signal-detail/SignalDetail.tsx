import { useState, type ReactElement } from 'react'

import './signalDetail.css'

/** 一行「标签：值」。值由所属模块格式化好再交进来。 */
export type SignalDetailRow = Readonly<{ labelKey: string; value: string }>

/** 一组具名行（例如按腿分开的那块读数）。 */
export type SignalDetailGroup = Readonly<{ labelKey: string; rows: readonly SignalDetailRow[] }>

/** 展开态的宿主 hook：触发器持有展开状态、点名区域，同一个控件再关上它。 */
export function useSignalDetail(id: string): Readonly<{
  open: boolean
  toggle: () => void
  triggerProps: Readonly<{ 'aria-expanded': boolean; 'aria-controls': string }>
}> {
  const [open, setOpen] = useState(false)
  return {
    open,
    toggle: () => setOpen(value => !value),
    triggerProps: { 'aria-expanded': open, 'aria-controls': id }
  }
}

/**
 * 每张卡牌子背后那块**可展开的读数**：卡标题下一段带边框的脚注，按需打开、同一个控件关上。
 *
 * 为什么在平台：四个牌子（三个在不同能力包/产品里）用的是同一套形状与交互，写在这里一次，
 * 谁也不用再实现「触发器带展开态、区域由标题命名、同一控件关闭」这三件里的一件。
 * **牌子本身不在这里**——四个牌子的文案、状态与含义各不相同，留给各自的模块。
 *
 * 组件**不格式化任何东西**：每一行都是所属模块投影出来的成品字符串，因为同一条读数出现在
 * 哪一块都必须长得一样。
 *
 * `resolveText` **必填**：键是调用方自己的键空间（产品词表 / 能力包码表），平台没有它们的句子，
 * 所以不给自己兜一个「解析不出来就显示键名」的默认——那会把内部代号念给读者。
 */
export function SignalDetail({ id, titleKey, rows, groups, noteKey, resolveText }: Readonly<{
  id: string
  titleKey: string
  /** 一组一组分开的行（例如每种腿一组）。 */
  groups?: readonly SignalDetailGroup[]
  /** 平铺的行（读数就是一张单子）。 */
  rows?: readonly SignalDetailRow[]
  /** 可选的收尾一句，例如「这条是推断出来的，不是观测到的」。 */
  noteKey?: string
  /** 调用方自己的键解析器（产品词表 / 能力包码表）。 */
  resolveText: (key: string) => string
}>): ReactElement {
  return (
    <div className="signal-detail" id={id} role="region" aria-label={resolveText(titleKey)}>
      {groups?.map(group => (
        <section className="signal-detail__group" key={group.labelKey}>
          <h3 className="signal-detail__group-title">{resolveText(group.labelKey)}</h3>
          <dl className="signal-detail__rows">
            {group.rows.map(row => (
              <div key={row.labelKey}><dt>{resolveText(row.labelKey)}</dt><dd>{row.value}</dd></div>
            ))}
          </dl>
        </section>
      ))}
      {rows && rows.length > 0 ? (
        <dl className="signal-detail__rows">
          {rows.map(row => (
            <div key={row.labelKey}><dt>{resolveText(row.labelKey)}</dt><dd>{row.value}</dd></div>
          ))}
        </dl>
      ) : null}
      {noteKey ? <p className="signal-detail__note">{resolveText(noteKey)}</p> : null}
    </div>
  )
}
