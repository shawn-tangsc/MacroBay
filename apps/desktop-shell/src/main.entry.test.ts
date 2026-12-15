import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 入口不许再把引导失败吞成「未处理的 rejection」。
 *
 * 0.5.1 的安装包就从这里黑屏：`main.ts` 写的是 `void bootstrapDesktopApp(...)`，内置技能同步在引导中途
 * 抛了一次（`SKILL.md not found in …/Skills/product`），于是窗口停在 about:blank，既没有
 * `renderer-loaded`，也没有启动失败页，用户看到的是一整块纯黑。
 *
 * 判据钉在源码上，理由与 `bootOrder.test.ts` 相同：这条时间关系要真起 Electron 才跑得出来，
 * 而回归的形状非常具体——入口重新写回一个没有 `catch` 的 `bootstrapDesktopApp`。
 */

const ENTRY = readFileSync(join(process.cwd(), 'apps/desktop-shell/src/main.ts'), 'utf8')

describe('入口接住引导失败', () => {
  it('bootstrapDesktopApp 的返回值被 catch 住，交给兜底报告', () => {
    expect(ENTRY).toContain('bootstrapDesktopApp')
    expect(ENTRY, '入口必须用 .catch 接住引导失败').toContain('.catch(')
    expect(ENTRY, 'catch 里必须调用兜底报告（日志 + 启动失败页）').toContain('reportDesktopBootstrapFailureOnStartup')
  })

  it('不再出现没有 catch 的裸调用', () => {
    // `void bootstrapDesktopApp(` 后面紧跟 `)` 或 `;` 就是「没人接」的那个形状。
    expect(ENTRY).not.toMatch(/void\s+bootstrapDesktopApp\s*\([^)]*\)\s*;?\s*$/mu)
  })
})
