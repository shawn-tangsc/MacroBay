import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * 源码级守卫：composition 必须**经由 builder 与 startup 入口**做 ready 之后的维护。
 *
 * 为什么需要它：2026-12-05 真机事故是「接线漏传 existingBots」，用例当时全绿，因为用例直接调的是
 * roster 函数、自己把入参造齐了。上一笔补了 `buildRosterRunInput` + 断言它的返回键，但**没有人保证
 * composition 真的走 builder** —— 将来有人图省事在 onReady 里手写那七个字段，测试照样全绿，
 * 同一个 bug 会第二次发生。这条守卫就是堵这个洞（与「读源码断言选择器仍在」同类，不新造机制）。
 *
 * 2026-12-10 起 ready 维护收进 `dshDsBotStartupOnce`（先清会话、再建角色），
 * 于是「走 builder」与「先清后建」两件事都改在那一份源码上断言，composition 只允许有那一次调用。
 */

const read = (relative: string): string => readFileSync(join(process.cwd(), relative), 'utf8')
const compositionSource = read('platform/desktop/main/composition/dshComposition.ts')
const startupSource = read('platform/ai/agent/frameworks/dsh/dshDsBotStartupOnce.ts')

/** 取出 `ensureDsBotRoster({ ... })` 那次调用的实参文本（到第一个 `})` 为止，够断言用）。 */
function ensureCallArgs(source: string): string {
  const match = /ensureDsBotRoster\(\{([\s\S]*?)\}\)/.exec(source)
  return match?.[1] ?? ''
}

describe('接线源码守卫：ready 维护只经由 startup 入口', () => {
  it('composition 的 onReady 调用了 startup 入口', () => {
    expect(compositionSource).toContain('void runDsBotStartupOnce(')
  })

  it('composition 里不再自己建角色（否则顺序与「每进程一次」都会绕开）', () => {
    expect(compositionSource).not.toContain('ensureDsBotRoster(')
    expect(compositionSource).not.toContain('buildRosterRunInput(')
  })

  it('startup 里调 roster 必须经由 builder', () => {
    expect(startupSource).toContain('buildRosterRunInput(')
    const args = ensureCallArgs(startupSource)
    expect(args.length).toBeGreaterThan(0)
    // 必须展开 builder 的返回值
    expect(args).toContain('...rosterInput')
    // 这几个字段一旦在手写形状里出现，就说明绕过了 builder
    for (const field of ['existingBots', 'chiefRename', 'chiefInstructions', 'rosterMap', 'onRosterMap']) {
      expect(args).not.toContain(`${field}:`)
    }
  })
})

/**
 * 源码级守卫：启动时清产品 bot 的会话，必须在建角色之前发生，且每个进程只清一遍。
 *
 * 为什么需要它：删掉 `resetProductBotSessionsFromRoster(` 那一行，重置模块自己那 6 条用例照样全绿
 * ——因为它们直接调函数。用户要的是「每次启动清一遍」，没有这条守卫就等于没接线。
 */
/** 取一个 `export async function <name>(` 到下一个 `\n}` 的函数体文本（源码级守卫用）。 */
function bodyOf(source: string, name: string): string {
  const start = source.indexOf(`function ${name}(`)
  expect(start).toBeGreaterThan(-1)
  const end = source.indexOf('\n}', start)
  expect(end).toBeGreaterThan(start)
  return source.slice(start, end)
}

/**
 * 源码级守卫：启动**只补缺**，重置只走手动、且只动一个角色。
 *
 * 用户 2026-12-10：每次重启不许再删/重建；重置是逐行手动动作，而且不删 bot（改名 + 新建）。
 */
describe('接线源码守卫：启动只补缺，重置已整个删除（用户 2026-12-13）', () => {
  it('启动路径没有任何重建：不调退役、不删 bot、拿不到「要重置的角色」', () => {
    const entry = bodyOf(startupSource, 'runDsBotStartupOnce')
    const inner = bodyOf(startupSource, 'runDsBotStartupOnceInner')
    for (const body of [entry, inner]) {
      expect(body).not.toContain('resetProductBotSessions(')
      expect(body).not.toContain('retireRemovedRoleBots(')
      expect(body).not.toContain('delete-bot')
      expect(body).not.toContain('resetRoleSessionsNow')
    }
    expect(entry).toContain('runDsBotStartupOnceInner(deps)')
    // 补缺仍走 create-only：只建缺的那几只。
    expect(inner).toContain("mode: 'create-only'")
    expect(inner).toContain('diff.isClean')
  })

  it('重置函数与它的入口都不在了：源码里搜不到删旧建新', () => {
    expect(startupSource).not.toContain('export async function resetRoleSessionsNow(')
    expect(startupSource).not.toContain('export function previewRoleReset(')
    expect(compositionSource).not.toContain('previewReset')
    expect(compositionSource).not.toContain('resetRoleSessionsNow')
  })

  it('每个进程只跑一次（有闸，且跳过时留日志）', () => {
    expect(startupSource).toContain('doneThisProcess')
    expect(startupSource).toContain('already-done-this-process')
  })

  it('名单来自预置清单，不是手写的角色数组', () => {
    expect(startupSource).not.toContain('plans: [')
    expect(compositionSource).not.toContain('plans: [')
  })
})
