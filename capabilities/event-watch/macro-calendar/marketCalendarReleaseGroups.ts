import { germanTierByMetricKey } from './marketCalendarGermanSourceMappings'
import { fomcDecisionReleaseGroup, releaseGroupOfMetricKey } from './marketCalendarReleaseGroupAliases'
import type { UsMetricCode } from './marketCalendarCodeNames'

/**
 * 发布组与主测度：**从 19 号表落成的代码常量**（164 个码 / 57 组）。
 *
 * 下面三张表的表体都用 `satisfies` 校过类型（裁定 2026-11-25）：键是码本体的按
 * `Partial<Record<UsMetricCode, …>>` 校键，值是码本体的按 `Record<string, UsMetricCode>` 校值。
 * 写一个名称表里没有的码就编译红；对外的类型不变，调用方不必跟着改。
 *
 * 为什么要有：分析侧配额「同一发布组最多进 N 条」需要用组；组内挑哪几条要用主测度。
 * **运行时不许去读 `docs-private` 的 CSV**——那是内部文档，改一个字运行时行为就跟着变，版本记录里什么都没有。
 *
 * 注意：`us-gdp` 与 `us-gdp-nowcast` 是**两个组**（后者是即时预测，不是 BEA 实质 GDP），共用身份会让卡片把预测值当官方值。
 */
