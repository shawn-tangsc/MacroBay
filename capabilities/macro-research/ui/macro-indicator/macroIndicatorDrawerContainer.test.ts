import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

/**
 * 抽屉正文的容器查询锚点必须是**我们自己的类**（平台 `Drawer` 的 `bodyClassName`），
 * 不再依赖 antd 的 `.ant-drawer-body`。日历/当日事件两列收放已随区域删除（用户 2026-12-25），
 * 这里只保留锚点与正文内距的守卫。
 */
const drawerCss = readFileSync(new URL('./macroIndicatorDrawer.css', import.meta.url), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')

const rules = (css: string): readonly Readonly<{ selector: string; body: string }>[] =>
  [...css.matchAll(/([^{}]+)\{([^}]*)\}/gu)].map((match) => ({ selector: match[1]!.trim(), body: match[2]! }))

describe('the drawer body is its own query container', () => {
  it('declares the container on our own class', () => {
    const body = rules(drawerCss).find((rule) => rule.selector === '.mk-drawer .mk-drawer__body')
    expect(body?.body).toContain('container-type: inline-size')
    expect(body?.body).toContain('container-name: mk-drawer')
    expect(drawerCss).not.toContain('.ant-drawer-body')
    expect(body?.body).toContain('padding: 16px')
    expect(body?.body).not.toContain('14px')
  })

  it('passes that class to the platform drawer instead of relying on antd internals', () => {
    const source = readFileSync('capabilities/macro-research/ui/macro-indicator/MacroIndicatorDrawer.tsx', 'utf8')
    expect(source).toMatch(/<Drawer[\s\S]*?bodyClassName="mk-drawer__body"/u)
    expect(source).toMatch(/<Drawer[\s\S]*?contentPadding="flush"/u)
  })
})
