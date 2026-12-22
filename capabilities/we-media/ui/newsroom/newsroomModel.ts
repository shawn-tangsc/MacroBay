/**
 * 巳蛇 · 新闻编辑部 — 静态还原阶段的纯模型。
 *
 * 只做「一条判据只写一处」的派生：固定 11 棒、短 id、群名隐藏、展示顺序与候选字段。
 * 不含任何 IPC/存储读取；静态阶段的数据来自 `newsroomStaticData.ts`。
 */
export const NEWSROOM_KEY_BASE = 'pages.weMedia.newsroom'

export type NewsroomResolveText = (
  key: string,
  params?: Readonly<Record<string, string | number>>
) => string

export function newsroomKey(path: string): string {
  return `${NEWSROOM_KEY_BASE}.${path}`
}

export type NewsroomStepWho = 'snake' | 'cang' | 'mo'

export type NewsroomStep = Readonly<{
  key: string
  who: NewsroomStepWho
  /** 11 棒圆点/交接卡用的角色类名：si / cang / mo。 */
  whoClass: 'si' | 'cang' | 'mo'
}>

/** 固定 11 棒：顺序、负责人、类名固定，步骤名与动作句走文案键。 */
export const NEWSROOM_STEPS: readonly NewsroomStep[] = Object.freeze([
  Object.freeze({ key: 'initial', who: 'snake' as const, whoClass: 'si' as const }),
  Object.freeze({ key: 'material', who: 'cang' as const, whoClass: 'cang' as const }),
  Object.freeze({ key: 'candidates', who: 'mo' as const, whoClass: 'mo' as const }),
  Object.freeze({ key: 'pickView', who: 'snake' as const, whoClass: 'si' as const }),
  Object.freeze({ key: 'kickoff', who: 'mo' as const, whoClass: 'mo' as const }),
  Object.freeze({ key: 'outline', who: 'mo' as const, whoClass: 'mo' as const }),
  Object.freeze({ key: 'reviewCard', who: 'snake' as const, whoClass: 'si' as const }),
  Object.freeze({ key: 'body', who: 'mo' as const, whoClass: 'mo' as const }),
  Object.freeze({ key: 'reviewBody', who: 'snake' as const, whoClass: 'si' as const }),
  Object.freeze({ key: 'title', who: 'mo' as const, whoClass: 'mo' as const }),
  Object.freeze({ key: 'reviewTitle', who: 'snake' as const, whoClass: 'si' as const })
])

export function stepOf(index: number): NewsroomStep {
  return NEWSROOM_STEPS[((index % NEWSROOM_STEPS.length) + NEWSROOM_STEPS.length) % NEWSROOM_STEPS.length] as NewsroomStep
}

export function stepNameOf(step: NewsroomStep, resolveText: NewsroomResolveText): string {
  return resolveText(newsroomKey(`steps.${step.key}.name`))
}

export function stepActionOf(step: NewsroomStep, resolveText: NewsroomResolveText): string {
  return resolveText(newsroomKey(`steps.${step.key}.action`))
}

export function whoTextOf(who: NewsroomStepWho | 'bai' | 'qing' | 'jin' | 'yin', resolveText: NewsroomResolveText): string {
  return resolveText(newsroomKey(`role.${who}`))
}

export function stepNoText(index: number, resolveText: NewsroomResolveText): string {
  return resolveText(newsroomKey('stepNo'), { n: index + 1, total: NEWSROOM_STEPS.length })
}

export type NewsroomStaticPost = Readonly<{
  id: string
  state: string
  groupName: string | null
  title: string
  bodyText: string
  writer: string | null
  bodyLen: number
  /** UTC 瞬时（ISO）；展示时按读者时区格式化。 */
  updatedAt: string
}>

export type NewsroomProviderKind = 'module' | 'agent' | 'hou' | 'image' | 'link' | 'user'
export type NewsroomCanWrite = 'yes' | 'no'
export type NewsroomValidity = '24h' | '12h' | '48h' | '3d' | '7d' | 'nextData' | 'none'
export type NewsroomLife = 'ok' | 'soon' | 'gone' | 'no'

export type NewsroomIntake = Readonly<{
  canWrite: NewsroomCanWrite
  validity: NewsroomValidity
  life: NewsroomLife
}>

export type NewsroomStaticMaterialItem = Readonly<{
  text: string
  src: string | null
  by: NewsroomProviderKind
  intake: NewsroomIntake
}>

export type NewsroomStaticViewItem = Readonly<{
  text: string
  by: NewsroomProviderKind
  intake: NewsroomIntake
}>

export type NewsroomPoolKind = 'material' | 'view'

