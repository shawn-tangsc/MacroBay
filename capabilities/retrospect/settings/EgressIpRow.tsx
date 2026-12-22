/**
 * 设置面「对外 IP」一行（技术设计 §3.6；N48 / B1-14）。
 *
 * - 只用于本页显示：不写日志、不落盘、不进凭据状态/证据包/模型输入；
 * - 三态：加载中（平台 LoadingSpinner + 状态文本）/ 有值（IP + IPv4|IPv6 + 检测时刻，可选中复制，不加复制按钮）/ 取不到（原因句 + 重试）；
 * - 不显示内网/回环地址，不写 0，不写「没有 IP」；
 * - 读屏：整行 role="group" 以标签命名，状态文本进 role="status" live 区，重试/刷新按钮在 live 区外。
 */
import type { ReactElement } from 'react'
import { useId } from 'react'

import { Button } from 'antd'

import { LoadingSpinner } from '@platform/ui/components/loading'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'

import type { EgressIpResult } from '../contracts/egressIp'
import { useRetrospectText } from '../i18n'

export type EgressIpRowProps = Readonly<{
  /** null = 还在请求（加载中）；有结果即三态之一。 */
  value: EgressIpResult | null
  onRequest: () => void
}>

const PRIVATE_IPV4 = /^(?:10\.|127\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/u
const PRIVATE_IPV6 = /^(?:::1|::|fe80:|f[cd][0-9a-f]{2}:)/iu

function isDisplayableEgressIp(value: EgressIpResult): boolean {
  if (value.state !== 'available') return false
  return value.family === 'ipv4' ? !PRIVATE_IPV4.test(value.ip) : !PRIVATE_IPV6.test(value.ip)
}

/** 内网/回环地址不当成对外 IP 显示：落成「返回无法识别」的拿不到态（不写 0、不写「没有 IP」）。 */
function shownValue(value: EgressIpResult | null): EgressIpResult | null {
  if (value === null || value.state !== 'available' || isDisplayableEgressIp(value)) return value
  return { state: 'unavailable', reason: 'invalid-response', checkedAt: value.checkedAt }
}

export function EgressIpRow(props: EgressIpRowProps): ReactElement {
  const { t } = useRetrospectText()
  const formatTime = useShellTimeFormat()
  const labelId = useId()
  const value = shownValue(props.value)

  return <div
    aria-labelledby={labelId}
    className="retrospect-settings__egress"
    data-egress-ip-state={value === null ? 'loading' : value.state}
    role="group">
    <span className="retrospect-settings__egress-label" id={labelId}>{t('retrospect.settings.egressIp.label')}</span>
    <div className="retrospect-settings__egress-body">
      {value === null
        ? <span
          aria-atomic="true"
          aria-busy="true"
          aria-live="polite"
          className="retrospect-settings__egress-state"
          role="status">
          <LoadingSpinner size="sm" />
          <span>{t('retrospect.settings.egressIp.loading')}</span>
        </span>
        : value.state === 'available'
          ? <>
            <span
              aria-atomic="true"
              aria-live="polite"
              className="retrospect-settings__egress-state"
              role="status">
              <span className="retrospect-settings__egress-value" data-egress-ip="true">{value.ip}</span>
              <span className="retrospect-settings__egress-meta">
                {t(`retrospect.settings.egressIp.family.${value.family}`)}
              </span>
              <span className="retrospect-settings__egress-meta">
                {t('retrospect.settings.egressIp.checkedAt', { time: formatTime(value.checkedAt, 'minute') })}
              </span>
            </span>
            <Button onClick={props.onRequest} size="small" type="text">
              {t('retrospect.settings.egressIp.refresh')}
            </Button>
          </>
          : <>
            <span
              aria-atomic="true"
              aria-live="polite"
              className="retrospect-settings__egress-state retrospect-settings__egress-error"
              role="status">
              <span>{t('retrospect.settings.egressIp.unavailable')}</span>
              <span className="retrospect-settings__egress-reason">
                {t(`retrospect.settings.egressIp.reason.${value.reason}`)}
              </span>
            </span>
            <Button onClick={props.onRequest} size="small" type="text">
              {t('retrospect.settings.egressIp.retry')}
            </Button>
          </>}
      <span className="retrospect-settings__hint">{t('retrospect.settings.egressIp.hint')}</span>
    </div>
  </div>
}