export const marketCalendarReleaseGroupByMetricKey: Readonly<Record<string, string>> = Object.freeze({
  'US.ADP.SA.CHANGE': 'us-adp',
  'US.AHE.NSA.YOY': 'us-employment-situation',
  'US.AHE.SA.MOM': 'us-employment-situation',
  'US.API_CRUDE_STOCKS.NONE.CHANGE': 'us-api-petroleum',
  'US.API_CUSHING_STOCKS.NONE.CHANGE': 'us-api-petroleum',
  'US.API_DISTILLATE_STOCKS.NONE.CHANGE': 'us-api-petroleum',
  'US.API_GASOLINE_STOCKS.NONE.CHANGE': 'us-api-petroleum',
  'US.AVERAGE_WEEKLY_HOURS.SA.LEVEL': 'us-employment-situation',
  'US.BAKER_HUGHES_GAS_RIGS.NONE.COUNT': 'us-baker-hughes',
  'US.BAKER_HUGHES_OIL_RIGS.NONE.COUNT': 'us-baker-hughes',
  'US.BAKER_HUGHES_TOTAL_RIGS.NONE.COUNT': 'us-baker-hughes',
  'US.BUILDING_PERMITS.NONE.COUNT': 'us-housing-starts',
  'US.BUILDING_PERMITS.NONE.MOM': 'us-housing-starts',
  'US.BUSINESS_INVENTORIES.SA.MOM': 'us-inventories-sales',
  'US.CAPACITY_UTILIZATION.SA.RATE': 'us-industrial-production',
  'US.CASE_SHILLER_COMPOSITE.NSA.YOY': 'us-case-shiller',
  'US.CASE_SHILLER_COMPOSITE.SA.MOM': 'us-case-shiller',
  'US.CHALLENGER_JOB_CUTS.NONE.COUNT': 'us-challenger',
  'US.CHALLENGER_JOB_CUTS.NONE.MOM': 'us-challenger',
  'US.CHALLENGER_JOB_CUTS.NONE.YOY': 'us-challenger',
  'US.CHICAGO_FED_NATIONAL_ACTIVITY.NONE.LEVEL': 'us-chicago-fed-activity',
  'US.CHICAGO_PMI.SA.LEVEL': 'us-chicago-pmi',
  'US.CONFERENCE_BOARD_CONFIDENCE.NONE.LEVEL': 'us-conference-board',
  'US.CONSTRUCTION_SPENDING.SA.MOM': 'us-construction-spending',
  'US.CONSUMER_CONFIDENCE.SA.LEVEL': 'us-conference-board',
  'US.CONSUMER_CREDIT.SA.CHANGE': 'us-consumer-credit',
  'US.CORE_CAPEX_ORDERS.SA.MOM': 'us-durable-goods',
  'US.CORE_CPI.NSA.YOY': 'us-cpi',
  'US.CORE_CPI.SA.LEVEL': 'us-cpi',
  'US.CORE_CPI.SA.MOM': 'us-cpi',
  'US.CORE_PCE.NSA.YOY': 'us-pce',
  'US.CORE_PCE.SA.YOY': 'us-pce',
  'US.CORE_PCE.SA.MOM': 'us-pce',
  'US.CORE_PPI.NSA.YOY': 'us-ppi',
  'US.CORE_PPI.SA.MOM': 'us-ppi',
  'US.CORPORATE_PROFITS.SA.QOQ': 'us-corporate-profits',
  'US.CPI.NSA.LEVEL': 'us-cpi',
  'US.CPI.NSA.YOY': 'us-cpi',
  'US.CPI.SA.MOM': 'us-cpi',
  'US.CPI_CLEVELAND.NONE.MOM': 'us-cpi-nowcast',
  'US.CURRENT_ACCOUNT.NONE.DIFF': 'us-current-account',
  'US.DALLAS_FED_MANUFACTURING.SA.LEVEL': 'us-dallas-fed',
  'US.DALLAS_FED_SERVICES.SA.LEVEL': 'us-dallas-fed',
  'US.DALLAS_FED_SERVICES_REVENUES.SA.LEVEL': 'us-dallas-fed',
  'US.DURABLE_GOODS_EX_DEFENSE.SA.MOM': 'us-durable-goods',
  'US.DURABLE_GOODS_EX_TRANSPORT.SA.MOM': 'us-durable-goods',
  'US.DURABLE_GOODS_ORDERS.SA.MOM': 'us-durable-goods',
  'US.EIA_CRUDE_STOCKS.NONE.CHANGE': 'us-eia-weekly-petroleum',
  'US.EIA_CUSHING_STOCKS.NONE.CHANGE': 'us-eia-weekly-petroleum',
  'US.EIA_DISTILLATE_STOCKS.NONE.CHANGE': 'us-eia-weekly-petroleum',
  'US.EIA_GASOLINE_STOCKS.NONE.CHANGE': 'us-eia-weekly-petroleum',
  'US.EIA_NATURAL_GAS_STOCKS.NONE.CHANGE': 'us-eia-natural-gas',
  'US.EIA_REFINERY_UTILIZATION.NONE.RATE': 'us-eia-weekly-petroleum',
  'US.EMPIRE_STATE_MANUFACTURING.SA.LEVEL': 'us-empire-state',
  'US.EXISTING_HOME_SALES.SA.COUNT': 'us-existing-home-sales',
  'US.EXISTING_HOME_SALES.SA.MOM': 'us-existing-home-sales',
  'US.EXPORTS.NONE.AMOUNT': 'us-trade-balance',
  'US.EXPORT_PRICES.NSA.YOY': 'us-import-export-prices',
  'US.EXPORT_PRICES.SA.MOM': 'us-import-export-prices',
  'US.FACTORY_ORDERS.SA.MOM': 'us-factory-orders',
  'US.FACTORY_ORDERS_EX_TRANSPORT.SA.MOM': 'us-factory-orders',
  'US.FEDERAL_BUDGET.NONE.DIFF': 'us-federal-budget',
  'US.FHFA_HOUSE_PRICE.NSA.YOY': 'us-fhfa-house-price',
  'US.FHFA_HOUSE_PRICE.SA.LEVEL': 'us-fhfa-house-price',
  'US.FHFA_HOUSE_PRICE.SA.MOM': 'us-fhfa-house-price',
  'US.GDP.SA.ANNUALIZED_QOQ': 'us-gdp',
  'US.GDP_NOWCAST.SA.ANNUALIZED_QOQ': 'us-gdp-nowcast',
  'US.GOVERNMENT_PAYROLLS.SA.CHANGE': 'us-employment-situation',
  'US.GSCPI.NONE.LEVEL': 'us-gscpi',
  'US.HOUSING_STARTS.SA.COUNT': 'us-housing-starts',
  'US.HOUSING_STARTS.SA.MOM': 'us-housing-starts',
  'US.IMPORTS.NONE.AMOUNT': 'us-trade-balance',
  'US.IMPORT_PRICES.NSA.YOY': 'us-import-export-prices',
  'US.IMPORT_PRICES.SA.MOM': 'us-import-export-prices',
  'US.INDUSTRIAL_PRODUCTION.NSA.YOY': 'us-industrial-production',
  'US.INDUSTRIAL_PRODUCTION.SA.MOM': 'us-industrial-production',
  'US.INFLATION_EXPECTATIONS.NONE.LEVEL': 'us-inflation-expectations',
  'US.ISM_MANUFACTURING.SA.LEVEL': 'us-ism-manufacturing',
  'US.ISM_MANUFACTURING_EMPLOYMENT.SA.LEVEL': 'us-ism-manufacturing',
  'US.ISM_MANUFACTURING_INVENTORIES.SA.LEVEL': 'us-ism-manufacturing',
  'US.ISM_MANUFACTURING_NEW_ORDERS.SA.LEVEL': 'us-ism-manufacturing',
  'US.ISM_MANUFACTURING_PRICES.SA.LEVEL': 'us-ism-manufacturing',
  'US.ISM_MANUFACTURING_PRODUCTION.SA.LEVEL': 'us-ism-manufacturing',
  'US.ISM_SERVICES.SA.LEVEL': 'us-ism-services',
  'US.ISM_SERVICES_BUSINESS_ACTIVITY.SA.LEVEL': 'us-ism-services',
  'US.ISM_SERVICES_EMPLOYMENT.SA.LEVEL': 'us-ism-services',
  'US.ISM_SERVICES_INVENTORIES.SA.LEVEL': 'us-ism-services',
  'US.ISM_SERVICES_NEW_ORDERS.SA.LEVEL': 'us-ism-services',
  'US.ISM_SERVICES_PRICES.SA.LEVEL': 'us-ism-services',
  'US.ISM_SERVICES_SUPPLIER_DELIVERIES.SA.LEVEL': 'us-ism-services',
  'US.JOBLESS_CLAIMS_4W_AVERAGE.SA.AVERAGE': 'us-jobless-claims',
  'US.JOBLESS_CLAIMS_CONTINUING.SA.COUNT': 'us-jobless-claims',
  'US.JOBLESS_CLAIMS_INITIAL.SA.COUNT': 'us-jobless-claims',
  'US.JOLTS_OPENINGS.SA.COUNT': 'us-jolts',
  'US.JOLTS_QUITS.SA.COUNT': 'us-jolts',
  'US.KANSAS_FED_COMPOSITE.SA.LEVEL': 'us-kansas-fed',
  'US.KANSAS_FED_MANUFACTURING.SA.LEVEL': 'us-kansas-fed',
  'US.LEI.SA.MOM': 'us-lei',
  'US.LEI_EMPLOYMENT_TRENDS.NONE.LEVEL': 'us-lei',
  'US.LOGISTICS_MANAGERS_INDEX.NONE.LEVEL': 'us-logistics-managers',
  'US.MANUFACTURING_PAYROLLS.SA.CHANGE': 'us-employment-situation',
  'US.MANUFACTURING_PRODUCTION.NSA.YOY': 'us-industrial-production',
  'US.MANUFACTURING_PRODUCTION.SA.MOM': 'us-industrial-production',
  'US.MBA_APPLICATIONS.NONE.LEVEL': 'us-mba',
  'US.MBA_PURCHASE_INDEX.NONE.LEVEL': 'us-mba',
  'US.MBA_RATE_30Y.NONE.RATE': 'us-mba',
  'US.MBA_REFINANCE_INDEX.NONE.LEVEL': 'us-mba',
  'US.MICHIGAN_CURRENT.NONE.LEVEL': 'us-michigan',
  'US.MICHIGAN_EXPECTATIONS.NONE.LEVEL': 'us-michigan',
  'US.MICHIGAN_INFLATION_1Y.NONE.LEVEL': 'us-michigan',
  'US.MICHIGAN_INFLATION_5Y.NONE.LEVEL': 'us-michigan',
  'US.MICHIGAN_SENTIMENT.NONE.LEVEL': 'us-michigan',
  'US.MORTGAGE_RATE_15Y.NONE.RATE': 'us-mortgage-rates',
  'US.MORTGAGE_RATE_30Y.NONE.RATE': 'us-mortgage-rates',
  'US.NAHB_HOUSING_MARKET.NONE.LEVEL': 'us-nahb',
  'US.NEW_HOME_SALES.SA.COUNT': 'us-new-home-sales',
  'US.NEW_HOME_SALES.SA.MOM': 'us-new-home-sales',
  'US.NFIB_OPTIMISM.NONE.LEVEL': 'us-nfib',
  'US.NONFARM.SA.CHANGE': 'us-employment-situation',
  'US.PARTICIPATION_RATE.SA.RATE': 'us-employment-situation',
  'US.PCE.NSA.YOY': 'us-pce',
  'US.PCE.SA.YOY': 'us-pce',
  'US.PCE.SA.MOM': 'us-pce',
  'US.PENDING_HOME_SALES.NSA.YOY': 'us-pending-home-sales',
  'US.PENDING_HOME_SALES.SA.MOM': 'us-pending-home-sales',
  'US.PERSONAL_INCOME.SA.MOM': 'us-pce',
  'US.PERSONAL_SPENDING.SA.MOM': 'us-pce',
  'US.PHILLY_FED_BUSINESS_CONDITIONS.SA.LEVEL': 'us-philly-fed',
  'US.PHILLY_FED_CAPEX.SA.LEVEL': 'us-philly-fed',
  'US.PHILLY_FED_EMPLOYMENT.SA.LEVEL': 'us-philly-fed',
  'US.PHILLY_FED_MANUFACTURING.SA.LEVEL': 'us-philly-fed',
  'US.PHILLY_FED_NEW_ORDERS.SA.LEVEL': 'us-philly-fed',
  'US.PHILLY_FED_PRICES_PAID.SA.LEVEL': 'us-philly-fed',
  'US.PPI.NSA.YOY': 'us-ppi',
  'US.PPI.SA.LEVEL': 'us-ppi',
  'US.PPI.SA.MOM': 'us-ppi',
  'US.PPI_EX_FOOD_ENERGY_TRADE.NSA.YOY': 'us-ppi',
  'US.PPI_EX_FOOD_ENERGY_TRADE.SA.MOM': 'us-ppi',
  'US.PPI_FINAL_DEMAND.NSA.YOY': 'us-ppi',
  'US.PPI_FINAL_DEMAND.SA.MOM': 'us-ppi',
  'US.PRIVATE_PAYROLLS.SA.CHANGE': 'us-employment-situation',
  'US.PRODUCTIVITY.SA.QOQ': 'us-productivity-costs',
  'US.REAL_AHE.NONE.MOM': 'us-employment-situation',
  'US.REAL_AHE.NONE.YOY': 'us-employment-situation',
  'US.REDBOOK_RETAIL_SALES.NONE.YOY': 'us-redbook',
  'US.RETAIL_INVENTORIES_EX_AUTOS.SA.MOM': 'us-inventories-sales',
  'US.RETAIL_SALES.NSA.YOY': 'us-retail-sales',
  'US.RETAIL_SALES.SA.MOM': 'us-retail-sales',
  'US.RETAIL_SALES_CONTROL_GROUP.SA.MOM': 'us-retail-sales',
  'US.RETAIL_SALES_EX_AUTOS.SA.MOM': 'us-retail-sales',
  'US.RETAIL_SALES_EX_GAS_AUTOS.SA.MOM': 'us-retail-sales',
  'US.RICHMOND_FED_MANUFACTURING.SA.LEVEL': 'us-richmond-fed',
  'US.RICHMOND_FED_SERVICES.SA.LEVEL': 'us-richmond-fed',
  'US.RICHMOND_FED_SHIPMENTS.SA.LEVEL': 'us-richmond-fed',
  'US.SP_COMPOSITE_PMI.SA.LEVEL': 'us-sp-global-pmi',
  'US.SP_MANUFACTURING_PMI.SA.LEVEL': 'us-sp-global-pmi',
  'US.SP_SERVICES_PMI.SA.LEVEL': 'us-sp-global-pmi',
  'US.TRADE_BALANCE.NONE.DIFF': 'us-trade-balance',
  'US.UNEMPLOYMENT.SA.RATE': 'us-employment-situation',
  'US.UNEMPLOYMENT_U6.SA.RATE': 'us-employment-situation',
  'US.UNIT_LABOR_COSTS.SA.QOQ': 'us-productivity-costs',
  'US.USED_CAR_PRICES.NONE.MOM': 'us-used-car-prices',
  'US.USED_CAR_PRICES.NONE.YOY': 'us-used-car-prices',
  'US.VEHICLE_SALES.SA.COUNT': 'us-vehicle-sales',
  'US.WHOLESALE_INVENTORIES.SA.MOM': 'us-inventories-sales',
  'US.WHOLESALE_SALES.SA.MOM': 'us-inventories-sales',
} satisfies Readonly<Partial<Record<UsMetricCode, string>>>)

