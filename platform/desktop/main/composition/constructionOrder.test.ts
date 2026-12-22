import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const mainDir = resolve(__dirname, '..')
const appSource = readFileSync(join(mainDir, 'app.ts'), 'utf8')

describe('composition call site', () => {
  it('runs the composition exactly once, after the userData override', () => {
    // 唯一调用点：读应用名/数据目录的构造不许放模块体，只能由接缝执行之后调用一次。
    const callSites = appSource.match(/createPlatformCore\(\{/g) ?? []
    expect(callSites).toHaveLength(1)
    expect(appSource.indexOf("app.setPath('userData'")).toBeGreaterThan(-1)
    expect(appSource.indexOf("app.setPath('userData'")).toBeLessThan(appSource.indexOf('createPlatformCore({'))
    expect(appSource.indexOf("app.setName(")).toBeLessThan(appSource.indexOf('createPlatformCore({'))
  })

  it('calls the five slice factories once each, in dependency order, after the seam', () => {
    const callSites = {
      platformCore: 'createPlatformCore({',
      repositories: 'createRepositories({',
      agentRuntime: 'createAgentRuntime({',
      channelsAndJobs: 'createChannelsAndJobs({',
      assistantsAndRuntimes: 'createAssistantsAndRuntimes({'
    } as const
    const indexes = Object.fromEntries(
      Object.entries(callSites).map(([name, marker]) => {
        const matches = appSource.match(new RegExp(marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) ?? []
        expect(matches, `${name} must be called exactly once`).toHaveLength(1)
        return [name, appSource.indexOf(marker)]
      })
    ) as Record<keyof typeof callSites, number>
    // 接缝之后：应用名与 userData 先定，再建任何会读路径的东西。
    const seam = appSource.indexOf("app.setPath('userData'")
    expect(seam).toBeGreaterThan(-1)
    for (const [name, index] of Object.entries(indexes)) {
      expect(index, `${name} must run after the userData seam`).toBeGreaterThan(seam)
    }
    // 依赖方向：后一片可以拿先一片的产出，反过来不行。
    const order: (keyof typeof callSites)[] = ['platformCore', 'repositories', 'agentRuntime', 'channelsAndJobs', 'assistantsAndRuntimes']
    for (let i = 1; i < order.length; i += 1) {
      expect(indexes[order[i]]).toBeGreaterThan(indexes[order[i - 1]])
    }
  })

  it('keeps app-level facts out of the composition modules', () => {
    const offenders: string[] = []
    for (const name of readdirSync(__dirname)) {
      if (!name.endsWith('.ts') || name.endsWith('.test.ts')) continue
      const source = readFileSync(join(__dirname, name), 'utf8')
      if (appFactUsages(source).length > 0) offenders.push(name)
    }
    expect(offenders).toEqual([])
  })

  /**
   * 判据是**使用处**，不是「文本里出现过」：注释里写 `app.getPath('userData')` 解释一件事
   * 不该被判红（`dshComposition.ts` 2026-12-04 就这么误红过一次）。反过来，真的调用一眼就要抓住。
   */
  it('judges app-level facts by usage, not by mentions in comments', () => {
    // 注释与字符串里的提及：不算。
    expect(appFactUsages("// app.getPath('userData') is decided by the seam\nconst x = 'app.getName()'")).toEqual([])
    // 真正的属性访问：算，且点名是哪一个。
    expect(appFactUsages("const dir = app.getPath('userData')")).toEqual(['getPath'])
    expect(appFactUsages('if (app.isPackaged) { run() }')).toEqual(['isPackaged'])
    // 别的对象上的同名方法不算（`other.getPath()` 不是 app 的事实）。
    expect(appFactUsages("const dir = other.getPath('userData')")).toEqual([])
  })
})

/** 这一份源码里对 app 级事实的**真实使用**（AST 属性访问），注释与字符串一律不算。 */
function appFactUsages(source: string): string[] {
  const file = ts.createSourceFile('composition-module.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const usages: string[] = []
  const walk = (node: ts.Node): void => {
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'app' &&
      (APP_FACTS as readonly string[]).includes(node.name.text)
    ) {
      usages.push(node.name.text)
    }
    ts.forEachChild(node, walk)
  }
  walk(file)
  return usages
}

const APP_FACTS = ['getPath', 'getName', 'isPackaged'] as const
