import { emitProductIpcEvent } from '@platform/desktop/ipc/productIpcEventBridge'
import {
  registerProductRunTerminalListener,
  runTerminalListeners,
  type RunTerminalListener
} from '@platform/desktop/main/runTerminalFanOut'

import { INTELLIGENCE_DATA_CHANGED_EVENT } from '../contracts/intelligenceDataChangedEvent'
import { createIntelligenceDataChangedEmitter, type DataChangedTarget } from './intelligenceDataChangedEmitter'

type RegisteredEmitter = Readonly<{
  productId: string
  capabilityId: string
  resolveTarget: (input: Readonly<{ handlerId: string; payload?: unknown }>) => DataChangedTarget | undefined
  listener: RunTerminalListener
}>

const registeredEmitters: RegisteredEmitter[] = []

/**
 * 把「采集写了库 → `intelligence.dataChanged`」接到平台运行终态扇出上。
 *
 * 作业→源/面板的映射归登记作业的一方；这里只做事件接线，产品 id 与映射解析由装配方注入。
 *
 * 幂等：能力 configure 与旧产品装配可能各调一次（同一 productId 与同一 resolveTarget），
 * 只挂一个监听器；平台监听表在测试里被清空后会重新挂上。
 */
export function registerIntelligenceDataChangedEvents(
  productId: string,
  capabilityId: string,
  deps: Readonly<{
    resolveTarget: (input: Readonly<{ handlerId: string; payload?: unknown }>) => DataChangedTarget | undefined
  }>
): void {
  const existing = registeredEmitters.find(entry =>
    entry.productId === productId && entry.capabilityId === capabilityId && entry.resolveTarget === deps.resolveTarget)
  if (existing !== undefined && runTerminalListeners().includes(existing.listener)) return
  const listener = createIntelligenceDataChangedEmitter({
    capabilityId,
    resolveTarget: deps.resolveTarget,
    emit: (payload) => { emitProductIpcEvent(productId, INTELLIGENCE_DATA_CHANGED_EVENT, payload) }
  })
  const entry: RegisteredEmitter = { productId, capabilityId, resolveTarget: deps.resolveTarget, listener }
  if (existing === undefined) registeredEmitters.push(entry)
  else registeredEmitters[registeredEmitters.indexOf(existing)] = entry
  registerProductRunTerminalListener(listener)
}