/** 每个组的主测度（组内排序用；组内没有主测度就不排第一）。 */
export const marketCalendarReleaseGroupPrimary: Readonly<Record<string, string>> = Object.freeze({
  'us-adp': 'US.ADP.SA.CHANGE',
  'us-api-petroleum': 'US.API_CRUDE_STOCKS.NONE.CHANGE',
  'us-baker-hughes': 'US.BAKER_HUGHES_OIL_RIGS.NONE.COUNT',
  'us-case-shiller': 'US.CASE_SHILLER_COMPOSITE.SA.MOM',
  'us-challenger': 'US.CHALLENGER_JOB_CUTS.NONE.COUNT',
  'us-chicago-fed-activity': 'US.CHICAGO_FED_NATIONAL_ACTIVITY.NONE.LEVEL',
  'us-chicago-pmi': 'US.CHICAGO_PMI.SA.LEVEL',
  'us-conference-board': 'US.CONFERENCE_BOARD_CONFIDENCE.NONE.LEVEL',
  'us-construction-spending': 'US.CONSTRUCTION_SPENDING.SA.MOM',
  'us-consumer-credit': 'US.CONSUMER_CREDIT.SA.CHANGE',
  'us-corporate-profits': 'US.CORPORATE_PROFITS.SA.QOQ',
  'us-cpi': 'US.CPI.NSA.YOY',
  'us-cpi-nowcast': 'US.CPI_CLEVELAND.NONE.MOM',
  'us-current-account': 'US.CURRENT_ACCOUNT.NONE.DIFF',
  'us-dallas-fed': 'US.DALLAS_FED_MANUFACTURING.SA.LEVEL',
  'us-durable-goods': 'US.DURABLE_GOODS_ORDERS.SA.MOM',
  'us-eia-natural-gas': 'US.EIA_NATURAL_GAS_STOCKS.NONE.CHANGE',
  'us-eia-weekly-petroleum': 'US.EIA_CRUDE_STOCKS.NONE.CHANGE',
  'us-empire-state': 'US.EMPIRE_STATE_MANUFACTURING.SA.LEVEL',
  'us-employment-situation': 'US.NONFARM.SA.CHANGE',
  'us-existing-home-sales': 'US.EXISTING_HOME_SALES.SA.COUNT',
  'us-factory-orders': 'US.FACTORY_ORDERS.SA.MOM',
  'us-federal-budget': 'US.FEDERAL_BUDGET.NONE.DIFF',
  'us-fhfa-house-price': 'US.FHFA_HOUSE_PRICE.SA.MOM',
  'us-gdp': 'US.GDP.SA.ANNUALIZED_QOQ',
  'us-gdp-nowcast': 'US.GDP_NOWCAST.SA.ANNUALIZED_QOQ',
  'us-gscpi': 'US.GSCPI.NONE.LEVEL',
  'us-housing-starts': 'US.HOUSING_STARTS.SA.COUNT',
  'us-import-export-prices': 'US.IMPORT_PRICES.SA.MOM',
  'us-industrial-production': 'US.INDUSTRIAL_PRODUCTION.SA.MOM',
  'us-inflation-expectations': 'US.INFLATION_EXPECTATIONS.NONE.LEVEL',
  'us-inventories-sales': 'US.BUSINESS_INVENTORIES.SA.MOM',
  'us-ism-manufacturing': 'US.ISM_MANUFACTURING.SA.LEVEL',
  'us-ism-services': 'US.ISM_SERVICES.SA.LEVEL',
  'us-jobless-claims': 'US.JOBLESS_CLAIMS_INITIAL.SA.COUNT',
  'us-jolts': 'US.JOLTS_OPENINGS.SA.COUNT',
  'us-kansas-fed': 'US.KANSAS_FED_COMPOSITE.SA.LEVEL',
  'us-lei': 'US.LEI.SA.MOM',
  'us-logistics-managers': 'US.LOGISTICS_MANAGERS_INDEX.NONE.LEVEL',
  'us-mba': 'US.MBA_APPLICATIONS.NONE.LEVEL',
  'us-michigan': 'US.MICHIGAN_SENTIMENT.NONE.LEVEL',
  'us-mortgage-rates': 'US.MORTGAGE_RATE_30Y.NONE.RATE',
  'us-nahb': 'US.NAHB_HOUSING_MARKET.NONE.LEVEL',
  'us-new-home-sales': 'US.NEW_HOME_SALES.SA.COUNT',
  'us-nfib': 'US.NFIB_OPTIMISM.NONE.LEVEL',
  // PCE 组的主测度现在读**季调**码：BEA 的公布口径就是季调，旧 NSA 码留空（等未季调来源），
  // 指向空码会让组内排序把一个永远没有值的码排第一。
  'us-pce': 'US.CORE_PCE.SA.YOY',
  'us-pending-home-sales': 'US.PENDING_HOME_SALES.SA.MOM',
  'us-philly-fed': 'US.PHILLY_FED_MANUFACTURING.SA.LEVEL',
  'us-ppi': 'US.PPI.NSA.YOY',
  'us-productivity-costs': 'US.PRODUCTIVITY.SA.QOQ',
  'us-redbook': 'US.REDBOOK_RETAIL_SALES.NONE.YOY',
  'us-retail-sales': 'US.RETAIL_SALES.SA.MOM',
  'us-richmond-fed': 'US.RICHMOND_FED_MANUFACTURING.SA.LEVEL',
  'us-sp-global-pmi': 'US.SP_COMPOSITE_PMI.SA.LEVEL',
  'us-trade-balance': 'US.TRADE_BALANCE.NONE.DIFF',
  'us-used-car-prices': 'US.USED_CAR_PRICES.NONE.MOM',
  'us-vehicle-sales': 'US.VEHICLE_SALES.SA.COUNT',
} satisfies Readonly<Record<string, UsMetricCode>>)


