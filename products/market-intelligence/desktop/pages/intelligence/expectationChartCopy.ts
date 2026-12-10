/**
 * 「利率数学期望」曲线自己的说明句（图例行末端那颗 ⓘ 里）。
 *
 * 为什么单独住一个文件：抽屉那张文案表（`macroIndicatorDrawerText.ts`）已经顶到 500 行门禁，
 * 再往里加句子就得先抽一批；这三句只在这张图里出现，放这里更靠近使用者。
 */
export const expectationChartCopy = {
  'zh-CN': {
    /**
     * 宽档 ⓘ 的第二句：**只讲画法，不断言成因**（用户 2026-11-01：区分不出「确实没有」与
     * 「拿不到」时不许把话说成没有）。空档既可能是两场接不上，也可能是那段没采到。
     */
    seriesGapNote: '中间没有读数的地方留空、不连线；空档可能是两场盘口接不上，也可能是那段没采到',
    /** 窄档只画一条线：不提「两场」，也不说「不连线」（会让读者去找第二条线）。 */
    seriesGapNoteNarrow: '没有读数的地方留空'
  },
  'en-US': {
    seriesGapNote: 'Where there is no reading the gap stays empty and unconnected — it may be that the two markets do not join up, or that the stretch was not collected',
    seriesGapNoteNarrow: 'Where there is no reading the gap stays empty'
  }
} as const
