import type { JobRuntime } from '@platform/jobs'
import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import type { BriefingPeriod } from '../contracts/dailyBriefingPeriod'
import type { DailyBriefingLocale } from '../contracts/dailyBriefingLocale'
import type { DailyBriefingPeriodDeletion } from '../service/dailyBriefingPeriodDeletion'
import type { BriefingPeriodsEditor } from '../service/dailyBriefingPeriodsSource'
import type { DailyBriefingService } from '../service/dailyBriefingServiceContracts'
import type { DailyBriefingSettingsService } from '../service/dailyBriefingSettingsService'
import type { DailyBriefingNoticeSubmit } from '../service/dailyBriefingNotifier'
import { registerDailyBriefingIpc } from '../ipc/registerDailyBriefingIpc'
import { wireDailyBriefingJobs } from '../service/dailyBriefingJobs'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

/** 日报 IPC 注册端口：12 个日报方法 + 4 个期次方法（合计 16），产品 id 由平台端口注入。 */
export type BriefingRuntimeIpcPorts = Readonly<{
  register: ProductIpcRegistrar
  service: DailyBriefingService
  settings?: DailyBriefingSettingsService
  deletePeriod?: DailyBriefingPeriodDeletion
  periods?: BriefingPeriodsEditor
}>

/** 日报排期端口：每期一条作业定义 + 注册期读一次读者时区 + 启动补跑。 */
export type BriefingRuntimeJobPorts = Readonly<{
  jobRuntime: JobRuntime
  service: Pick<DailyBriefingService, 'getToday' | 'listAttempts' | 'wasEditionDeleted'>
  getLocale: () => Promise<DailyBriefingLocale>
  /** 读者当前显示时区；期里没写时区时按它排期。 */
  timeZone: () => string
  periods: Readonly<{ getPeriods: () => Promise<readonly BriefingPeriod[]> }>
  submitNotification?: DailyBriefingNoticeSubmit
}>

/**
 * briefing 的运行时出口（§4.1.17 / §4.1.19 ①）：平台自动装配按 manifest 的 `runtime.configure`
 * 调一次。
 *
 * - **explicit 参数**：一切依赖走 `ports`，不读全局、不拼环境；`undefined` 只供用例清理。
 * - **不写死 productId**：IPC 方法挂载与每期作业定义的 `productId` 都取 `ports.productId`
 *   （平台按 `product.manifest.id` 传入）；能力包不出现产品 id 字面量。
 * - **不 import 产品/生成物**：只收平台对象与能力自己的服务形状。
 * - 端口分段都可缺省：只给了 `ipc` 就只注册 IPC，只给了 `jobs` 就只接线排期；都没有时入口
 *   仍是可调用的 no-op，不制造半套注册。
 */
export type BriefingRuntimePorts = Readonly<{
  /** 平台端口：产品 id（IPC 方法归属 / 每期作业定义归属），由平台按 `product.manifest.id` 传入。 */
  productId: string
  /** 平台时钟（ISO 时间戳）；缺省取真实时间。 */
  now?: () => string
  /** 平台的落盘日志（app.log）。 */
  log?: LogFn
  ipc?: BriefingRuntimeIpcPorts
  jobs?: BriefingRuntimeJobPorts
}>

let configuredRuntime: BriefingRuntimePorts | undefined
let rescheduleForDisplayTimeZone: ((timeZone: string) => Promise<void>) | undefined

/** 产品/平台装配在启动时调用一次；传 `undefined` 只供用例清理。 */
export function configureBriefingRuntime(ports: BriefingRuntimePorts | undefined): void {
  configuredRuntime = ports
  rescheduleForDisplayTimeZone = undefined
  if (ports === undefined) return
  if (ports.ipc !== undefined) {
    registerDailyBriefingIpc(
      ports.ipc.register,
      ports.ipc.service,
      ports.ipc.settings,
      ports.ipc.deletePeriod,
      ports.ipc.periods,
      ports.productId
    )
  }
  if (ports.jobs !== undefined) {
    rescheduleForDisplayTimeZone = wireDailyBriefingJobs({
      jobRuntime: ports.jobs.jobRuntime,
      service: ports.jobs.service,
      getLocale: ports.jobs.getLocale,
      timeZone: ports.jobs.timeZone,
      periods: ports.jobs.periods,
      ...(ports.now === undefined ? {} : { now: ports.now }),
      ...(ports.log === undefined ? {} : { log: ports.log }),
      ...(ports.jobs.submitNotification === undefined ? {} : { submitNotification: ports.jobs.submitNotification }),
      productId: ports.productId
    })
  }
}

export function briefingRuntimeConfigured(): boolean {
  return configuredRuntime !== undefined
}

/** 已配置的运行时（未配置返回 undefined）；同包只读取端口，不自己配置。 */
export function configuredBriefingRuntime(): BriefingRuntimePorts | undefined {
  return configuredRuntime
}

/**
 * 读者换了显示时区后重排各期（`wireDailyBriefingJobs` 的返回值）；没配 `jobs` 端口时返回
 * `undefined`。平台在时区设置提交后调用它。
 */
export function briefingRescheduleForDisplayTimeZone(): ((timeZone: string) => Promise<void>) | undefined {
  return rescheduleForDisplayTimeZone
}
