/**
 * 「按名字找 bot id」的唯一实现：不按 session id 硬编码，读的是 DSH 自己的 bot 存档。
 * 旧的「投递成功后延时 new-part」实验已清理，任务前换段统一走 `dshFreshPartBeforeTask.ts`。
 */

import { dshProcessAccess } from './dshProcessAccess.ts'
import { readBotsForRoster } from './dshDsBotRosterInputs.ts'

/** 按**名字**找 bot id（不硬编码 session id）：读的是 DSH 自己的 bot 存档。 */
export function findDshBotIdByName(botName: string): string | undefined {
  const home = dshProcessAccess()?.dshHome
  if (home === undefined) return undefined
  return readBotsForRoster(home).find((bot) => bot.name === botName)?.id
}
