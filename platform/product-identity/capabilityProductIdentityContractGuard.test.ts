import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

import { describe, expect, it } from 'vitest'

import { stripComments } from '../notifications/producers/producerGateScan'

/**
 * 能力包「产品身份」写侧/读侧一致性守卫（2026-12-22）。
 *
 * 背景：产品改名为 `crypto` 后，迁移期的旧前缀 ID（作业、通知事件、动作键、通知命名空间）必须
 * 保持 `market-intelligence` 不变，而前端产品 id（IPC、cache、deeplink settingsDrawer、工具
 * handlerId 的产品前缀）必须随当前产品走。两类前缀混在一起时会出现两类静默失配：
 * - 用注入的 productId 拼迁移期恒定 ID（如 `crypto.normalizeRawRecords`，handler 却在旧命名空间）；
 * - 把迁移期旧命名空间写进前端产品 id 字段（如 settingsDrawer 的 productId 仍是旧值）；
 * - 工具声明里写死旧产品前缀的完整 handlerId，而平台注册键早已按 `manifest.id + handlerKey` 拼。
 *
 * 这里只做确定性静态扫描：剥注释后找拼接形态；allowlist 显式到「文件 + 片段 + 理由」，
 * 并反向断言每条豁免仍命中，防止守卫因为空集或过期豁免而假绿。
 */

type ScannedSource = Readonly<{ path: string; code: string }>

const CAPABILITIES_ROOT = resolve('capabilities')

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules') continue
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) {
      // 生成物是声明的投影，不是手写接线；能力源守卫只扫手写能力代码。
      if (entry === 'generated') continue
      walk(path, out)
    } else if (/\.tsx?$/u.test(entry) && !/\.test\.tsx?$/u.test(entry)) {
      out.push(path)
    }
  }
  return out
}

function capabilitySources(): readonly ScannedSource[] {
  return walk(CAPABILITIES_ROOT).map((abs) => ({
    path: relative(resolve('.'), abs).split(sep).join('/'),
    code: stripComments(readFileSync(abs, 'utf8'))
  }))
}

type TemplateInterpolation = Readonly<{ path: string; line: number; literal: string }>

