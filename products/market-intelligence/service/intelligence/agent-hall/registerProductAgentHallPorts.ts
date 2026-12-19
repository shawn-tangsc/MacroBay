/**
 * 产品装配期的殿端口注册（B1）：名册只注册一次（平台从同一份派生写权限与显示名单）；
 * 读口只在平台还没人注册时登记一次（平台 IPC handler 只转发）。
 */
import { currentAgentHallReadPorts, registerAgentHallReadPorts } from '@platform/agent-hall/contracts/readPorts'
import { currentAgentRoster, registerAgentRoster } from '@platform/agent-hall/contracts/rosterRegistry'
import { currentHallRecordVerdictPort, registerHallRecordVerdictPort } from '@platform/agent-hall/contracts/verdict'
import { currentAgentHallCopyPort, registerAgentHallCopyPort } from '@platform/agent-hall/contracts/copy'
import { capabilityRegistryAgentRoster } from '@platform/agent-hall/contracts/capabilityRoster'
import { ensureProductActorDirectory } from './actorDirectory'

import { currentPostRunSourceReader } from '@capabilities/we-media'
import { currentWorkLogActivity } from '../store/workLogActivity'
import type { WorkLogStore } from '../store/workLogStore'
import { resolveProductOrSentimentTextKey } from '../../../desktop/shared/i18n/productTextTable'
import { createHallRecordVerdictPort } from './hallVerdict'

export function ensureProductAgentHallPorts(
  store: Pick<WorkLogStore, 'list' | 'detail' | 'statusSummary' | 'completeness'>
): void {
  ensureProductActorDirectory()
  // 显示名册从能力注册表构建（当前只有 event-watch / we-media 两包）；写校验名册仍用产品旧表。
  if (currentAgentRoster() === undefined) registerAgentRoster(capabilityRegistryAgentRoster)
  if (currentAgentHallCopyPort() === undefined) {
    registerAgentHallCopyPort({
      resolve: (language, key, params) => {
        const text = resolveProductOrSentimentTextKey(language, key, params)
        return text === '' || text === key ? null : text
      }
    })
  }
  if (currentHallRecordVerdictPort() === undefined) {
    registerHallRecordVerdictPort(
      createHallRecordVerdictPort({
        readPostSource: () => currentPostRunSourceReader(),
        latestItemOf: (workKey) => {
          try {
            const latest = store.detail(workKey).items.at(-1)
            return latest === undefined ? undefined : { status: latest.status, ...(latest.payload === undefined ? {} : { payload: latest.payload }) }
          } catch {
            return undefined
          }
        }
      })
    )
  }
  if (currentAgentHallReadPorts() !== undefined) return
  registerAgentHallReadPorts({
    // 产品的存储口还带着旧窄类型（ZodiacActorKey）；平台读口收的是名册开放的 string[]，形状相同。
    list: (input) => store.list(input as never),
    detail: (workKey) => store.detail(workKey),
    statusSummary: (input) => store.statusSummary(input),
    completeness: (input) => store.completeness(input),
    activity: () => currentWorkLogActivity()?.snapshot()
  })
}
