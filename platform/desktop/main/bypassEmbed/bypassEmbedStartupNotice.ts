/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 让旁路首启不弹它的「预览版说明」（`WelcomeNotice`）。
 *
 * 机制是从它自己的构建产物里核出来的，不是猜的（`@deepseek-ai/dsh-client-ui-settings-models` 与
 * `@deepseek-ai/dsh-web-app/onboarding-copy`）：
 *
 *   const WELCOME_NOTICE_SETTINGS_NAMESPACE = 'ui-settings-general'
 *   const WELCOME_NOTICE_ACK_FIELD = 'welcomeNoticeVersion'
 *   const WELCOME_NOTICE_VERSION = '2026-09-28.1'
 *   acknowledged = scope.value?.['welcomeNoticeVersion'] === '2026-09-28.1'
 *
 * 而 `@deepseek-ai/dsh-settings` 的说明写明：这一层的写入**落在当前 profile 的 Cordis patch 上**
 * （“Changes persist through the active profile's Cordis patch”）。所以这是一行覆盖层条目：
 *
 *   - id: ui-settings-general
 *     config:
 *       welcomeNoticeVersion: '2026-09-28.1'
 *
 * 实测（`dsh --profile web --dump-config`）：这一行会被组合进 `ui-settings-general` 的 config，
 * 客户端读到的就是「已确认」。
 *
 * 三条自我约束（与预置智能体、工作区目录同一套规矩）：
 *  - **幂等**：块在且内容一致就一个字节不写；
 *  - **不覆盖用户改过的**：覆盖层里已经有 `ui-settings-general` 这一行（他自己或它的设置页写过），
 *    我们**不写**——那种情况下他可能刚看过说明，或者它刚升了一版说明版本，都不该被我们按回去；
 *  - **失败不静默**：写不进去返回具名原因，页面不为它起不来（最坏结果是首启弹一次说明）。
 *
 * ## 换壳后作废（2026-12-05）
 *
 * 团队形态（ds-bot）的 bundle patch 会把 `ui-settings-general` 整条 `disabled: true`——它的设置壳
 * 顶掉了 DSH 自带的设置页。所以打开 `bypassEmbedDsBot` 那个开关以后，这里写的「已看过」**不再起作用**，
 * 首启说明随那条设置条目一起被禁用。现在这一套还用它，所以**不删**；换壳那一笔要把它一起清掉。
 *
 * 这是**盖它的首启界面**的做法：它升级后若改了命名空间、字段名或版本串，失效表现是
 * 「首次启动又弹一次说明」——只此而已，不影响任何功能。
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** 它的设置命名空间（也就是 profile 里那个条目的 id）。 */
export const WELCOME_NOTICE_ENTRY_ID = 'ui-settings-general'
/** 它记「已确认版本」的字段名。 */
export const WELCOME_NOTICE_ACK_FIELD = 'welcomeNoticeVersion'
/**
 * 它客户端里比较的那一个精确版本串（2026-12-04 装的这一版）。
 *
 * 它自己的注释写着「只在说明实质变化、且希望所有人再看一次时才改动这个值」——所以换了值就是它
 * 想让用户再看一次；我们的块会跟着换（重写），但**只在我们自己写的那块里换**。
 */
export const WELCOME_NOTICE_VERSION = '2026-09-28.1'

export const NOTICE_BLOCK_BEGIN = '# ── 观潮首启说明（由观潮写入：旁路默认不显示它的产品说明）──'
export const NOTICE_BLOCK_END = '# ── 观潮首启说明结束 ──'

export function buildNoticeBlock(): string {
  return [
    NOTICE_BLOCK_BEGIN,
    `- id: ${WELCOME_NOTICE_ENTRY_ID}`,
    '  config:',
    `    ${WELCOME_NOTICE_ACK_FIELD}: ${JSON.stringify(WELCOME_NOTICE_VERSION)}`,
    NOTICE_BLOCK_END,
    ''
  ].join('\n')
}

export type NoticeWriteResult = 'written' | 'already' | `skipped: ${string}` | `failed: ${string}`

export function ensureStartupNoticeAcknowledged(input: {
  dshHome: string
  profile?: string
}): NoticeWriteResult {
  const profile = input.profile ?? 'web'
  const file = join(input.dshHome, 'profiles', profile, 'cordis.patch.yml')

  let existing = ''
  try {
    if (existsSync(file)) existing = readFileSync(file, 'utf8')
  } catch (error) {
    return `failed: read ${error instanceof Error ? error.message : String(error)}`
  }

  const block = buildNoticeBlock()
  const begin = existing.indexOf(NOTICE_BLOCK_BEGIN)
  const end = existing.indexOf(NOTICE_BLOCK_END)

  let next: string
  if (begin >= 0 && end > begin) {
    // 我们的块在：内容一样就一个字节不写；版本串变了就换掉我们这一块（不碰别处）。
    const current = existing.slice(begin, end + NOTICE_BLOCK_END.length)
    if (current === block.trimEnd()) return 'already'
    const before = existing.slice(0, begin).trimEnd()
    const after = existing.slice(end + NOTICE_BLOCK_END.length).replace(/^\s*\n/, '').trim()
    next = [before, block.trimEnd(), after].filter((part) => part.length > 0).join('\n') + '\n'
  } else if (hasEntryRow(existing, WELCOME_NOTICE_ENTRY_ID)) {
    // 覆盖层里已经有这一行的覆盖（他自己或它的设置页写过）：不动，按「用户改过的不覆盖」。
    return 'skipped: entry-owned'
  } else {
    const base = existing.trim().length === 0 || existing.trim() === '[]' ? '' : `${existing.trimEnd()}\n`
    next = `${base}${block}`
  }

  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    writeFileSync(file, next, 'utf8')
  } catch (error) {
    return `failed: write ${error instanceof Error ? error.message : String(error)}`
  }

  // 读回校验：字段与版本串真的在里面（写不进去绝不当成功）。
  try {
    const readBack = readFileSync(file, 'utf8')
    if (!readBack.includes(WELCOME_NOTICE_BLOCK_FIELD_LINE())) return 'failed: read-back missing'
    return 'written'
  } catch (error) {
    return `failed: read-back ${error instanceof Error ? error.message : String(error)}`
  }
}

const WELCOME_NOTICE_BLOCK_FIELD_LINE = (): string =>
  `    ${WELCOME_NOTICE_ACK_FIELD}: ${JSON.stringify(WELCOME_NOTICE_VERSION)}`

/** 覆盖层里是否已经有这一条**覆盖行**（不是我们块里的那一行）。 */
function hasEntryRow(text: string, entryId: string): boolean {
  const pattern = new RegExp(`^-\\s*id:\\s*['"]?${entryId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]?\\s*$`, 'm')
  return pattern.test(text)
}
