import { useMemo, useState, type ReactElement } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { policyPathText } from '@capabilities/macro-research/browser'
import {
  ExpectationPanel,
  PolicyPathCard,
  PolicyPathTextProvider,
  PolicyPathUnavailable,
  UstYieldCurveCard,
  createMacroRatesSnapshotClient,
  policyPathMonth,
  policyPathReadingClient,
  usePolicyPathReading
} from '@capabilities/macro-research/ui'
import { useMacroRatesSnapshot } from '@capabilities/market-watch/ui'

import { DragonWorkbenchRatePathLive } from './DragonWorkbenchRatePathLive'

/** 产品文案解析器（`pages.intelligence.portal.dashboard.*` 等键）；由产品页注入，能力包不认识产品。 */
export type DragonWorkbenchResolveText = (key: string) => string

const identityResolveText: DragonWorkbenchResolveText = (key) => key

/**
 * 辰龙工作台 · 宏观读数区块：直接复用已有的国债收益率卡、利率数学期望面板与利率路径卡，
 * 不在这里重画曲线/表格；数据从它们各自原有的读口与 hook 读。
 */
export function DragonWorkbenchMacroLive({
  resolveText
}: Readonly<{ resolveText?: DragonWorkbenchResolveText }>): ReactElement {
  const language = useShellLanguage()
  const locale: 'zh-CN' | 'en-US' = language === 'en-US' ? 'en-US' : 'zh-CN'
  const text = policyPathText[locale]
  const resolve = resolveText ?? identityResolveText
  const ratesClient = useMemo(() => createMacroRatesSnapshotClient(), [])
  const [refreshToken, setRefreshToken] = useState(0)
  const rates = useMacroRatesSnapshot({ client: ratesClient, refreshToken })
  const policy = usePolicyPathReading(policyPathReadingClient, true)
  const available = policy.result?.state === 'available' ? policy.result : undefined
  const reading = available?.reading
  const month = reading === undefined ? '' : policyPathMonth(reading.meetingDate, locale)

  return (
    <>
      <UstYieldCurveCard
        snapshot={rates.snapshot}
        state={rates.state}
        resolveText={resolve}
        onRefresh={() => setRefreshToken((value) => value + 1)}
        onEnableSource={() => setRefreshToken((value) => value + 1)}
      />
      <div className="dw-macro-row">
        <ExpectationPanel
          locale={locale}
          policyText={text}
          {...(reading === undefined ? {} : { policyReading: reading })}
          height={260}
          pending={policy.result === undefined}
          onRetry={policy.reload}
        />
        <PolicyPathTextProvider resolveText={resolve}>
          {available === undefined
            ? <PolicyPathUnavailable state="unreadable" text={text} onRetry={policy.reload} />
            : available.reading.phase.kind === 'settlement'
              // 结算期的结算条与「已定价/偏鹰」不在工作台设计稿里，仍用总览卡。
              ? <PolicyPathCard reading={available.reading} text={text} month={month} />
              : <DragonWorkbenchRatePathLive reading={available.reading} readAt={available.asOf} locale={locale} />}
        </PolicyPathTextProvider>
      </div>
    </>
  )
}
