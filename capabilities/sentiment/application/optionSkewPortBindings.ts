import type { OptionsExpiryWritePort } from '../contracts/optionsExpiryWritePort'
import { registerOptionsExpiryWritePort } from '../contracts/optionsExpiryWritePort'

type Write = OptionsExpiryWritePort['write']
type WriteDays = NonNullable<OptionsExpiryWritePort['writeDays']>
type WriteMonths = OptionsExpiryWritePort['writeMonths']
type Purge = OptionsExpiryWritePort['purge']

/**
 * 期权偏斜采集写入 options-expiry 的端口绑定（sentiment B1）。
 *
 * 端口本体与未绑抛错在 `contracts/optionsExpiryWritePort.ts`；这里只把「一组显式写函数」装成端口。
 * 具体表/写实现（event-watch 的日表写入 + 产品过渡期的旧表写 store）由产品旧路径壳提供，包内不
 * import 产品代码；产品 `dataSourcePortBindings` 调用签名不变。
 */
export type OptionSkewLegacyWriteBinding = Readonly<{
  writeSnapshots: (database: unknown, snapshots: Parameters<Write>[0]) => ReturnType<Write>
  writeDays: (database: unknown, rows: Parameters<WriteDays>[0], round: Parameters<WriteDays>[1]) => ReturnType<WriteDays>
  writeMonths: (database: unknown, months: Parameters<WriteMonths>[0], observedAt: Parameters<WriteMonths>[1]) => ReturnType<WriteMonths>
  purge: (database: unknown, today: Parameters<Purge>[0]) => ReturnType<Purge>
}>

export function registerOptionSkewLegacyWritePort(binding: OptionSkewLegacyWriteBinding): void {
  registerOptionsExpiryWritePort((database) => Object.freeze({
    write: (snapshots) => binding.writeSnapshots(database, snapshots),
    writeDays: (rows, round) => binding.writeDays(database, rows, round),
    writeMonths: (months, observedAt) => binding.writeMonths(database, months, observedAt),
    purge: (today) => binding.purge(database, today)
  }))
}
