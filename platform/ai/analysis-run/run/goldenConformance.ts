import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'

/** 一份切前实跑落盘的分析 golden 夹具（跨身份复用，由能力/产品测试喂给驱动）。 */
export type AnalysisGoldenFixture = Readonly<{
  identity: Readonly<{ capabilityId: string; analysisKind: string; analysisId: string }>
  input: Readonly<Record<string, unknown>>
  expected: Readonly<{
    messages: readonly Readonly<{ role: string; content: string }>[]
    validateOutput: readonly Readonly<{ name: string; raw: string; verdict: unknown }>[]
    snapshot?: Readonly<{ id: string; snapshotHash: string; fields: unknown }>
    persistence?: unknown
  }>
}>

export type GoldenConformanceHarness = Readonly<{
  messages: () => Promise<readonly StructuredModelMessage[]>
  validateOutput: (raw: string) => Promise<unknown>
  snapshot?: () => Promise<Readonly<{ id: string; snapshotHash: string; fields: unknown }>>
  persistence?: () => Promise<unknown>
}>

export type MessageComparison = Readonly<{
  exact: boolean
  userPayloadEqual: boolean
  systemEqual: boolean
  removedSystemLines: readonly string[]
  addedSystemLines: readonly string[]
}>

export type GoldenConformanceReport = Readonly<{
  messages: MessageComparison
  validateOutput: readonly Readonly<{ name: string; equal: boolean }>[]
  snapshot: Readonly<{ checked: boolean; equal: boolean }>
  persistence: Readonly<{ checked: boolean; equal: boolean }>
}>

function lineDiff(actual: string, expected: string): { removed: string[]; added: string[] } {
  const a = actual.split('\n')
  const e = expected.split('\n')
  const actualSet = new Set(a)
  const expectedSet = new Set(e)
  return {
    removed: e.filter(line => !actualSet.has(line)),
    added: a.filter(line => !expectedSet.has(line))
  }
}

export function compareGoldenMessages(
  actual: readonly StructuredModelMessage[],
  expected: readonly Readonly<{ role: string; content: string }>[]
): MessageComparison {
  const actualByRole = new Map(actual.map(message => [message.role, String(message.content)]))
  const expectedByRole = new Map(expected.map(message => [message.role, message.content]))
  const actualUser = actualByRole.get('user')
  const expectedUser = expectedByRole.get('user')
  const actualSystem = actualByRole.get('system') ?? ''
  const expectedSystem = expectedByRole.get('system') ?? ''
  const diff = lineDiff(actualSystem, expectedSystem)
  return {
    exact: actual.length === expected.length
      && actual.every((message, index) =>
        message.role === expected[index]?.role && String(message.content) === expected[index]?.content),
    userPayloadEqual: actualUser === expectedUser,
    systemEqual: actualSystem === expectedSystem,
    removedSystemLines: diff.removed,
    addedSystemLines: diff.added
  }
}

function deepEqual(left: unknown, right: unknown): boolean {
  try {
    return JSON.stringify(left) === JSON.stringify(right)
  } catch {
    return false
  }
}

/** 按切前 fixture 对拍四项；差异以结构化报告返回，不抛（调用方决定红/记录/签对照表）。 */
export async function compareGoldenFixture(
  fixture: AnalysisGoldenFixture,
  harness: GoldenConformanceHarness
): Promise<GoldenConformanceReport> {
  const messages = compareGoldenMessages(await harness.messages(), fixture.expected.messages)
  const validateOutput: Array<{ name: string; equal: boolean }> = []
  for (const item of fixture.expected.validateOutput) {
    let actual: unknown
    try {
      actual = await harness.validateOutput(item.raw)
    } catch (error) {
      actual = { thrown: error instanceof Error ? error.message : String(error) }
    }
    validateOutput.push({ name: item.name, equal: deepEqual(actual, item.verdict) })
  }
  let snapshot: { checked: boolean; equal: boolean } = { checked: false, equal: false }
  if (fixture.expected.snapshot !== undefined && harness.snapshot !== undefined) {
    const actual = await harness.snapshot()
    snapshot = {
      checked: true,
      equal: actual.id === fixture.expected.snapshot.id
        && actual.snapshotHash === fixture.expected.snapshot.snapshotHash
        && deepEqual(actual.fields, fixture.expected.snapshot.fields)
    }
  }
  let persistence: { checked: boolean; equal: boolean } = { checked: false, equal: false }
  if (fixture.expected.persistence !== undefined && harness.persistence !== undefined) {
    persistence = { checked: true, equal: deepEqual(await harness.persistence(), fixture.expected.persistence) }
  }
  return { messages, validateOutput, snapshot, persistence }
}