export type NewsroomStaticSnapshot = Readonly<{
  meta: Readonly<{ exportedAt: string }>
  writing: readonly NewsroomStaticPost[]
  published: readonly NewsroomStaticPost[]
  pools: Readonly<{
    material: readonly NewsroomStaticMaterialItem[]
    view: readonly NewsroomStaticViewItem[]
  }>
  featured: Readonly<{
    basedOnPostId: string
    title: string
    bodyExcerpt: string
    updatedAt: string
  }>
}>

export type NewsroomSelection =
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'writing'; id: string }>
  | Readonly<{ kind: 'published'; id: string }>
  | Readonly<{ kind: 'candidate'; pool: NewsroomPoolKind; index: number }>

/** 群名里出现「申猴」时整枚隐藏（数据保留原值）。 */
export function showGroupName(groupName: string | null | undefined): boolean {
  return groupName !== null && groupName !== undefined && groupName !== '' && !groupName.includes('申猴')
}

/** 短 id：超过 28 字符取前 14 + … + 后 8。 */
export function shortId(id: string): string {
  if (id === '') return '—'
  if (id.length <= 28) return id
  return `${id.slice(0, 14)}…${id.slice(-8)}`
}

export function featuredPostOf(snapshot: NewsroomStaticSnapshot): NewsroomStaticPost | undefined {
  return snapshot.published.find((post) => post.id === snapshot.featured.basedOnPostId) ?? snapshot.published[0]
}

export function postById(posts: readonly NewsroomStaticPost[], id: string): NewsroomStaticPost | undefined {
  return posts.find((post) => post.id === id)
}

export function poolItemCount(snapshot: NewsroomStaticSnapshot, pool: NewsroomPoolKind): number {
  return snapshot.pools[pool].length
}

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
  snapshot: NewsroomStaticSnapshot,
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

/** 交接卡顶部步号：`【初判】1/11`。 */
export function handoffStepText(stepIndex: number, resolveText: NewsroomResolveText): string {
  return resolveText(newsroomKey('handoff.step'), {
    step: stepNameOf(stepOf(stepIndex), resolveText),
    n: stepNoText(stepIndex, resolveText)
  })
}

/** 交接卡底部：下一棒（含负责人）或收口。 */
export function handoffArrowText(stepIndex: number, resolveText: NewsroomResolveText): string {
  const nextIndex = stepIndex + 1
  if (nextIndex >= NEWSROOM_STEPS.length) return resolveText(newsroomKey('handoff.done'))
  const next = stepOf(nextIndex)
  return resolveText(newsroomKey('handoff.next'), {
    who: whoTextOf(next.who, resolveText),
    step: stepNameOf(next, resolveText)
  })
}

export type NewsroomSnakeStatusParts = Readonly<{
  prefix: string
  bold: string
  suffix: string
}>

/** 巳蛇状态行：按当前棒负责人给「正在审拍 / 盯单」两套句式（静态阶段按设计的 11 棒轮播驱动）。 */
export function snakeStatusParts(stepIndex: number, resolveText: NewsroomResolveText): NewsroomSnakeStatusParts {
  const step = stepOf(stepIndex)
  const name = stepNameOf(step, resolveText)
  const n = stepNoText(stepIndex, resolveText)
  const action = stepActionOf(step, resolveText)
  if (step.who === 'snake') {
    return {
      prefix: resolveText(newsroomKey('editor.snakePrefix')),
      bold: resolveText(newsroomKey('flow.sid'), { step: name }),
      suffix: resolveText(newsroomKey('editor.snakeSuffix'), { n, action })
    }
  }
  return {
    prefix: resolveText(newsroomKey('editor.watchPrefix')),
    bold: resolveText(newsroomKey('editor.watchBold'), {
      who: whoTextOf(step.who, resolveText), step: name
    }),
    suffix: resolveText(newsroomKey('editor.watchSuffix'), { n, action })
  }
}

/** 小道童调度行：随当前棒切换（静态阶段按设计的轮播驱动）。 */
export function dispatchLineText(stepIndex: number, resolveText: NewsroomResolveText): string {
  if (stepIndex === 0) return resolveText(newsroomKey('dispatch.groupOpening'))
  if (stepIndex === 1) return resolveText(newsroomKey('dispatch.materialRunning'))
  const nextIndex = stepIndex + 1
  if (nextIndex >= NEWSROOM_STEPS.length) return resolveText(newsroomKey('dispatch.wrapUp'))
  const step = stepOf(stepIndex)
  const next = stepOf(nextIndex)
  if (step.who === 'snake') {
    return resolveText(newsroomKey('dispatch.snakeCall'), {
      who: whoTextOf(next.who, resolveText),
      step: stepNameOf(next, resolveText)
    })
  }
  return resolveText(newsroomKey('dispatch.handoff'), {
    who: whoTextOf(step.who, resolveText),
    step: stepNameOf(step, resolveText),
    next: stepNameOf(next, resolveText)
  })
}
