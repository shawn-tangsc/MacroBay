import { describe, expect, it } from 'vitest'

import { crossAssetEventFamilies, crossAssetEventFamilyOf } from '../../../../contracts/macro/crossAssetEventFamilies'
import { isRegisteredReleaseKey } from '../../../../contracts/macro/macroCalendarReleaseIdentity'
import {
  marketCalendarReleaseGroupByMetricKey,
  marketCalendarReleaseGroupPrimary
} from '../../../../service/intelligence/macro-calendar/marketCalendarReleaseGroups'
import { productText } from '../../../shared/i18n/productText'

/**
 * 名字带的族表与服务侧那张发布组表**必须一致**。
 *
 * 名字带要认「同一分钟里哪几条是同一次发布」，而那是服务侧 `marketCalendarReleaseGroups` 的知识
 * （166 码 / 57 组 + 每组主测度）。渲染层不能 import 服务模块，所以 `contracts` 里带了一份**只用得到的
 * 六个族**的最小镜像；这份镜像一旦与服务侧分叉，读者就会看到「CPI 与核心 CPI 各有各的名字」而另一处
 * 又合并了——两份真值迟早对不上。所以这里逐条对齐：
 *
 * - 成员码必须真的属于这一组（服务侧表说了算）；
 * - 主测度必须就是服务侧那一组的主测度（点击打开谁，只有一处）；
 * - 官方发布键必须是已注册发布（否则它在带上永远认不出族）；
 * - `legacy` 里的码必须**还不在**服务侧表里（等它补进去，这条就红，提示把这行删掉）；
 * - 中英两语文案键必须齐全（缺一条，那一族在屏幕上就读不出名字）。
 *
 * 这份守卫红了只有两种处理：改镜像追上服务侧，或把已经不需要的 legacy 行删掉。不许改守卫。
 */
describe('crossAssetEventFamilies 与服务侧发布组表一致', () => {
  it('every member metric belongs to that group in the service table', () => {
    for (const family of crossAssetEventFamilies) {
      for (const metricKey of family.members) {
        expect(marketCalendarReleaseGroupByMetricKey[metricKey], `${family.group} / ${metricKey}`)
          .toBe(family.group)
      }
    }
  })

  it('every family primary is the group primary the service table picked', () => {
    for (const family of crossAssetEventFamilies) {
      // FOMC 是产品 §2.1 新建的一组：服务侧表里还没有它，主测度是事件码，单独在下面钉。
      if (family.group === 'us-fomc-decision') continue
      expect(marketCalendarReleaseGroupPrimary[family.group], family.group).toBe(family.primary)
    }
  })

  it('every release key is a registered release, so an official row can be recognised', () => {
    for (const family of crossAssetEventFamilies) {
      for (const releaseKey of family.releaseKeys) {
        expect(isRegisteredReleaseKey(releaseKey), `${family.group} / ${releaseKey}`).toBe(true)
      }
    }
  })

  it('keeps legacy aliases only while the service table has not picked them up', () => {
    // 服务侧补进来以后，这一行就是第二份真值：删掉 legacy 里的那一项，守卫会重新变绿。
    for (const family of crossAssetEventFamilies) {
      for (const legacyKey of family.legacy ?? []) {
        expect(marketCalendarReleaseGroupByMetricKey[legacyKey], `${family.group} / ${legacyKey}`).toBeUndefined()
      }
    }
  })

  it('has a family name in both locales for every family', () => {
    for (const locale of ['zh-CN', 'en-US'] as const) {
      const names = productText[locale].pages.intelligence.portal.dashboard.crossAsset.eventFamily
      for (const family of crossAssetEventFamilies) {
        const name = (names as Record<string, string>)[family.group]
        expect(name, `${locale} / ${family.group}`).toBeTruthy()
        // 族名是读者看的名字，不许把组 id 或码露出去。
        expect(name).not.toContain('us-')
        expect(name).not.toMatch(/^[A-Z]+\.[A-Z_]+\./u)
      }
    }
  })
})

describe('crossAssetEventFamilyOf', () => {
  it('recognises a member metric code, a legacy alias, a release key and the FOMC date pattern', () => {
    expect(crossAssetEventFamilyOf({ eventNameKey: 'US.CPI.SA.MOM' })).toBe('us-cpi')
    expect(crossAssetEventFamilyOf({ eventNameKey: 'US.REAL_GDP.NONE.ANNUALIZED_QOQ' })).toBe('us-gdp')
    // 官方行的 `titleKey` 是已注册发布键。
    expect(crossAssetEventFamilyOf({ titleKey: 'nonfarm-payrolls' })).toBe('us-employment-situation')
    // FOMC 的身份是「类别 + 日期」的事件码。
    expect(crossAssetEventFamilyOf({ eventNameKey: 'US.FOMC.2026-12-09' })).toBe('us-fomc-decision')
  })

  it('says nothing for anything it cannot recognise, instead of guessing from the wording', () => {
    // 措辞不是身份：认不出就 `undefined`，名字带按原先的样子列名字。
    expect(crossAssetEventFamilyOf({ eventNameKey: 'US.UNKNOWN.METRIC' })).toBeUndefined()
    expect(crossAssetEventFamilyOf({ title: '平均时薪（月率）' } as never)).toBeUndefined()
    expect(crossAssetEventFamilyOf({})).toBeUndefined()
  })

  it('does not treat the GDP nowcast as the GDP release', () => {
    // `us-gdp` 与 `us-gdp-nowcast` 是两个组：把预测值并进官方 GDP 会让读者把估算当成事实。
    expect(crossAssetEventFamilyOf({ eventNameKey: 'US.GDP_NOWCAST.SA.ANNUALIZED_QOQ' })).toBeUndefined()
  })
})
