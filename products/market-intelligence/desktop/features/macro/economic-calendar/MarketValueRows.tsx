import { Input } from 'antd'
import { Check, Pencil, RotateCcw, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'

import { IconButton } from '@platform/ui/components/icon-button'
import { helpTrigger } from '@platform/ui/components/popover'
import { calendarValueKey } from '../../../../service/intelligence/macro-calendar/macroCalendarManualValues'
import type { MacroEconomicCalendarManualValueResult } from '../../../../contracts/macro/economicCalendarQueryContracts'
import type { MarketCalendarEvent } from '../../../../contracts/macro/marketCalendarQueryContracts'
import { useProductTextKey } from '../../../shared/i18n/productTextKey'
import type { EconomicCalendarText } from './economicCalendarText'
import { CalendarBackfillQuery } from './CalendarBackfillQuery'
import type { CalendarBackfillItemView } from './useCalendarBackfill'

/**
 * 「市场预期 / 公布值 / 前值」三行，以及其中两行的人工录入。
 *
 * 身份是**值身份三段组**（国家｜指标码｜期次），由服务端拼成键：换源、换描述符、切界面语言、
 * 重排期之后读者填的数仍然找得到。三段不全（讲话、未登记指标）就没有铅笔——没有身份就没有键，
 * 猜一个就是造第二个身份。
 *
 * 一字一句按界面设计口径：铅笔在行尾值后面、常驻；点开就地编辑（不弹浮层）；人工值以原样显示、
 * 行名后标「人工」；清除只在该行已有人工值时出现；错误句在行内第二行，说清怎么改。
 * 保存成功**不出现可见的「已保存」**——值变了、标记出现了，就是结果（只给读屏一句）。
 */
export type MarketValueWriteClient = Readonly<{
  setManualValue: (input: Readonly<{ countryCode: string; metricKey: string; periodKey: string; consensus?: string; actual?: string }>) => Promise<MacroEconomicCalendarManualValueResult>
  clearManualValue: (input: Readonly<{ countryCode: string; metricKey: string; periodKey: string }>) => Promise<MacroEconomicCalendarManualValueResult>
}>

type Field = 'consensus' | 'actual'
type ValueError = 'empty' | 'format' | 'unit' | 'decimals'
type RowValue = Readonly<{ displayValue?: string; manual: boolean; webBackfillDomain?: string
  /** 共识这一格上另一个被拒的数（「两源不一致」）：没有就不出现，不写空数组。 */
  alternates?: readonly Readonly<{ value: string; domain?: string; sourceUrl?: string; fetchedAt: string }>[] }>

/** `^-?\d+(\.\d{1,3})?$` 的那四条失败原因；顺序即提示优先级（说清怎么改，不说「格式错误」）。 */
export function valueInputError(raw: string): ValueError | undefined {
  const text = raw.trim()
  if (text === '') return 'empty'
  // 带单位：写了 % 或字母（`2.9%`、`2.9万`、`250K`）。句子直接点名他多写了什么。
  if (/[%a-zA-Z]/.test(text) || /^-?\d+(?:\.\d+)?\s*[\u4e00-\u9fff]+$/.test(text)) return 'unit'
  // 只允许数字、一个负号、小数点：逗号、空格、别的符号都是「不是数字」，不替他清成合法的数。
  if (!/^-?\d*\.?\d*$/.test(text) || text === '-' || text === '.') return 'format'
  if (/^-?\d+\.\d{4,}$/.test(text)) return 'decimals'
  return /^-?\d+(\.\d{1,3})?$/.test(text) ? undefined : 'format'
}

const identityOf = (event: MarketCalendarEvent): Readonly<{ countryCode: string; metricKey: string; periodKey: string }> | undefined => {
  const { countryCode, eventNameKey, periodKey } = event
  if (countryCode === null || eventNameKey === undefined || periodKey === undefined) return undefined
  return { countryCode, metricKey: eventNameKey, periodKey }
}

export function MarketValueRows({ event, text, client, renderSurprise, onValueChanged, consensusBackfill }: {
  event: MarketCalendarEvent
  text: EconomicCalendarText
  /**
   * 「市场预期」行尾那颗「让丑牛查」：已有盘口/数据商值时照样可点（核对），
   * 排队那句会写清「抓到后与现有值并列显示、不覆盖」——由这一块统一给。
   */
  consensusBackfill?: Readonly<{ view?: CalendarBackfillItemView; onSelect: () => void }>
  client?: MarketValueWriteClient
  /**
   * 预期差那一行的渲染（含「多条预期互相矛盾」那套既有判断）：它读的必须是**这一行现在显示的**
   * 两个数，否则读者改完值之后预期差还停在旧值上。
   */
  renderSurprise?: (values: Readonly<{ actual?: string; consensus?: string }>) => ReactNode
  /**
   * 值改过了（保存或清除都算）。上层据此重读这条事件：清除后的**源值我们这边并不知道**
   * （页面给的就是生效值），而且别处显示同一条事实的地方也要跟着变。
   */
  onValueChanged?: () => void
}): ReactElement {
  const resolveKey = useProductTextKey()
  const identity = identityOf(event)
  const initial = (): Readonly<Record<Field, RowValue>> => ({
    consensus: {
      ...(event.consensus?.displayValue === undefined ? {} : { displayValue: event.consensus.displayValue }),
      manual: event.valueSources?.consensus === 'manual',
      // 网上回补值：行尾标「网上回补 · 域名」（用户 2026-12-07）。手填盖过之后不标——那已经是读者的数。
      ...(event.valueSources?.consensus === 'web-backfill' && event.webBackfill?.consensus !== undefined
        ? { webBackfillDomain: event.webBackfill.consensus.domain } : {}),
      ...(event.webBackfillAlternates === undefined || event.webBackfillAlternates.length === 0
        ? {} : { alternates: event.webBackfillAlternates })
    },
    actual: {
      ...(event.providerActual?.displayValue === undefined ? {} : { displayValue: event.providerActual.displayValue }),
      manual: event.valueSources?.actual === 'manual',
      ...(event.valueSources?.actual === 'web-backfill' && event.webBackfill?.actual !== undefined
        ? { webBackfillDomain: event.webBackfill.actual.domain } : {})
    }
  })
  const [values, setValues] = useState<Readonly<Record<Field, RowValue>>>(initial)
  /**
   * 组件**跟着它渲染的那条事件走**：抽屉重读回来（源补了值、读者刚保存过）时，行上的数与来源标记
   * 必须换成新的。只认 props 里这三个会变的东西——组件内部的编辑结果不在这里，保存后不会被冲掉。
   */
  const signature = `${event.consensus?.displayValue ?? ''}|${event.providerActual?.displayValue ?? ''}|${event.valueSources?.updatedAt ?? ''}|${event.valueSources?.consensus ?? ''}|${event.valueSources?.actual ?? ''}|${event.webBackfill?.consensus?.fetchedAt ?? ''}|${event.webBackfill?.actual?.fetchedAt ?? ''}|${event.webBackfillAlternates?.map((alternate) => alternate.value).join(',') ?? ''}`
  const [rendered, setRendered] = useState(signature)
  if (rendered !== signature) {
    // React 允许在渲染期用新 props 调整自己的 state（会立刻重渲染，不产生第二次绘制）。
    setRendered(signature)
    setValues(initial())
  }
  /** 源值：清除后回到的那一个，也是「人工值」相对的东西。 */
  const source = useRef<Readonly<Record<Field, string | undefined>>>({
    consensus: event.consensus?.displayValue, actual: event.providerActual?.displayValue
  })
  source.current = { consensus: event.consensus?.displayValue, actual: event.providerActual?.displayValue }
  const [editing, setEditing] = useState<Field | undefined>(undefined)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<ValueError | undefined>(undefined)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [saved, setSaved] = useState(false)
  const pencilRef = useRef<Record<Field, HTMLButtonElement | null>>({ consensus: null, actual: null })
  /** 收起编辑后要把焦点还给铅笔：那一刻铅笔还没重新挂上，所以留到下一次渲染之后再做。 */
  const [refocus, setRefocus] = useState<Field | undefined>(undefined)
  useEffect(() => {
    if (refocus === undefined) return
    pencilRef.current[refocus]?.focus()
    setRefocus(undefined)
  }, [refocus])


  /**
   * **铅笔只在写入口一定接受时才出现**（用户 2026-12-01：铅笔点开、改完保存不了）。
   *
   * 判据与写入口**同一个**：`calendarValueKey`（服务端也是先过它，不过就 `rejected`）。
   * 以前这里是「三段都有字段」——它比写入口松：段里带 `|`、段太长、只有空白时，字段在、键拼不出来，
   * 于是铅笔出现而保存必失败，成一个假控件。
   */
  const writableKey = identity === undefined ? undefined : calendarValueKey(identity)
  const editable = writableKey !== undefined && client !== undefined
  const open = (field: Field): void => {
    if (!editable) return
    setError(undefined)
    setFailed(false)
    setSaved(false)
    setDraft(values[field].displayValue ?? '')
    setEditing(field)
  }
  const close = (field: Field): void => {
    setEditing(undefined)
    setError(undefined)
    setFailed(false)
    // 焦点回到那颗铅笔，不是回到行首：读者是从那里进来的（渲染之后再还，见 `refocus`）。
    setRefocus(field)
  }
  const submit = async (field: Field): Promise<void> => {
    // 上一次的失败句先撤掉：成功了还挂着「保存失败」就是自相矛盾。
    setFailed(false)
    const invalid = valueInputError(draft)
    setError(invalid)
    if (invalid !== undefined || identity === undefined || client === undefined) return
    const next = draft.trim()
    // 一次提交两侧的当前人工值：只送被改的这一侧会把另一侧的人工值清掉（缺省 = 没有覆盖）。
    const payload = {
      ...identity,
      ...(values.consensus.manual ? { consensus: values.consensus.displayValue ?? '' } : {}),
      ...(values.actual.manual ? { actual: values.actual.displayValue ?? '' } : {}),
      [field]: next
    }
    setSaving(true)
    try {
      const result = await client.setManualValue(payload)
      if (result.state === 'rejected') { setFailed(true); return }
      setValues(current => ({ ...current, [field]: { displayValue: next, manual: true } }))
      setSaved(true)
      close(field)
      onValueChanged?.()
    } catch {
      // 读不到结果不是「存上了」：留在原地让读者重试，值一个字不改。
      setFailed(true)
    } finally {
      setSaving(false)
    }
  }
  const clear = async (field: Field): Promise<void> => {
    if (identity === undefined || client === undefined) return
    const other: Field = field === 'actual' ? 'consensus' : 'actual'
    setSaving(true)
    try {
      // 清一侧 = 只送另一侧的人工值；另一侧没有人工值时整条覆盖消失（就是 clear）。
      const result = values[other].manual
        ? await client.setManualValue({ ...identity, [other]: values[other].displayValue ?? '' })
        : await client.clearManualValue(identity)
      if (result.state === 'rejected') { setFailed(true); return }
      // 清除后的源值我们这边不知道（页面给的就是生效值）：先把这一行标成非人工、收起编辑，
      // 真正的源值由上层重读后带回来。
      setValues(current => ({ ...current, [field]: { manual: false } }))
      setSaved(true)
      close(field)
      onValueChanged?.()
    } catch {
      setFailed(true)
    } finally {
      setSaving(false)
    }
  }

  const row = (field: Field, label: string): ReactElement => {
    const value = values[field]
    const isEditing = editing === field
    // 属性名沿用这一块原来的三个键（`providerActual` 等）：外部的选择器与用例按它们找这一行。
    return <div key={field} data-market-value={field === 'actual' ? 'providerActual' : field} data-manual={value.manual ? 'true' : undefined}>
      <span>{label}
        {value.manual ? <span className="mi-calendar-value__manual"> · {text.details.valueEdit.manual}</span> : null}
        {value.webBackfillDomain === undefined ? null
          : <span className="mi-calendar-value__manual" data-web-backfill={value.webBackfillDomain}>
              · {(field === 'consensus' ? text.details.valueEdit.webConsensus : text.details.valueEdit.webBackfill)
                .replace('{domain}', value.webBackfillDomain)}
            </span>}
        {/* 「两源不一致」：并列的数与各自域名放进 ⓘ（多行说明不塞 tooltip），不替读者选。 */}
        {value.alternates === undefined ? null
          : <span className="mi-calendar-value__manual" data-web-consensus-conflict={value.alternates.length}>
              · {text.details.valueEdit.webConsensusConflict}{' '}
              {helpTrigger({ text: value.alternates.map((alternate) => text.details.valueEdit.webConsensusAlternate
                .replace('{value}', alternate.value)
                .replace('{domain}', alternate.domain ?? text.market.sourceUnknown ?? '')).join('\n') })}
            </span>}
      </span>
      {isEditing
        ? <span className="mi-calendar-value">
            <Input
              aria-invalid={error !== undefined}
              aria-label={text.details.valueEdit.inputAria.replace('{field}', label)}
              className="mi-calendar-value__input"
              onChange={input => { setDraft(input.target.value); setError(undefined) }}
              onKeyDown={input => {
                if (input.key === 'Enter') { input.preventDefault(); void submit(field) }
                // 保存中 Esc 不生效：不让一颗已经发出的写被「取消」掉。
                else if (input.key === 'Escape' && !saving) { input.preventDefault(); close(field) }
              }}
              readOnly={saving}
              // 打开就聚焦并全选，**只在获得焦点那一次**：把 select 放进 ref 回调会在每次渲染
              // （每敲一个字）都重挂一次、把刚输入的内容整段选掉——那会让 `2.9` 存成 `9`。
              autoFocus
              onFocus={input => input.currentTarget.select()}
              size="small"
              value={draft}
            />
            <IconButton ariaLabelKey="pages.intelligence.portal.calendar.details.editTime.save" icon={Check}
              loading={saving} onSelect={() => void submit(field)}
              resolveText={resolveKey} size="sm" />
            <IconButton ariaLabelKey="pages.intelligence.portal.calendar.details.editTime.cancel" disabled={saving} icon={X}
              onSelect={() => close(field)} resolveText={resolveKey} size="sm" />
            {value.manual
              ? <IconButton ariaLabelKey="pages.intelligence.portal.calendar.details.valueEdit.clear" disabled={saving} icon={RotateCcw}
                  onSelect={() => void clear(field)} resolveText={resolveKey} size="sm" />
              : null}
          </span>
        : <span className="mi-calendar-value">
            <strong>{value.displayValue ?? text.market.missingValue}</strong>
            {/* 动作槽顺序 `[查询][编辑]`：查询在前、铅笔在后（界面设计 2026-12-10）。 */}
            {field === 'consensus' && consensusBackfill !== undefined
              ? <CalendarBackfillQuery
                  ariaLabelKey="pages.intelligence.portal.calendar.details.backfill.queryConsensus"
                  item="consensus"
                  onSelect={() => consensusBackfill.onSelect()}
                  resolveText={resolveKey}
                  text={text}
                  view={consensusBackfill.view}
                />
              : null}
            {/* 拼不出身份键时**不给铅笔**，但要说明为什么——默默不出现，读者会以为这个值本来就不让改。 */}
            {!editable && identity !== undefined && client !== undefined
              ? <span className="mi-market-value__unwritable" data-value-unwritable>{text.details.valueEdit.unavailable}</span>
              : null}
            {editable
              ? <IconButton
                  ariaLabelKey="pages.intelligence.portal.calendar.details.valueEdit.editAria"
                  ariaLabelParams={{ field: label }}
                  icon={Pencil}
                  onSelect={() => open(field)}
                  ref={(element) => { pencilRef.current[field] = element as unknown as HTMLButtonElement | null }}
                  resolveText={resolveKey}
                  size="sm"
                />
              // 不可编辑的行留同宽的空槽：三行的数字右缘才在同一条竖线上。
              : <span aria-hidden="true" className="mi-calendar-value__slot" />}
          </span>}
      {error === undefined ? null
        : <span className="mi-calendar-value__error" role="alert">{text.details.valueEdit[error]}</span>}
      {error !== undefined || !failed ? null
        : <span className="mi-calendar-value__error" role="alert">{text.details.valueEdit.failed}</span>}
      {saved && editing !== field ? <span className="mi-calendar-value__status" role="status">{text.details.valueEdit.saved}</span> : null}
    </div>
  }

  return <div className="mi-economic-calendar__values">
    {row('consensus', text.market.consensus)}
    {row('actual', text.market.providerActual)}
    <div data-market-value="providerPrevious">
      <span>{text.market.providerPrevious}
        {event.valueSources?.previous !== 'web-backfill' || event.webBackfill?.previous === undefined ? null
          : <span className="mi-calendar-value__manual" data-web-backfill={event.webBackfill.previous.domain}>
              · {text.details.valueEdit.webBackfill.replace('{domain}', event.webBackfill.previous.domain)}
            </span>}
      </span>
      <span className="mi-calendar-value">
        <strong>{event.providerPrevious?.displayValue ?? text.market.missingValue}</strong>
        <span aria-hidden="true" className="mi-calendar-value__slot" />
      </span>
    </div>
    {renderSurprise === undefined ? null
      : renderSurprise({ ...(values.actual.displayValue === undefined ? {} : { actual: values.actual.displayValue }), ...(values.consensus.displayValue === undefined ? {} : { consensus: values.consensus.displayValue }) })}
  </div>
}
