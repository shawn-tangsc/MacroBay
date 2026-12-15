// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  BUILT_IN_BOT_NAMES, BUILTIN_DELETE_SELECTORS, BUILTIN_GROUP_NAMES, BYPASS_EMBED_BUILTIN_DELETE_CSS,
  BYPASS_EMBED_BUILTIN_DELETE_GUARD_JS, buildBuiltInDeleteGuardJs, isBuiltInBotName,
  menuBelongsToBuiltInBot, shouldHideMenuDangerItem
} from './bypassEmbedBuiltInBots.ts'
import { BYPASS_PRESETS } from './bypassEmbedPresets.ts'

/**
 * 「内置角色不许删」的判据（2026-12-05）。
 *
 * 这条的**唯一**风险不是没藏掉，是**藏错**：把用户自己建的 bot 的删除也藏掉，等于告诉他
 * 「你不能删自己的东西」，比「能删」更糟。所以每条断言都成对写：命中要藏、认不出要放。
 *
 * 两个入口：右键菜单（CSS，靠 aria-label 前缀）与 Bot 设置页（JS，读 .bt-bs-name 的文本）。
 * 后者只能用 JS——名字只在文本节点里，CSS 选不到；而 .bt-bs-danger 对每个 bot 都一样。
 */

function runGuard(): void {
  document.head.innerHTML = ''
  delete (window as unknown as { [key: string]: unknown }).__bypassBuiltInGuard
  new Function(BYPASS_EMBED_BUILTIN_DELETE_GUARD_JS)()
}

const settingsPage = (name: string): void => {
  document.body.innerHTML = `
    <div class="bt-bs">
      <div class="bt-bs-hero"><div class="bt-bs-who"><span class="bt-bs-name">${name}</span></div></div>
      <button class="bt-set-row bt-bs-row bt-bs-danger">删除 Bot</button>
    </div>`
}

const deleteRow = (): HTMLElement => document.querySelector(BUILTIN_DELETE_SELECTORS.pageDelete) as HTMLElement

beforeEach(() => {
  const state = window as unknown as { __bypassBuiltInGuardObserver?: { disconnect: () => void } }
  state.__bypassBuiltInGuardObserver?.disconnect()
  delete state.__bypassBuiltInGuardObserver
})

describe('内置名单：精确匹配，不做前缀', () => {
  it('名单里的每个角色都认（现在 = Chief + 十二生肖）', () => {
    for (const name of BUILT_IN_BOT_NAMES) expect(isBuiltInBotName(name)).toBe(true)
  })

  it('名字相近的用户 bot 不许误伤（「舆情分析师2」不是「舆情分析师」）', () => {
    expect(isBuiltInBotName('舆情分析师2')).toBe(false)
    expect(isBuiltInBotName('我的舆情分析师')).toBe(false)
    expect(isBuiltInBotName('')).toBe(false)
  })

  it('前后空格不影响判据（它渲染出来可能带空白）', () => {
    expect(isBuiltInBotName('  子鼠 · 行情观察台 ')).toBe(true)
  })
})

describe('右键菜单：按 aria-label 前缀认，带空格', () => {
  it('内置角色的菜单认得出来', () => {
    expect(menuBelongsToBuiltInBot('子鼠 · 行情观察台 的操作')).toBe(true)
    expect(menuBelongsToBuiltInBot('Chief 的操作')).toBe(true)
  })

  it('名字相近的菜单不许误伤', () => {
    expect(menuBelongsToBuiltInBot('舆情分析师2 的操作')).toBe(false)
  })

  it('读不到 label → 不认（fail-open）', () => {
    expect(menuBelongsToBuiltInBot(null)).toBe(false)
    expect(menuBelongsToBuiltInBot('')).toBe(false)
  })
})

