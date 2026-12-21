import { registerMetricSourceParser } from '@capabilities/data-sources'

import { parseDefillamaTvlPayload } from './sources/defillamaParser'

/** 采集侧端口绑定（原产品 `application/dataSourcePortBindings.ts`）：本包拥有的源项的解析器。 */
export function installFundsLedgerDataSourcePorts(): void {
  registerMetricSourceParser('defillama-tvl', (payload, config) =>
    parseDefillamaTvlPayload(payload, config))
}
