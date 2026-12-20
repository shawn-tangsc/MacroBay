import { emitProductIpcEvent } from '@platform/desktop/ipc/productIpcEventBridge'
import { registerProductRunTerminalListener } from '@platform/desktop/main/runTerminalFanOut'

import { INTELLIGENCE_DATA_CHANGED_EVENT } from '../contracts/intelligenceDataChangedEvent'
import { createIntelligenceDataChangedEmitter, type DataChangedTarget } from './intelligenceDataChangedEmitter'

/**
 * 把「采集写了库 → `intelligence.dataChanged`」接到平台运行终态扇出上。
 *
 * 作业→源/面板的映射归登记作业的一方；这里只做事件接线，产品 id 与映射解析由装配方注入。
 */
export function registerIntelligenceDataChangedEvents(
  productId: string,
  deps: Readonly<{
    resolveTarget: (input: Readonly<{ handlerId: string; payload?: unknown }>) => DataChangedTarget | undefined
  }>
): void {
  registerProductRunTerminalListener(createIntelligenceDataChangedEmitter({
    productId,
    resolveTarget: deps.resolveTarget,
    emit: (payload) => { emitProductIpcEvent(productId, INTELLIGENCE_DATA_CHANGED_EVENT, payload) }
  }))
}
