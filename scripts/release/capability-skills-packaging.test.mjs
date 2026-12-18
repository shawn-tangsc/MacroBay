import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 能力包的技能目录要逐条进包。运行时那边（`platform/ai/agent/frameworks/dsh/capabilitySkillsRoots.ts`）
 * 扫描 `<resources>/skills/capabilities/<id>`，所以打包必须**每个能力包一条显式 `extraResources`**：
 *
 *   - from: capabilities/<id>/skills
 *     to:   skills/capabilities/<id>
 *
 * 为什么不许一条通配 `from: capabilities/<星号>/skills → to: skills/capabilities`：electron-builder 把
 * 多个来源拷进同一个目标目录时是**按拷贝顺序静默覆盖**——两个能力包里有同名技能，装出来的包里只剩
 * 后拷的那一份，界面上看不出来、日志里也没有一句。显式一条一条写，撞名才会当场红。
 *
 * 两个方向都要查：
 *   ① 仓库里存在 `capabilities/<id>/skills` ⇒ yml 必须有对应条目（漏了 = 装出来少技能）；
 *   ② yml 有条目 ⇒ 来源目录必须存在（目录被删/改名后残留条目 = 打出一个空目标，静默少技能）。
 */

const REPO = process.cwd()
const YML = readFileSync(join(REPO, 'electron-builder.yml'), 'utf8')

/**
 * 已声明但来源尚未落库的条目：**必须是「键 + 理由」，且来源一出现就红**（见下面的用例）。
 * 今天的唯一一条：we-media 搬迁的 W5 技能目录还没建出来（Chief 2026-12-18 派的打包前置）。
 * 白名单不许长长——它只允许在「另一条线正在落库」的窗口里存在。
 */
const PENDING_SOURCES = new Map([
  [
    'capabilities/we-media/skills',
    'we-media 搬迁 W5：技能目录尚未落库（2026-12-18 派单），落库后必须删掉这条例外'
  ]
])

const ENTRY = /^\s{2}- from: (.+?)\s*$\n\s{4}to: (.+?)\s*$/gmu

/** `extraResources` 的 from → to 条目。 */
function extraResources(ymlText) {
  const entries = new Map()
  for (const match of ymlText.matchAll(ENTRY)) entries.set(match[1].trim(), match[2].trim())
  return entries
}

/** 仓库里真实存在的 `capabilities/<id>/skills`（只看一层，`<id>` 不允许带斜杠）。 */
function existingCapabilitySkillDirs(root) {
  const base = join(root, 'capabilities')
  if (!existsSync(base)) return []
  return readdirSync(base, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(base, entry.name, 'skills')))
    .map((entry) => `capabilities/${entry.name}/skills`)
    .sort()
}

/** 一条能力技能条目的目标目录：`skills/capabilities/<id>`。 */
function expectedTarget(source) {
  const id = source.split('/')[1]
  return `skills/capabilities/${id}`
}

/**
 * 对账（纯函数，便于用夹子把两个方向都跑红）：
 * @param ymlText 打包配置
 * @param existingDirs 仓库里存在的 `capabilities/<id>/skills`
 * @param pending 已声明、来源暂缺的条目
 */
export function capabilitySkillsProblems(ymlText, existingDirs, pending = new Map()) {
  const entries = extraResources(ymlText)
  const problems = []
  const capabilitySources = [...entries.keys()].filter(
    (from) => from.startsWith('capabilities/') && from.endsWith('/skills')
  )

  // ③ 通配一定挡住：它会把多个来源拷进同一个目录，撞名静默覆盖。
  for (const from of [...entries.keys()]) {
    if (/^capabilities\/\*(\/|$)/u.test(from) || from.includes('*')) {
      problems.push(`通配来源不许用（会撞名静默覆盖）：from: ${from}`)
    }
  }

  // ① 存在的目录必须有条目（且目标对不对）。
  for (const source of existingDirs) {
    const to = entries.get(source)
    if (to === undefined) {
      problems.push(`缺打包条目：${source}（应 to: ${expectedTarget(source)}）`)
    } else if (to !== expectedTarget(source)) {
      problems.push(`打包目标不对：${source} 的 to 是 ${to}，应为 ${expectedTarget(source)}`)
    }
  }

  // 例外自己也要有对应条目：留着一条不对应任何 from 的例外，就是把「为什么允许」变成噪音。
  for (const source of pending.keys()) {
    if (!entries.has(source)) problems.push(`例外没有对应条目：${source}（要么补 from/to，要么删掉这条例外）`)
  }

  // ② 有条目就必须有来源；来源已在 PENDING 里的，一旦目录出现就要删例外。
  for (const source of capabilitySources) {
    const exists = existingDirs.includes(source)
    const isPending = pending.has(source)
    if (!exists && !isPending) {
      problems.push(`条目指向不存在的来源：${source}（目录被删或改名后会静默打空）`)
    }
    if (exists && isPending) {
      problems.push(`例外已过期：${source} 已经存在，请从 PENDING_SOURCES 里删掉`)
    }
  }

  return problems.sort()
}

