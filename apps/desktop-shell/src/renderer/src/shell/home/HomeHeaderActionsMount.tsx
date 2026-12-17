/**
 * 首页真实模式的页头动作挂载（§9.12）：**唯一**读产品页头动作的加载点。
 *
 * 产品声明（至多一个）由生成物 `productHomeHeaderActions` 给出；壳只给位置、不给业务 props。
 * 没有声明 / 加载失败 / 导出不对 → 不画（空槽）；失败只记日志，绝不拖垮首页其余部分。
 */
import type { GeneratedProductHomeHeaderActionEntry } from '@platform/product-registry/types'
import { productHomeHeaderActions } from '@products/generated/shellRegistry'
import { ConfigProvider, theme as antdTheme } from 'antd'
import { createElement, Fragment, useEffect, useState, type ComponentType } from 'react'

type LoadedAction = Readonly<{ id: string; component: ComponentType }>

/** 首页是固定深色岛：页头动作无论应用当前主题是深是浅，都按岛的底色与主色渲染。 */
export const HOME_HEADER_ANTD_THEME = Object.freeze({
  algorithm: antdTheme.darkAlgorithm,
  token: Object.freeze({ colorPrimary: '#3dfff0' })
})

function componentOf(module: unknown, exportName: string | undefined): ComponentType | undefined {
  if (module === null || (typeof module !== 'object' && typeof module !== 'function')) return undefined
  const candidate = (module as Record<string, unknown>)[exportName ?? 'default']
  if (typeof candidate === 'function') return candidate as ComponentType
  if (typeof candidate === 'object' && candidate !== null && '$$typeof' in candidate) {
    return candidate as ComponentType
  }
  return undefined
}

const sortedEntries = (): readonly GeneratedProductHomeHeaderActionEntry[] =>
  [...(productHomeHeaderActions as readonly GeneratedProductHomeHeaderActionEntry[])]
    .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id))

export function HomeHeaderActionsMount(): React.ReactElement {
  const [actions, setActions] = useState<readonly LoadedAction[]>([])

  useEffect(() => {
    let cancelled = false
    const entries = sortedEntries()
    if (entries.length === 0) {
      setActions([])
      return undefined
    }
    void Promise.all(entries.map(async (entry) => {
      try {
        const module = await entry.load()
        const component = componentOf(module, entry.exportName)
        if (component === undefined) {
          console.warn('[home] header action export missing', {
            productId: entry.productId,
            id: entry.id,
            exportName: entry.exportName ?? 'default'
          })
          return undefined
        }
        return { id: entry.id, component }
      } catch (error) {
        console.warn('[home] header action failed to load', {
          productId: entry.productId,
          id: entry.id,
          error: error instanceof Error ? error.message : String(error)
        })
        return undefined
      }
    })).then((loaded) => {
      if (cancelled) return
      // 整份声明要么全画、要么不画（不半加载）：任一贡献失败就空槽。
      if (loaded.some((entry) => entry === undefined)) {
        setActions([])
        return
      }
      setActions(loaded as readonly LoadedAction[])
    })
    return () => {
      cancelled = true
    }
  }, [])

  if (actions.length === 0) return <></>
  return (
    <ConfigProvider theme={HOME_HEADER_ANTD_THEME}>
      {actions.map((action) => (
        <Fragment key={action.id}>{createElement(action.component)}</Fragment>
      ))}
    </ConfigProvider>
  )
}
