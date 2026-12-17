/**
 * 产品侧的详情注册薄壳（B2b）：注册表本体已搬平台 `platform/agent-hall/desktop/detailRegistry`。
 * 业务详情页仍从这个路径 import（B3 再收），实际登记进平台的两张表——壳的抽屉读同一份。
 */
import type { HallDetailRenderer as DetailContentRenderer } from '@platform/agent-hall/desktop/detailRegistry'
import {
  hallDetailKindOf,
  hallDetailLayerOf,
  listHallDetailKinds,
  registerHallDetailContent,
  registerHallDetailDefault,
  resetHallDetailContentsForTest,
  resolveHallDetailContent,
  resolveHallDetailDefault
} from '@platform/agent-hall/desktop/detailRegistry'
import type { WorkLogDetail } from '@platform/agent-hall/read/workLogShapes'
import { agentRoles } from '../../../../contracts/agentRoles'

export type { DetailContentRenderer }

/** 详情属于哪一类：取这一条工作的**所属主代理人**（小弟的行开主人页）。 */
export function detailKindOf(detail: WorkLogDetail): string {
  const actorKey = detail.items[0]?.actorKey
  const leadOf = (key: string): string | undefined => agentRoles.find((entry) => entry.agentId === key)?.ownerAgentId
  return hallDetailKindOf(actorKey, leadOf)
}

export const registerZodiacHallDetailDefault = registerHallDetailDefault
export const registerZodiacHallDetailContent = registerHallDetailContent
export const resolveZodiacHallDetailContent = resolveHallDetailContent
export const resolveZodiacHallDetailDefault = resolveHallDetailDefault
export const resetZodiacHallDetailContentsForTest = resetHallDetailContentsForTest
export const listZodiacHallDetailKinds = listHallDetailKinds
export const zodiacHallDetailLayerOf = hallDetailLayerOf