describe('能力技能逐条进包（判据本身）', () => {
  const ymlWith = (entries) =>
    ['extraResources:', ...entries.flatMap(([from, to]) => [`  - from: ${from}`, `    to: ${to}`]), ''].join('\n')

  it('红：仓库有 capabilities/we-media/skills，配置里没有条目', () => {
    const problems = capabilitySkillsProblems(ymlWith([]), ['capabilities/we-media/skills'])
    expect(problems).toEqual(['缺打包条目：capabilities/we-media/skills（应 to: skills/capabilities/we-media）'])
  })

  it('红：有条目但来源不存在（目录被删/改名）', () => {
    const problems = capabilitySkillsProblems(
      ymlWith([['capabilities/we-media/skills', 'skills/capabilities/we-media']]),
      []
    )
    expect(problems).toEqual(['条目指向不存在的来源：capabilities/we-media/skills（目录被删或改名后会静默打空）'])
  })

  it('红：to 写错（少了 /<id>，所有能力包会拷进同一个目录）', () => {
    const problems = capabilitySkillsProblems(
      ymlWith([['capabilities/we-media/skills', 'skills/capabilities']]),
      ['capabilities/we-media/skills']
    )
    expect(problems).toEqual(['打包目标不对：capabilities/we-media/skills 的 to 是 skills/capabilities，应为 skills/capabilities/we-media'])
  })

  it('红：通配来源', () => {
    const problems = capabilitySkillsProblems(
      ymlWith([['capabilities/*/skills', 'skills/capabilities']]),
      ['capabilities/we-media/skills']
    )
    expect(problems).toContain('通配来源不许用（会撞名静默覆盖）：from: capabilities/*/skills')
  })

  it('绿：一条对一条', () => {
    const problems = capabilitySkillsProblems(
      ymlWith([['capabilities/we-media/skills', 'skills/capabilities/we-media']]),
      ['capabilities/we-media/skills']
    )
    expect(problems).toEqual([])
  })

  it('红：例外挂着但配置里没有对应条目（先声明的窗口期用错了）', () => {
    const problems = capabilitySkillsProblems(ymlWith([]), [], new Map([['capabilities/we-media/skills', '窗口期例外']]))
    expect(problems).toEqual(['例外没有对应条目：capabilities/we-media/skills（要么补 from/to，要么删掉这条例外）'])
  })

  it('红：例外过期（目录已经落库，PENDING 里还挂着）', () => {
    const problems = capabilitySkillsProblems(
      ymlWith([['capabilities/we-media/skills', 'skills/capabilities/we-media']]),
      ['capabilities/we-media/skills'],
      new Map([['capabilities/we-media/skills', '窗口期例外']])
    )
    expect(problems).toEqual(['例外已过期：capabilities/we-media/skills 已经存在，请从 PENDING_SOURCES 里删掉'])
  })
})

describe('仓库真实状态', () => {
  it('每个存在的能力技能目录都有显式条目，每条来源都说得通', () => {
    const problems = capabilitySkillsProblems(YML, existingCapabilitySkillDirs(REPO), PENDING_SOURCES)
    expect(problems, `能力技能打包配置对不上：\n${problems.join('\n')}`).toEqual([])
  })

  it('没有通配把多个能力包拷进同一个目录', () => {
    for (const from of extraResources(YML).keys()) {
      expect(from, `禁止通配来源（撞名静默覆盖）：${from}`).not.toContain('*')
    }
  })

  it('we-media 的那条是逐包显式写的，不是靠通配', () => {
    const entries = extraResources(YML)
    if (existsSync(join(REPO, 'capabilities/we-media/skills'))) {
      expect(entries.get('capabilities/we-media/skills')).toBe('skills/capabilities/we-media')
    } else {
      // 目录还没落库：条目先声明，但必须挂在带理由的例外里（上面的「仓库真实状态」用例会核）。
      expect(entries.get('capabilities/we-media/skills')).toBe('skills/capabilities/we-media')
      expect(PENDING_SOURCES.get('capabilities/we-media/skills')).toBeTruthy()
    }
  })
})
