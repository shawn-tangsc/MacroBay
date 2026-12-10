import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

/**
 * 2026-12-10 真机事故：`ask_bot` 能力被赋给了**小道童一卦**，不是祖师爷——接线里用了 `CHIEF_NAME`
 * 去找「当前 bot」，祖师爷手里因此没有 `ask_bot`，只能继续 `delegate_work`，手机收不到第二句。
 *
 * 这条守卫钉的是「按谁的名字解析」：必须是频道应答那只（`CHANNEL_BOT_NAME`），
 * 不是主 Bot。源码级断言替代不了行为用例，但这条错一旦写回，行为用例要起一整套 DSH 才看得见，
 * 而它已经在真机上错过一次。
 */
const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'askBotCapabilityWiring.ts'), 'utf8')

describe('ask_bot 能力只赋给频道应答角色', () => {
  it('解析当前 bot 用的是 CHANNEL_BOT_NAME，不是 CHIEF_NAME', () => {
    expect(source).toContain('CHANNEL_BOT_NAME')
    expect(source).not.toContain('CHIEF_NAME')
    expect(source).toContain('bot.name === CHANNEL_BOT_NAME')
  })

  it('能力项拿到的 botId 来自那次解析（不是遍历或写死 id）', () => {
    expect(source).toContain('provisionAskBotCapability({ post: poster.post, endpoint, channelBotId, log })')
    expect(source).not.toMatch(/provisionAskBotCapability\([^)]*session-[0-9a-f-]{36}/)
  })
})