/**
 * **指标分级**（`tier`）：从 19 号表落成，**和上面的组、主测度同处一个文件**——
 * 分级不是映射表的属性，是指标的属性，运行时要能就地拿到（否则「一级不受组内上限约束」
 * 只能回头去猜）。表里的 `4` 是「未分级」，**不写进来**：缺席就是未分级，不拿档位去顶。
 *
 * 三条用法约束（规范 §2.5）：只决定「谁不许被挤掉」；**不进 `importance`**（那是源给的）；
 * 一级缺失要显式上报，且「该期还没到」与「读不到」分开写。
 *
 * 跨域事实：一级 5 项在日历域只有 3 项 12 个码（CPI/就业/PCE 各 4），第 ① 项在政策卡、
 * 第 ⑤ 项在利率链——**它们缺数据时，日历一行都不会少**。
 */
export const marketCalendarTierByMetricKey: Readonly<Record<string, 1 | 2 | 3>> = Object.freeze({
  'US.AHE.NSA.YOY': 1,
  'US.AHE.SA.MOM': 1,
  'US.CORE_CPI.NSA.YOY': 1,
  'US.CORE_CPI.SA.MOM': 1,
  // 'US.CORE_PCE.NSA.YOY' 是同一个概念的未季调变体：今天没有源，与季调那条并列会让日历出现两条。
  // 降为未分级（表里的 4 → 常量里就是 undefined）：不进日历格子、计入数字，码与组都保留。
  'US.CORE_PCE.SA.YOY': 1,
  'US.CORE_PCE.SA.MOM': 1,
  'US.CPI.NSA.YOY': 1,
  'US.CPI.SA.MOM': 1,
  'US.NONFARM.SA.CHANGE': 1,
  // 'US.PCE.NSA.YOY' 是同一个概念的未季调变体：今天没有源，与季调那条并列会让日历出现两条。
  // 降为未分级（表里的 4 → 常量里就是 undefined）：不进日历格子、计入数字，码与组都保留。
  'US.PCE.SA.YOY': 1,
  'US.PCE.SA.MOM': 1,
  'US.UNEMPLOYMENT.SA.RATE': 1,
  'US.GDP.SA.ANNUALIZED_QOQ': 2,
  'US.GDP_NOWCAST.SA.ANNUALIZED_QOQ': 2,
  'US.INFLATION_EXPECTATIONS.NONE.LEVEL': 2,
  'US.ISM_MANUFACTURING.SA.LEVEL': 2,
  'US.ISM_MANUFACTURING_EMPLOYMENT.SA.LEVEL': 2,
  'US.ISM_MANUFACTURING_INVENTORIES.SA.LEVEL': 2,
  'US.ISM_MANUFACTURING_NEW_ORDERS.SA.LEVEL': 2,
  'US.ISM_MANUFACTURING_PRICES.SA.LEVEL': 2,
  'US.ISM_MANUFACTURING_PRODUCTION.SA.LEVEL': 2,
  'US.ISM_SERVICES.SA.LEVEL': 2,
  'US.ISM_SERVICES_BUSINESS_ACTIVITY.SA.LEVEL': 2,
  'US.ISM_SERVICES_EMPLOYMENT.SA.LEVEL': 2,
  'US.ISM_SERVICES_INVENTORIES.SA.LEVEL': 2,
  'US.ISM_SERVICES_NEW_ORDERS.SA.LEVEL': 2,
  'US.ISM_SERVICES_PRICES.SA.LEVEL': 2,
  'US.ISM_SERVICES_SUPPLIER_DELIVERIES.SA.LEVEL': 2,
  'US.JOBLESS_CLAIMS_4W_AVERAGE.SA.AVERAGE': 2,
  'US.JOBLESS_CLAIMS_CONTINUING.SA.COUNT': 2,
  'US.JOBLESS_CLAIMS_INITIAL.SA.COUNT': 2,
  'US.MICHIGAN_CURRENT.NONE.LEVEL': 2,
  'US.MICHIGAN_EXPECTATIONS.NONE.LEVEL': 2,
  'US.MICHIGAN_INFLATION_1Y.NONE.LEVEL': 2,
  'US.MICHIGAN_INFLATION_5Y.NONE.LEVEL': 2,
  'US.MICHIGAN_SENTIMENT.NONE.LEVEL': 2,
  'US.PARTICIPATION_RATE.SA.RATE': 2,
  // 零售销售：**清掉标准表里不存在的变体**（用户 2026-12-07）。`_EX_AUTOS` / `_EX_GAS_AUTOS`
  // 与 `.SA.MOM` / `.NSA.YOY` 四个码在标准表里一行都没有，登记它们等于登记一个永远判不中的判据。
  // 真实存在的是 `.NONE.MOM` / `.NONE.AMOUNT` / `_CONTROL_GROUP.SA.MOM`；前两个的组与名字
  // 还没补上（见本轮报告），所以这里暂时只留对照组。
  // 回填后（2026-12-07）真实出现的两个标准码：零售销售月率、新屋销售月率。
  // 谘商会消费者信心（用户 2026-12-07 定级）：读者会盯的消费前瞻，和 ADP 同一类——此前只在库里有、
  // 界面不露名（未分级 → 只进「+N」）。组沿用已有的 `us-conference-board`，不新开组。
  'US.CONFERENCE_BOARD_CONFIDENCE.NONE.LEVEL': 2,
  'US.RETAIL_SALES.SA.MOM': 2,
  'US.NEW_HOME_SALES.SA.MOM': 2,
  'US.RETAIL_SALES_CONTROL_GROUP.SA.MOM': 2,
  // 这一轮批准升二级的码（只登记三张表里都已存在的那几个；零售销售与新屋销售的 `.NONE`
  // 变体还缺组/名字，单独跟进）。
  'US.PPI.NSA.YOY': 2,
  // PPI 月率与年率同一场发布（用户 2026-12-14：「同一场里年率进了自动范围、月率还是点开才生成，
  // 不该这样」）：同档二级。分级表里只登记三个表都存在的码，月率本来就在组表里（`us-ppi`）。
  'US.PPI.SA.MOM': 2,
  'US.JOLTS_OPENINGS.SA.COUNT': 2,
  'US.DURABLE_GOODS_ORDERS.SA.MOM': 2,
  'US.CONSTRUCTION_SPENDING.SA.MOM': 2,
  'US.EXISTING_HOME_SALES.SA.MOM': 2,
  'US.NEW_HOME_SALES.SA.COUNT': 2,
  'US.TRADE_BALANCE.NONE.DIFF': 2,
  'US.PERSONAL_INCOME.SA.MOM': 2,
  'US.PERSONAL_SPENDING.SA.MOM': 2,
  'US.UNEMPLOYMENT_U6.SA.RATE': 2,
  // **ADP 小非农**（用户 2026-12-02「日历里怎么没有 ADP 小非农」）：库里一直有这条
  // （`US.ADP.SA.CHANGE`，名表也有「ADP 就业人数变动 / ADP 就业」），但**从没登记分级**，
  // 而月格名字位与「最新已公布」都只收一、二级——于是读者盯着看的就业前瞻被折进「+N」。
  // 它是非农前最接近的就业读数，定二级。
  'US.ADP.SA.CHANGE': 2
} satisfies Readonly<Partial<Record<UsMetricCode, 1 | 2 | 3>>>)