describe('右键菜单：按菜单项文本判，角色删除与分组解散分开', () => {
  const item = (menuLabel: string | null, text: string) => shouldHideMenuDangerItem({
    menuLabel, itemClass: 'bt-danger', itemText: text
  })

  it('① 内置角色的「删除」→ 藏；自建角色 → 显示', () => {
    expect(item('子鼠 · 行情观察台 的操作', '删除')).toBe(true)
    expect(item('祖师爷 的操作', '删除')).toBe(true)
    expect(item('小道童一卦 的操作', '删除')).toBe(true)
    expect(item('我自己的 Bot 的操作', '删除')).toBe(false)
  })

  it('② 内置 12 个模块组的「解散分组」→ 藏', () => {
    for (const name of BUILTIN_GROUP_NAMES) {
      expect(item(`${name} 的操作`, '解散分组')).toBe(true)
    }
  })

  it('③ 非内置分组（残留的写手组/小弟组）→ 显示解散', () => {
    for (const name of ['白鳞 · 选题', '青鳞 · 快讯', '墨鳞 · 深度', '金鳞 · 盘口', '丑牛 · 小弟', '申猴 · 小弟']) {
      expect(item(`${name} 的操作`, '解散分组'), name).toBe(false)
    }
  })

  it('认不出动作 → 不藏（fail-open）；CSS 不再按 aria-label 前缀藏', () => {
    expect(item('子鼠 · 行情观察台 的操作', '置顶')).toBe(false)
    expect(BYPASS_EMBED_BUILTIN_DELETE_CSS).toBe('')
    expect(BYPASS_EMBED_BUILTIN_DELETE_GUARD_JS).toContain('isDissolve')
  })
})

describe('设置页：读名字再决定，认不出就放', () => {
  it('内置角色 → 删除行被藏，并记一条 page-builtin=yes', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    settingsPage('子鼠 · 行情观察台')
    runGuard()
    expect(deleteRow().style.display).toBe('none')
    expect(warn.mock.calls.map((call) => String(call[0]))).toContain('[bypass-embed] builtin-delete page-builtin=yes')
    warn.mockRestore()
  })

  it('用户自己建的 bot → 删除行照常显示（fail-open），记一条 page-builtin=no', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    settingsPage('我的研究助手')
    runGuard()
    expect(deleteRow().style.display).not.toBe('none')
    expect(warn.mock.calls.map((call) => String(call[0]))).toContain('[bypass-embed] builtin-delete page-builtin=no')
    warn.mockRestore()
  })

  /** 名字是用户可改的：改过名就失去保护——这是有意的取舍，不是漏判。 */
  it('内置角色被改名后 → 删除入口重新出现（看得见，不静默）', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    settingsPage('舆情小组')
    runGuard()
    expect(deleteRow().style.display).not.toBe('none')
    warn.mockRestore()
  })

  it('设置页没有删除行（主 Bot）→ 什么都不做，也不刷日志', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    document.head.innerHTML = ''
    document.body.innerHTML = '<div class="bt-bs"><span class="bt-bs-name">Chief</span></div>'
    runGuard()
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('探针带前缀与幂等标记（宿主只转发带前缀的那条）', () => {
    expect(BYPASS_EMBED_BUILTIN_DELETE_GUARD_JS).toContain('[bypass-embed]')
    expect(BYPASS_EMBED_BUILTIN_DELETE_GUARD_JS).toContain('__bypassBuiltInGuard')
    expect(buildBuiltInDeleteGuardJs()).toContain(JSON.stringify(BUILT_IN_BOT_NAMES))
    expect(buildBuiltInDeleteGuardJs()).toContain(JSON.stringify(BUILTIN_DELETE_SELECTORS))
  })
})

describe('守卫不许假绿', () => {
  it('名单必须覆盖全部预置角色 + 主 Bot 默认名（少一条 = 少保护一条，静默）', () => {
    for (const preset of BYPASS_PRESETS) expect(BUILT_IN_BOT_NAMES).toContain(preset.name)
    expect(BUILT_IN_BOT_NAMES).toContain('Chief')
  })

  it('名单没有重复（去重过；重复会多写一条一样的规则）', () => {
    expect(new Set(BUILT_IN_BOT_NAMES).size).toBe(BUILT_IN_BOT_NAMES.length)
  })

  /** 这条防「兜底兜过头」：真有一条规则不分名字地藏 bt-danger，用户 bot 就删不掉了。 */
  it('CSS 里不许出现不带名字的宽泛规则', () => {
    const lines = BYPASS_EMBED_BUILTIN_DELETE_CSS.split('\n').filter((line) => line.trim() !== '')
    for (const line of lines) expect(line).toContain('[aria-label^=')
  })

  it('guard 是纯函数式注入：不引用模块外的东西（toString 依赖）', () => {
    expect(buildBuiltInDeleteGuardJs()).not.toContain('import ')
    expect(buildBuiltInDeleteGuardJs()).toContain('const names = ')
  })
})
