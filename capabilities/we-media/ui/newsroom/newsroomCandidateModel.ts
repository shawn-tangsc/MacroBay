import {
  newsroomKey,
  type NewsroomPoolKind,
  type NewsroomResolveText
} from './newsroomModel'

/** 候选池示例/真实展示共用模型（S1 只读示例；S2 真实读口接上后复用派生）。 */
export type NewsroomProviderKind = 'module' | 'agent' | 'hou' | 'image' | 'link' | 'user'
export type NewsroomCanWrite = 'yes' | 'no'
export type NewsroomValidity = '24h' | '12h' | '48h' | '3d' | '7d' | 'nextData' | 'none'
export type NewsroomLife = 'ok' | 'soon' | 'gone' | 'no'

export type NewsroomIntake = Readonly<{
  canWrite: NewsroomCanWrite
  validity: NewsroomValidity
  life: NewsroomLife
}>

export type NewsroomDemoMaterialItem = Readonly<{
  text: string
  src: string | null
  by: NewsroomProviderKind
  intake: NewsroomIntake
}>

export type NewsroomDemoViewItem = Readonly<{
  text: string
  by: NewsroomProviderKind
  intake: NewsroomIntake
}>

export type NewsroomDemoCandidateSnapshot = Readonly<{
  pools: Readonly<{
    material: readonly NewsroomDemoMaterialItem[]
    view: readonly NewsroomDemoViewItem[]
  }>
}>

export function poolNumberText(pool: NewsroomPoolKind, index: number, resolveText: NewsroomResolveText): string {
  const n = String(index + 1).padStart(2, '0')
  return resolveText(newsroomKey(pool === 'material' ? 'pool.noMaterial' : 'pool.noView'), { n })
}

export function poolStateText(pool: NewsroomPoolKind, resolveText: NewsroomResolveText): string {
  return resolveText(newsroomKey(pool === 'material' ? 'pool.stateMaterial' : 'pool.stateView'))
}

export function poolReadNoText(resolveText: NewsroomResolveText): string {
  return resolveText(newsroomKey('pool.stateReadNo'))
}

/** 池头「入库 X/Y」：X = 初读写「可写」的条数，Y = 池内总条数（分母含「初读不写」卡）。 */
export function poolMetaCounts(
  snapshot: NewsroomDemoCandidateSnapshot,
  pool: NewsroomPoolKind
): Readonly<{ stored: number; total: number }> {
  const items = snapshot.pools[pool]
  return {
    stored: items.filter((item) => item.intake.canWrite !== 'no').length,
    total: items.length
  }
}

export function isRejectedIntake(intake: NewsroomIntake): boolean {
  return intake.canWrite === 'no'
}

const USER_PROVIDERS: readonly NewsroomProviderKind[] = ['user', 'image', 'link']

export function isUserProvider(by: NewsroomProviderKind): boolean {
  return USER_PROVIDERS.includes(by)
}

export function providerWhoText(by: NewsroomProviderKind, resolveText: NewsroomResolveText): string {
  return resolveText(newsroomKey(`pool.provider.${by}.who`))
}

export function providerKindText(by: NewsroomProviderKind, resolveText: NewsroomResolveText): string {
  return resolveText(newsroomKey(`pool.provider.${by}.kind`))
}

export function canWriteText(canWrite: NewsroomCanWrite, resolveText: NewsroomResolveText): string {
  return resolveText(newsroomKey(canWrite === 'yes' ? 'pool.write.yes' : 'pool.write.no'))
}

export function validityText(validity: NewsroomValidity, resolveText: NewsroomResolveText): string {
  return resolveText(newsroomKey(`pool.validity.${validity}`))
}

export function lifeText(life: NewsroomLife, resolveText: NewsroomResolveText): string {
  return resolveText(newsroomKey(`pool.life.${life}`))
}

export function lifeClassOf(life: NewsroomLife): string {
  if (life === 'ok') return 'l-ok'
  if (life === 'soon') return 'l-soon'
  if (life === 'gone') return 'l-gone'
  return 'l-no'
}

/** 来源文案只此一处：来源未记录 ≠ 来源读不到；卡片与详情共用。 */
export function sourceTextOf(
  row: Readonly<{ sourceState: 'ok' | 'absent' | 'unavailable'; sourceLabel?: string }>,
  resolveText: NewsroomResolveText
): string {
  if (row.sourceState === 'absent') return resolveText(newsroomKey('pool.sourceNone'))
  if (row.sourceState === 'unavailable') return resolveText(newsroomKey('pool.sourceUnavailable'))
  return row.sourceLabel ?? resolveText(newsroomKey('pool.sourceNone'))
}