/** 码的第一段就是国家码（`US.FOMC.2026-12-09` → `US`）：分级的国家维度从这里来。 */
export function countryCodeOfMetricKey(metricKey: string): string | undefined {
  const head = metricKey.split('.')[0]
  return head !== undefined && /^[A-Z]{2,3}$/.test(head) ? head : undefined
}

/**
 * **分级带国家维度**（用户 2026-12-10「国家要分的」，Chief 并成一条）：
 * 先定国家、再按那个国家自己的表查——**美国的「利率发布＝一级」只作用于美国码**，
 * 别国撞上同一个指标族不会被算成美国的一级。
 *
 * 美国：`US.FOMC.`（美联储决议）、`US.FEDERAL_FUNDS_BENCHMARK.`（联邦基金利率本身）、
 * 美国 `.POLICY_RATE.` → 一级；其码按美国那张表。
 * 其他国家：只查各自国家的表（现在只有德国那张）；没有就是**未分级**——它们的政策利率
 * 仍是高重要性事件（importance 是源给的证据），但不占一级名字位、不按一级排播报。
 *
 * 利率发布组（`us-fomc-decision`）是美国的：组内政策声明、发布会没有 `POLICY_RATE` 段，
 * 但也是那一场决议的分项——按**组**判一次，不在这里再列一遍码。
 */
