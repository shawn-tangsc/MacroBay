/**
 * 产品侧薄装配（§4.1.10）：来源连接测试的核心在 `capabilities/data-sources/ui/read/sourceConnectionTest.ts`；
 * 官方日历 provider 的探测归 event-watch（`macroCalendarProviderClient`），由产品挂载处注入。
 */
import {
  isNetworkConnectionFailure,
  testSourceConnection as testConnection,
  type SourceConnectionResult
} from '@capabilities/data-sources/ui'
import { macroCalendarProviderClient } from './ipc/macroCalendarProviderClient'

export { isNetworkConnectionFailure, type SourceConnectionResult }

export async function testSourceConnection(source: { sourceId: string; kind: string }): Promise<SourceConnectionResult> {
  return testConnection(source, (sourceId) => macroCalendarProviderClient.testProviderConnection(sourceId as never))
}
