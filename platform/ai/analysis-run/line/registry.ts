/** 分析线注册机制：按 `analysisKind` 取线，不内置任何能力实现。 */
export function createAnalysisLineRegistry<TLine>(
  lines: Readonly<Record<string, TLine>>
): Readonly<{ lineFor: (kind: string) => TLine }> {
  return {
    lineFor: (kind) => {
      const line = lines[kind]
      if (line === undefined) throw new Error(`analysis-line-unknown:${kind}`)
      return line
    }
  }
}