export function tierOf(country: string | undefined, metricKey: string): 1 | 2 | 3 | undefined {
  const resolved = country === undefined || country === '' ? countryCodeOfMetricKey(metricKey) : country
  const isUnitedStates = resolved === 'US'
  if (isUnitedStates && isUsRateReleaseKey(metricKey)) return 1
  if (releaseGroupOfMetricKey(metricKey) === fomcDecisionReleaseGroup) return 1
  if (resolved === 'DE') return germanTierByMetricKey[metricKey]
  return isUnitedStates ? marketCalendarTierByMetricKey[metricKey] : undefined
}

/**
 * **这条码是不是它那场发布的「主指标」**（用户 2026-12-15：一份发布只自动推一条）。
 *
 * 依据用现成的两张表，不新开清单：`marketCalendarReleaseGroupByMetricKey`（码 → 组）与
 * `marketCalendarReleaseGroupPrimary`（组 → 主测度码）。所以「主指标」不是按名字猜、也不是
 * 在调用点各写一份——它本来就是 19 号表里「哪一场发布」和「这一场的主测度」两列。
 *
 * 三种情况都**放行**（返回 true），宁可多播一条也不误伤：
 * 1. 没有组的码（`evt.*` 决议/事件、表外辖区）：没有「一场发布」这回事；
 * 2. 组里没登记主测度；
 * 3. 组的主测度就是它自己。
 *
 * 只有「在同一组里、且不是主测度」才返回 false——ISM 服务业的分项（物价/就业/新订单/库存）
 * 就是这样从自动范围里退出去的：它们仍然是独立指标、仍然能点开生成，只是不再各自推一条。
 */