const TEMPLATE_LITERAL = /`(?:\\[\s\S]|[^`\\])*`/gu
const INTERPOLATION = /\$\{([^}]*)\}/gu

/** 模板串里出现 `${…productId…}` 的每一处（注入产品 id 或旧命名空间局部变量都会命中）。 */
function productIdInterpolations(sources: readonly ScannedSource[]): readonly TemplateInterpolation[] {
  const found: TemplateInterpolation[] = []
  for (const { path, code } of sources) {
    for (const match of code.matchAll(TEMPLATE_LITERAL)) {
      const literal = match[0]
      const interpolatesProductId = [...literal.matchAll(INTERPOLATION)]
        .some((expr) => /\bproductId\b/u.test(expr[1] ?? ''))
      if (!interpolatesProductId) continue
      found.push({
        path,
        line: code.slice(0, match.index ?? 0).split('\n').length,
        literal
      })
    }
  }
  return found
}

/**
 * 允许模板串里出现 productId 的位置：全部是**随当前产品身份走**的内部派生键。
 * 迁移期恒定 ID 一律不许出现在这里；新增豁免必须带理由，且反向断言仍命中。
 */
const ALLOWED_PRODUCT_ID_TEMPLATES: readonly Readonly<{ path: string; contains: string; reason: string }>[] = Object.freeze([
  {
    path: 'capabilities/data-sources/application/intelligenceTranslationService.ts',
    contains: '.translation:',
    reason: '模型调用 taskId 随当前产品身份走'
  },
  {
    path: 'capabilities/data-sources/application/registerTranslationRecordsCache.ts',
    contains: '.translation-records',
    reason: '派生缓存 id 随当前产品身份走'
  },
  ...[':item:', ':cluster:', ':impact:', ':sentiment:', ':source-health:'].map((contains) => ({
    path: 'capabilities/intelligence/application/intelligenceEventPublisher.ts',
    contains,
    reason: '事件总线幂等键随当前产品身份走'
  })),
  {
    path: 'capabilities/intelligence/application/intelligenceEventPublisher.ts',
    contains: ':monkey.handoff:',
    reason: '事件总线幂等键随当前产品身份走（交接指针事件与其余 intelligence 事件同口径）'
  },
  {
    path: 'capabilities/intelligence/news-sentiment/newsSentimentIdentity.ts',
    contains: '.news-sentiment',
    reason: '舆情任务 id 前缀随当前产品身份走'
  },
  {
    path: 'capabilities/intelligence/news-sentiment/newsSentimentIdentity.ts',
    contains: '.news-admission',
    reason: '舆情准入任务 id 前缀随当前产品身份走'
  },
  {
    path: 'capabilities/intelligence/news-sentiment/newsSentimentIdentity.ts',
    contains: 'notification.action.${productId}.open-sentiment',
    reason: '此文件里的 productId 是包内旧通知命名空间常量（局部变量），不是注入产品 id'
  },
  {
    path: 'capabilities/intelligence/news-sentiment/newsSentimentIdentity.ts',
    contains: '${productId}.news.item-arrived',
    reason: '此文件里的 productId 是包内旧通知命名空间常量（局部变量），不是注入产品 id'
  },
  {
    path: 'capabilities/sentiment/jobs/optionSkewWiring.ts',
    contains: '\\u0000',
    reason: '进程内运行时缓存键随当前产品身份走'
  }
])

function uncoveredProductIdTemplates(
  sources: readonly ScannedSource[],
  allowlist: ReadonlyArray<Readonly<{ path: string; contains: string; reason: string }>> = ALLOWED_PRODUCT_ID_TEMPLATES
): readonly TemplateInterpolation[] {
  return productIdInterpolations(sources).filter((occurrence) =>
    !allowlist.some((entry) => entry.path === occurrence.path && occurrence.literal.includes(entry.contains)))
}

function staleTemplateAllowlist(
  sources: readonly ScannedSource[],
  allowlist: ReadonlyArray<Readonly<{ path: string; contains: string; reason: string }>> = ALLOWED_PRODUCT_ID_TEMPLATES
): readonly Readonly<{ path: string; contains: string; reason: string }>[] {
  const occurrences = productIdInterpolations(sources)
  return allowlist.filter((entry) =>
    !occurrences.some((occurrence) => occurrence.path === entry.path && occurrence.literal.includes(entry.contains)))
}

/**
 * 迁移期恒定 ID 的拼装入口：这些函数的参数只能吃旧命名空间常量或已登记的源/任务后缀，
 * 不能吃注入的 productId。当前唯一合法调用是产品 catalog 里固定旧命名空间的 identity。
 */
const FIXED_ID_BUILDERS = [
  'jobDefinitionIdOf',
  'calendarJobId',
  'derivativesJobId',
  'macroResearchJobId',
  'analysisRunJobIds',
  'productNotificationActionKey',
  'sourceCollectJobDefinitionId',
  'translationJobDefinitionId'
] as const

const ALLOWED_FIXED_ID_BUILDER_CALLS: readonly Readonly<{ path: string; contains: string; reason: string }>[] = Object.freeze([
  {
    path: 'capabilities/briefing/analysis/registerMarketAnalysisRuntime.ts',
    contains: 'analysisRunJobIds(input.identity.productId)',
    reason: 'identity 来自产品 catalog 的固定旧命名空间（market-analysis 身份），不是运行时注入的产品 id'
  }
])

function fixedIdBuilderCalls(
  sources: readonly ScannedSource[]
): readonly Readonly<{ path: string; line: number; call: string }>[] {
  const pattern = new RegExp(String.raw`\b(?:${FIXED_ID_BUILDERS.join('|')})\s*\([^)]*\)`, 'gu')
  const found: Readonly<{ path: string; line: number; call: string }>[] = []
  for (const { path, code } of sources) {
    for (const match of code.matchAll(pattern)) {
      if (!/\bproductId\b/u.test(match[0])) continue
      found.push({
        path,
        line: code.slice(0, match.index ?? 0).split('\n').length,
        call: match[0]
      })
    }
  }
  return found
}

function uncoveredFixedIdBuilderCalls(
  sources: readonly ScannedSource[]
): readonly Readonly<{ path: string; line: number; call: string }>[] {
  return fixedIdBuilderCalls(sources).filter((call) =>
    !ALLOWED_FIXED_ID_BUILDER_CALLS.some((entry) => entry.path === call.path && call.call.includes(entry.contains)))
}

/**
 * `settingsDrawer.productId` 是**前端产品 id**：产品页按它是否等于当前 manifest.id 决定开不开抽屉。
 * 迁移期旧命名空间写进来不会报错，只会「切到页但抽屉不开」，所以必须守。
 */
function settingsDrawerProductExprs(
  sources: readonly ScannedSource[]
): readonly Readonly<{ path: string; line: number; expression: string }>[] {
  const drawer = /\bsettingsDrawer\s*:\s*\{([^}]*)\}/gu
  const productField = /\bproductId\b(?:\s*:\s*([^,\n}]+))?/u
  const found: Readonly<{ path: string; line: number; expression: string }>[] = []
  for (const { path, code } of sources) {
    for (const match of code.matchAll(drawer)) {
      const block = match[1] ?? ''
      const field = productField.exec(block)
      if (field === null) continue
      found.push({
        path,
        line: code.slice(0, match.index ?? 0).split('\n').length,
        expression: (field[1] ?? 'productId').trim()
      })
    }
  }
  return found
}

const INJECTED_PRODUCT_EXPRESSION = /^(?:[A-Za-z_$][\w$]*\.)*productId$/u

function invalidSettingsDrawerProducts(
  sources: readonly ScannedSource[]
): readonly Readonly<{ path: string; line: number; expression: string }>[] {
  return settingsDrawerProductExprs(sources).filter((entry) => !INJECTED_PRODUCT_EXPRESSION.test(entry.expression))
}

/**
 * 工具元数据的 handlerId 由平台拼 `${manifest.id}.${handlerKey ?? toolName}`，能力声明只留
 * handlerKey。在工具声明文件里写死旧前缀 handlerId（或导出的 `*_HANDLER_ID` 常量）会与注册键
 * 对不上——即使今天没人消费，也是一颗静默失配的雷。
 */
type ToolHandlerIdOffender = Readonly<{ path: string; line: number; detail: string }>

const PRODUCT_PREFIXED_HANDLER_ID_LITERAL =
  /(?:handlerId\s*:|[A-Z0-9_]*HANDLER_ID\s*=)\s*`[^`]*\$\{[^}]*PRODUCT_ID[^}]*\}/u

/** 作业定义（带 owner）允许用旧命名空间常量拼 handlerId；工具元数据不允许。 */
const JOB_DEFINITION_MARKER = /\bowner:\s*'(?:capability|platform|product)'/u

function toolHandlerIdOffenders(sources: readonly ScannedSource[]): readonly ToolHandlerIdOffender[] {
  const offenders: ToolHandlerIdOffender[] = []
  for (const { path, code } of sources) {
    if (/\bhandlerKey\s*:/u.test(code) && /\bhandlerId\s*:/u.test(code)) {
      const match = /\bhandlerId\s*:/u.exec(code)
      offenders.push({
        path,
        line: code.slice(0, match?.index ?? 0).split('\n').length,
        detail: '工具声明带 handlerKey 又写 handlerId：完整 handlerId 由平台按 manifest.id 拼'
      })
    }
    if (!JOB_DEFINITION_MARKER.test(code)) {
      for (const match of code.matchAll(new RegExp(PRODUCT_PREFIXED_HANDLER_ID_LITERAL, 'gu'))) {
        offenders.push({
          path,
          line: code.slice(0, match.index ?? 0).split('\n').length,
          detail: `用旧产品身份常量拼完整 handlerId：${match[0].slice(0, 100)}`
        })
      }
    }
  }
  return offenders
}

describe('capability product identity write/read contract', () => {
  const sources = capabilitySources()

  it('does not interpolate productId into migration-fixed capability ids', () => {
    const offenders = uncoveredProductIdTemplates(sources)
    expect(
      offenders.map((entry) => `${entry.path}:${entry.line}: ${entry.literal.replace(/\s+/gu, ' ').slice(0, 140)}`),
      '迁移期恒定 id（作业/通知/动作键/深链命名空间）不许用 productId 拼；随产品走的键请加入 allowlist 并写明理由'
    ).toEqual([])
  })

  it('keeps the injected-productId template allowlist tight (every exemption still matches)', () => {
    const stale = staleTemplateAllowlist(sources)
    expect(stale, 'allowlist 里有过期豁免：对应写法已不存在，请删除豁免').toEqual([])
  })

  it('never passes productId into a migration-fixed id builder', () => {
    const offenders = uncoveredFixedIdBuilderCalls(sources)
    expect(offenders.map((entry) => `${entry.path}:${entry.line}: ${entry.call}`)).toEqual([])
    // 反向断言：合法的那一处（catalog 的固定旧命名空间 identity）必须被看见，否则扫描规则失效。
    const allowed = fixedIdBuilderCalls(sources)
      .filter((call) => ALLOWED_FIXED_ID_BUILDER_CALLS.some((entry) => entry.path === call.path && call.call.includes(entry.contains)))
    expect(allowed.length, '合法的 analysisRunJobIds(input.identity.productId) 没被扫描到').toBeGreaterThan(0)
  })

  it('requires every settingsDrawer.productId to be the injected current product id', () => {
    const scanned = settingsDrawerProductExprs(sources)
    expect(scanned.map((entry) => entry.path)).toEqual(expect.arrayContaining([
      'capabilities/data-sources/application/sourceIssueNotifier.ts',
      'capabilities/data-sources/application/sourceWriteHandlers.ts',
      'capabilities/market-watch/macro-market/sourceRefusalNotifier.ts'
    ]))
    const offenders = invalidSettingsDrawerProducts(sources)
    expect(
      offenders.map((entry) => `${entry.path}:${entry.line}: ${entry.expression}`),
      'settingsDrawer.productId 是前端产品 id，必须用注入的 productId，不能写旧通知命名空间常量'
    ).toEqual([])
  })

  it('never hardcodes a product-prefixed handlerId in capability tool declarations', () => {
    const handlerKeyFiles = sources.filter((source) => /\bhandlerKey\s*:/u.test(source.code))
    expect(handlerKeyFiles.length, '没有扫到任何带 handlerKey 的工具声明，守卫失效').toBeGreaterThan(0)
    const offenders = toolHandlerIdOffenders(sources)
    expect(offenders.map((entry) => `${entry.path}:${entry.line}: ${entry.detail}`)).toEqual([])
  })

  it('flags the historical broken shapes in fixtures (guard is not vacuous)', () => {
    const oldJobId = stripComments('const queuedJobsForNewItems = [`${ports.productId}.normalizeRawRecords`]')
    expect(productIdInterpolations([{ path: 'fixture-queued-job.ts', code: oldJobId }])).toHaveLength(1)
    expect(uncoveredProductIdTemplates([{ path: 'fixture-queued-job.ts', code: oldJobId }])).toHaveLength(1)

    const oldDrawer = stripComments(
      "const action = { deeplink: { settingsDrawer: { productId: MARKET_WATCH_PRODUCT_ID, menuId: 'sources' } } }"
    )
    expect(invalidSettingsDrawerProducts([{ path: 'fixture-drawer.ts', code: oldDrawer }])).toHaveLength(1)

    const oldTool = stripComments(
      'export const t = { handlerKey: "x", handlerId: `${CALENDAR_PRODUCT_ID}.x` }'
    )
    expect(toolHandlerIdOffenders([{ path: 'fixture-tool.ts', code: oldTool }])).toHaveLength(2)

    const legitJob = stripComments(
      "const d = { owner: 'capability', handlerId: `${CALENDAR_PRODUCT_ID}.refreshMacroCalendar` }"
    )
    expect(toolHandlerIdOffenders([{ path: 'fixture-job.ts', code: legitJob }])).toEqual([])
  })
})
