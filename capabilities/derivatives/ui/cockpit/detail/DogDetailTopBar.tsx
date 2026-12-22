import { useDerivativesText } from '../../../i18n'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'
import { cockpitVerdictCounts } from '../cockpitVerdictLine'
import dogOrb from '../../assets/dogDetailOrb.png'
import { useDogDetail } from './DogDetailContext'
import { DOG_DETAIL_SECTION_COUNT, formatUsd } from './dogDetailModel'

/**
 * 详情页顶栏：品牌 / 读数与 24h 摘要 / BTC·ETH 分段 / 真实值班状态。
 *
 * 演示标记与 ETH 演示提示不在这里；
 * 读数时刻取 `positioning.newestReadingAt ?? pointAt`，段数取内容区块表长度。
 */
export function DogDetailTopBar({ drawer = false }: Readonly<{ drawer?: boolean }>): React.JSX.Element {
  const { resolve } = useDerivativesText()
  const formatTime = useShellTimeFormat()
  const readings = useDogDetail()
  const positioning = readings.positioning
  const asOf = positioning.state === 'available' ? (positioning.newestReadingAt ?? positioning.pointAt) : undefined
  const verdict = cockpitVerdictCounts(readings.extras.liquidationOrders, Date.now())
  const running = readings.runtime?.running === true
  const timeText = asOf === undefined ? resolve('cockpit.notConnected') : formatTime(asOf)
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
          {resolve('dogDetail.factsReading')} <b>{timeText}</b> {segmentText}
        </span>
        <i />
        <span>
          {verdict.state === 'unreadable' ? resolve('cockpit.notConnected') : null}
          {verdict.state === 'zero' ? resolve('cockpitDrawer.verdictZero') : null}
          {verdict.state === 'hit' ? (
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
        <div className="seg" id="coinSeg" role="group" aria-label={resolve('cockpit.assetGroup')}>
          <button type="button" className={readings.asset === 'btc' ? 'on' : undefined} aria-pressed={readings.asset === 'btc'}
            onClick={() => { readings.setAsset('btc') }}>{resolve('cockpit.assetBtc')}</button>
          <button type="button" className={readings.asset === 'eth' ? 'on' : undefined} aria-pressed={readings.asset === 'eth'}
            onClick={() => { readings.setAsset('eth') }}>{resolve('cockpit.assetEth')}</button>
        </div>
        {running ? <div className="pill live">{resolve('dogDetail.onDuty')}</div> : null}
      </div>
    </header>
  )
}
