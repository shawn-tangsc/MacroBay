/**
 * 殿行展开的「正文」解析机制（平台）：把 `detail_ref.runId` 指到调用方给的正文读口上。
 *
 * 四条边界（与搬迁前一致）：
 * 1. 只认 `runId` 指针：别的 `detail_ref` 原样返回 `undefined`，不猜不拼；
 * 2. 正文原样转出：这里不翻译、不改写、不截断；
 * 3. 读不到就缺席：没有正文、解析炸了都返回 `undefined`——殿不画空块冒充「读到了」；
 * 4. 平台不内置正文读口：`bodyOf` 由调用方注入（领域读模型由拥有它的能力/产品给）。
 */
export type WorkLogBodyReader<TBody> = (
  runId: string,
  options: Readonly<{ reasonCode?: string }>
) => TBody | undefined

export function analysisBodyResolverOf<TBody>(
  bodyOf: WorkLogBodyReader<TBody>
): (detailRef: Readonly<Record<string, unknown>>) => TBody | undefined {
  return (detailRef) => {
    const runId = detailRef.runId
    if (typeof runId !== 'string' || runId === '') return undefined
    const reasonCode = typeof detailRef.reasonCode === 'string' && detailRef.reasonCode !== '' ? detailRef.reasonCode : undefined
    try {
      return bodyOf(runId, reasonCode === undefined ? {} : { reasonCode })
    } catch {
      return undefined
    }
  }
}

/** 把正文读口接到殿读口上（一行调用；装配处用）。 */
export function wireWorkLogBodyReader<TBody>(
  workLog: Readonly<{ setAnalysisBodyReader?: (resolver: (detailRef: Readonly<Record<string, unknown>>) => TBody | undefined) => void }>,
  bodyOf: WorkLogBodyReader<TBody>
): void {
  workLog.setAnalysisBodyReader?.(analysisBodyResolverOf(bodyOf))
}
