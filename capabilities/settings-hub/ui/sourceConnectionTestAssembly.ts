/**
 * 来源连接测试的装配：把官方日历 provider 的连接探测（event-watch 持有）接到
 * data-sources 的 `testSourceConnection` 核心上，供设置页的 `sourceControl.testSourceConnection` 使用。
 *
 * 核心与失败码判据在 `@capabilities/data-sources/ui`；这里只负责注入事件能力提供的日历探测。
 */
import { macroCalendarProviderClient } from '@capabilities/event-watch/ui'

import {
  isNetworkConnectionFailure,
  testSourceConnection as testConnection,
  type SourceConnectionResult
} from '@capabilities/data-sources/ui'

export { isNetworkConnectionFailure, type SourceConnectionResult }

export async function testSourceConnectionWithCalendarProbe(
  source: Readonly<{ sourceId: string; kind: string }>
): Promise<SourceConnectionResult> {
  return testConnection(source, (sourceId) => macroCalendarProviderClient.testProviderConnection(sourceId as never))
}
