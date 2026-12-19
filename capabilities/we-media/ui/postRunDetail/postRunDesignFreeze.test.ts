// @vitest-environment node
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * **用户设计好的样式，不许顺手动**（用户 2026-12-13：「我之前的样式什么的，绝对保证一直了吗？
 * 好不容易设计出来的，不允许你乱改」）。
 *
 * 发稿单那一页（`PostRunDetailBody.tsx`）与它的样式表（`postRunDetail.css`）是设计定稿。
 * 后来「生成帖子」这条线只能**import 现成零件与同一份 CSS**，不许改这两个文件、不许复制一份。
 *
 * 守卫方式：钉住这两个文件的 sha256。谁改了这两份文件，这里立刻红——
 * 不是因为永远不会改，而是改之前必须先说服用户，然后连同这个哈希一起改。
 *
 * ## 变更记录（每次换哈希都在这里留一行，写清谁批的、为什么）
 * - 2026-12-19 · 用户定（原话「演示/示例相关代码全部删除」）· 删掉发稿单抽屉的「演示数据」功能：
 *   `PostRunDetailBody.tsx` 去掉 `demo` props/分支与 `data-demo` 属性（真实数据路径不变），
 *   `postRunDetail.css` 删掉只服务 demo 的 `.post-run__demo` 规则（其他样式未动）。
 * - 2026-12-18 · 用户同意（原话「怎么不搬？」）＋ 界面设计复签见群记录 · 两个详情页搬进
 *   `capabilities/we-media/ui/`：改的是 3 行 import（`WorkLogDetail` 取 `@platform/agent-hall`、`shortOrderId`
 *   取平台同名实现、契约改相对路径）＋ 1 行读口（`createWorkLogClient()` → `currentPostDetailClient()`）
 *   ＋ 角色名判据 `allAgentRoles` → `isPostAgentName`（装配期由产品注入同一张名册，行为不变）；
 *   组件结构/文案/样式一个字节未动（CSS 哈希 `ccee22…` 未变，可据此核零视觉变化）。
 * - 2026-12-15 · Chief 转界面设计签字（通过）· 删掉 `PostRunDetailBody.tsx` 里逐按钮的
 *   `autoInsertSpace={false}`：应用级 `ConfigProvider button={WINDOW_ANTD_BUTTON_CONFIG}` 已全局关闭它，
 *   两条真实路径下 0 可见变化（`postRunDetail.css` 未动，哈希不变）。
 */
const PINNED: Readonly<Record<string, string>> = Object.freeze({
  'PostRunDetailBody.tsx': '2e30a984d79672a1761b212f5fa5e9411c1725f905674ee1e34f9af7c993d70f',
  'postRunDetail.css': '4529bd2a893a1f1ce375089729cbdce7945f2e6df486a8692844589958ef1279'
})

const fileOf = (name: string): string => join(__dirname, name)

describe('发稿单详情与样式：设计定稿不许顺手动', () => {
  for (const [name, expected] of Object.entries(PINNED)) {
    it(`${name} 与设计定稿逐字节一致`, () => {
      const actual = createHash('sha256').update(readFileSync(fileOf(name))).digest('hex')
      expect(actual, `${name} 被改过：样式是用户设计定稿，改它必须先经用户同意并同笔更新本守卫的哈希`).toBe(expected)
    })
  }

  it('能力包 ui/ 与产品殿目录都只有这一份 CSS 定义 post-run__ 类（不许复制第二份样式表）', () => {
    // 搬家后本文件在能力包里：两处都要扫——包内 ui/ 与产品殿目录（旧位置）。
    const roots = [
      join(__dirname, '..'),
      join(__dirname, '../../../../products/market-intelligence/desktop/pages/intelligence/zodiacHall')
    ]
    const offenders: string[] = []
    for (const root of roots) walkCss(root, offenders)
    expect(offenders, `这些 CSS 复制了发稿单的 post-run 类：${offenders.join(', ')}`).toEqual([])
  })
})

/** 递归找「定义 post-run__ 类」的非定稿 CSS；目录不存在就跳过（产品侧旧目录已搬走）。 */
function walkCss(dir: string, offenders: string[]): void {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) { walkCss(full, offenders); continue }
    if (!entry.name.endsWith('.css')) continue
    if (full === join(__dirname, 'postRunDetail.css')) continue
    if (readFileSync(full, 'utf8').includes('post-run__')) offenders.push(full)
  }
}