export function isReleasePrimaryMetricKey(metricKey: string, group?: string): boolean {
  const resolvedGroup = group ?? marketCalendarReleaseGroupByMetricKey[metricKey]
  if (resolvedGroup === undefined) return true
  const primary = marketCalendarReleaseGroupPrimary[resolvedGroup]
  return primary === undefined ? true : primary === metricKey
}

/** 一个码的分级；没标就是「未分级」（返回 `undefined`，不返回 4）。国家从码的第一段取。 */
export function tierOfMetricKey(metricKey: string): 1 | 2 | 3 | undefined {
  return tierOf(countryCodeOfMetricKey(metricKey), metricKey)
}

/** 老调用点的写法：按码自身推国家（等价于 `tierOf(countryCodeOfMetricKey(key), key)`）。 */
export function isPolicyRateDecisionKey(metricKey: string): boolean {
  const country = countryCodeOfMetricKey(metricKey)
  return country === 'US' ? isUsRateReleaseKey(metricKey) : releaseGroupOfMetricKey(metricKey) === fomcDecisionReleaseGroup
}

/**
 * 美国的「利率发布」三种写法：美联储会议前缀、联邦基金利率本身、美国的政策利率段。
 * **只在国家判定为美国之后才问它**——这就是「带 POLICY_RATE 就一级」那个宽口径的收窄处。
 */
export function isUsRateReleaseKey(metricKey: string): boolean {
  return metricKey.startsWith('US.FOMC.') || metricKey.startsWith('US.FEDERAL_FUNDS_BENCHMARK.') ||
    (countryCodeOfMetricKey(metricKey) === 'US' && metricKey.split('.').includes('POLICY_RATE'))
}

/** 一级码集合：配额与缺口检查用它，别在调用点各自写一份。 */
export const marketCalendarTier1MetricKeys: readonly string[] = Object.freeze(
  Object.entries(marketCalendarTierByMetricKey).filter(([, tier]) => tier === 1).map(([code]) => code))
