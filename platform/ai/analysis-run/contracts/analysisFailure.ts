/** 一次失败的**可解释形状**；文案不在这里，界面按 `kind` 取句子。 */
export type AnalysisFailureReason =
  /** 模型把某一整块写错了：说出块名与它要求的键。 */
  | Readonly<{ kind: 'shape-section'; section: string; requiredKeys: readonly string[] }>
  /** 顶层键不对：缺了哪些、多了哪些，分开说。 */
  | Readonly<{ kind: 'shape-top-level'; missing: readonly string[]; extra: readonly string[] }>
  /** 规则码或形态码：原样给出，不编成因、不当成段落名。 */
  | Readonly<{ kind: 'code'; code: string }>
  /** 旧版本没记下 detail：说「没有记录」，不说「没有原因」。 */
  | Readonly<{ kind: 'not-recorded' }>
  /** 多轮问答里某一问没成：`dialogue-<哪一问>:<什么原因>`。 */
  | Readonly<{ kind: 'dialogue'; question: string; reason: string; value?: string }>
