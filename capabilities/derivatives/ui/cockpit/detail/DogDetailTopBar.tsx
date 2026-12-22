import { LoadingState } from '@platform/ui/components/loading'
import { Segmented } from '@platform/ui/components/segmented'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'

import { useDerivativesText } from '../../../i18n'
import { cockpitVerdictCounts } from '../cockpitVerdictLine'
import dogOrb from '../../assets/dogDetailOrb.png'
import { useDogDetail } from './DogDetailContext'
import { DOG_DETAIL_SECTION_COUNT, formatUsd } from './dogDetailModel'

/**
 * 详情页顶栏：品牌 / 读数与 24h 摘要 / BTC·ETH 分段 / 真实值班状态。
 *
 * 演示标记与 ETH 演示提示不在这里；读数时刻取 `positioning.newestReadingAt ?? pointAt`，
 * 段数取内容区块表长度；加载走平台 LoadingState（inline），BTC/ETH 走平台 Segmented 并套本页皮肤。
 */
export function DogDetailTopBar({ drawer = false }: Readonly<{ drawer?: boolean }>): React.JSX.Element {
  const { resolve } = useDerivativesText()
  const formatTime = useShellTimeFormat()
  const readings = useDogDetail()
  const positioning = readings.positioning
  const asOf = positioning.state === 'available' ? (positioning.newestReadingAt ?? positioning.pointAt) : undefined
  const verdict = cockpitVerdictCounts(readings.extras.liquidationOrders, Date.now())
  const running = readings.runtime?.running === true
  const timeText = positioning.state === 'available'
    ? (asOf === undefined ? resolve('cockpit.notConnected') : formatTime(asOf))
    : positioning.state === 'empty'
      ? resolve('cockpitDrawer.extrasEmpty')
      : resolve('cockpit.notConnected')
  const segmentText = resolve('dogDetail.factsSegments', { count: String(DOG_DETAIL_SECTION_COUNT) })
  return (
    <header className={drawer ? 'top top--drawer' : 'top'}>
      <div className="brand">
        <img className="mark" src={dogOrb} alt={resolve('dogDetail.dogAlt')} />
        <div>
          <h1>{resolve('cockpit.title')} <em>{resolve('dogDetail.brandEnglish')}</em></h1>
          <div className="sub">
            {resolve('dogDetail.brandSub1')}<br />{resolve('dogDetail.brandSub2')}
          </div>
        </div>
      </div>
      <div className="facts">
        <span>
          {resolve('dogDetail.factsReading')}{' '}
          {positioning.state === 'loading'
            ? <LoadingState layout="inline" size="sm" label={resolve('dogDetail.loading')} />
            : <b>{timeText}</b>}{' '}
          {segmentText}
        </span>
        <i />
        <span>
          {readings.extrasLoading ? (
            <LoadingState layout="inline" size="sm" label={resolve('dogDetail.loading')} />
          ) : null}
          {!readings.extrasLoading && verdict.state === 'unreadable' ? resolve('cockpit.notConnected') : null}
          {!readings.extrasLoading && verdict.state === 'zero' ? resolve('cockpitDrawer.verdictZero') : null}
          {!readings.extrasLoading && verdict.state === 'hit' ? (
            <>
              {resolve('dogDetail.verdict24hPrefix')}
              <b>{resolve('dogDetail.verdict24hCount', { count: String(verdict.count) })}</b>
              {resolve('dogDetail.verdict24hMax')}
              <b>{formatUsd(verdict.maxUsd)}</b>
            </>
          ) : null}
        </span>
      </div>
      <div className="pills">
        <span id="coinSeg" className="zd-seg-anchor">
          <Segmented
            items={[{ value: 'btc', labelKey: 'cockpit.assetBtc' }, { value: 'eth', labelKey: 'cockpit.assetEth' }]}
            value={readings.asset}
            onChange={(next) => { readings.setAsset(next === 'eth' ? 'eth' : 'btc') }}
            ariaLabelKey="cockpit.assetGroup"
            resolveText={resolve} />
        </span>
        {running ? <div className="pill live">{resolve('dogDetail.onDuty')}</div> : null}
      </div>
    </header>
  )
}
