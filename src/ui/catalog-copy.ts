import type { Locale } from './i18n'

type Entry = readonly [title: string, description: string]
type Catalog = Record<string, readonly [simplified: Entry, traditional: Entry]>

const catalog: Catalog = {
  search_cities: [
    ['查找城市', '按城市名称或坐标查找候选城市、坐标和 LocationID。查询天气前，可用行政区或国家区分同名城市。'],
    ['查詢城市', '依城市名稱或座標查詢候選城市、座標和 LocationID。查詢天氣前，可用行政區或國家區分同名城市。'],
  ],
  list_top_cities: [
    ['热门城市列表', '获取按热度排列的城市、坐标和 LocationID。可按国家筛选。'],
    ['熱門城市清單', '取得依熱門程度排序的城市、座標和 LocationID。可依國家篩選。'],
  ],
  search_points_of_interest: [
    ['查找兴趣点', '按名称或位置查找景点或潮汐站。将潮汐站 LocationID 用于 get_tides。'],
    ['查詢興趣點', '依名稱或位置查詢景點或潮汐站。將潮汐站 LocationID 用於 get_tides。'],
  ],
  find_nearby_points_of_interest: [
    ['查找附近的兴趣点', '查找指定坐标附近一定范围内的景点或潮汐站。'],
    ['查詢附近的興趣點', '查詢指定座標附近一定範圍內的景點或潮汐站。'],
  ],
  get_current_weather: [
    ['实况天气', '查询全球任意坐标的天气状况、气温、体感温度、降水、风、湿度和能见度。适用的数值附带单位。'],
    ['即時天氣', '查詢全球任意座標的天氣狀況、氣溫、體感溫度、降水、風、濕度與能見度。適用的數值附帶單位。'],
  ],
  get_daily_forecast: [
    ['逐日天气预报', '查询全球任意坐标未来一至十天的天气。用于按天安排活动，了解气温范围、天气状况和日降水量。'],
    ['逐日天氣預報', '查詢全球任意座標未來一至十天的天氣。可用於按天規劃活動，瞭解氣溫範圍、天氣狀況與日降水量。'],
  ],
  get_hourly_forecast: [
    ['逐小时天气预报', '查询全球任意坐标未来 1 至 240 小时的预报。查看逐小时降水概率、风或气温时，可选择所需的最短时段。'],
    ['逐小時天氣預報', '查詢全球任意座標未來 1 至 240 小時的預報。查看逐小時降水機率、風或氣溫時，可選擇所需的最短時段。'],
  ],
  get_city_current_weather: [
    ['城市实况天气', '使用 search_cities 返回的和风天气 LocationID 查询城市天气。按坐标查询时使用 get_current_weather。'],
    ['城市即時天氣', '使用 search_cities 傳回的和風天氣 LocationID 查詢城市天氣。依座標查詢時使用 get_current_weather。'],
  ],
  get_city_daily_forecast: [
    ['城市逐日天气预报', '按和风天气 LocationID 或坐标查询逐日预报，包含 15 天和 30 天预报。如需指定十天以内的天数，可使用 get_daily_forecast。'],
    ['城市逐日天氣預報', '依和風天氣 LocationID 或座標查詢逐日預報，包含 15 天與 30 天預報。如需指定十天以內的天數，可使用 get_daily_forecast。'],
  ],
  get_city_hourly_forecast: [
    ['城市逐小时天气预报', '按和风天气 LocationID 查询 24、72 或 168 小时预报。如需指定小时数或按全球坐标查询，使用 get_hourly_forecast。'],
    ['城市逐小時天氣預報', '依和風天氣 LocationID 查詢 24、72 或 168 小時預報。如需指定小時數或依全球座標查詢，使用 get_hourly_forecast。'],
  ],
  get_minutely_precipitation: [
    ['两小时分钟级降水', '查询中国境内指定坐标未来两小时的雨雪临近预报，时间间隔为五分钟，用于判断降水何时开始或结束。'],
    ['兩小時分鐘級降水', '查詢中國境內指定座標未來兩小時的雨雪短時預報，時間間隔為五分鐘，可用於判斷降水何時開始或結束。'],
  ],
  get_weather_alerts: [
    ['生效中的天气预警', '按坐标查询官方预警及发布机构、严重程度、时间和防御指南。无预警时可返回空结果。转述时保留原始指南及来源。'],
    ['生效中的天氣警報', '依座標查詢官方警報及發布機構、嚴重程度、時間與防護指引。無警報時可傳回空結果。轉述時保留原始指引與來源。'],
  ],
  get_weather_indices: [
    ['生活天气指数', '获取一天或三天的运动、穿衣、钓鱼或紫外线等天气指数。可用指数因地区而异。'],
    ['生活天氣指數', '取得一天或三天的運動、穿衣、釣魚或紫外線等天氣指數。可用指數因地區而異。'],
  ],
  get_current_air_quality: [
    ['实时空气质量', '按坐标查询当前空气质量指数、污染物和健康指南。报告指数时说明所用的 AQI 标准。'],
    ['即時空氣品質', '依座標查詢目前空氣品質指數、污染物和健康指引。報告指數時說明所用的 AQI 標準。'],
  ],
  get_hourly_air_quality: [
    ['逐小时空气质量预报', '按坐标获取未来 24 小时的空气质量、污染物和健康指南。可用于选择户外活动时间。'],
    ['逐小時空氣品質預報', '依座標取得未來 24 小時的空氣品質、污染物與健康指引。可用於選擇戶外活動時間。'],
  ],
  get_daily_air_quality: [
    ['逐日空气质量预报', '按坐标获取未来三天的逐日空气质量、污染物和健康指南。'],
    ['逐日空氣品質預報', '依座標取得未來三天的逐日空氣品質、污染物與健康指引。'],
  ],
  get_historical_weather: [
    ['近期历史天气', '查询某城市过去十天内指定日期的逐日和逐小时观测数据，不含今天。先用 search_cities 获取 LocationID。'],
    ['近期歷史天氣', '查詢某城市過去十天內指定日期的逐日及逐小時觀測資料，今天除外。先用 search_cities 取得 LocationID。'],
  ],
  get_tropical_cyclone_forecast: [
    ['热带气旋预报', '查询中国附近受支持海域内热带气旋的路径和强度预报。可用 list_tropical_cyclones 获取气旋编号。'],
    ['熱帶氣旋預報', '查詢中國附近支援海域內熱帶氣旋的路徑與強度預報。可用 list_tropical_cyclones 取得氣旋編號。'],
  ],
  get_tropical_cyclone_track: [
    ['热带气旋实况路径', '查询中国附近受支持海域内热带气旋的观测路径和最新记录。可用 list_tropical_cyclones 获取气旋编号。'],
    ['熱帶氣旋觀測路徑', '查詢中國附近支援海域內熱帶氣旋的觀測路徑與最新紀錄。可用 list_tropical_cyclones 取得氣旋編號。'],
  ],
  list_tropical_cyclones: [
    ['热带气旋列表', '列出本年或上一年中国附近西北太平洋的热带气旋及其编号。用气旋编号查询路径或预报。'],
    ['熱帶氣旋清單', '列出本年或上一年中國附近西北太平洋的熱帶氣旋與編號。用氣旋編號查詢路徑或預報。'],
  ],
  get_tides: [
    ['潮汐预报', '查询潮汐站一天内的高潮、低潮及逐小时潮高。搜索类型为 TSTA 的兴趣点可查找潮汐站。'],
    ['潮汐預報', '查詢潮汐站一天內的高潮、低潮及逐小時潮高。搜尋類型為 TSTA 的興趣點可查詢潮汐站。'],
  ],
  get_solar_radiation_forecast: [
    ['太阳辐射预报', '按坐标查询直接、散射和总辐照度。可选取天气或光伏阵列平面的数据。查询阵列平面时需提供倾角与方位角。'],
    ['太陽輻射預報', '依座標查詢直接、散射和總輻照度。可選取天氣或太陽光電陣列平面的資料。查詢陣列平面時需提供傾角與方位角。'],
  ],
  get_sunrise_sunset: [
    ['日出与日落', '获取指定地点和当地日期的日出与日落时间。高纬度地区可能没有日出或日落。'],
    ['日出與日落', '取得指定地點與當地日期的日出及日落時間。高緯度地區可能沒有日出或日落。'],
  ],
  get_moonrise_moonset: [
    ['月出、月落与月相', '获取指定地点和当地日期的月出、月落时间及月相。'],
    ['月出、月落與月相', '取得指定地點與當地日期的月出、月落時間及月相。'],
  ],
  get_solar_elevation: [
    ['太阳高度角与方位角', '根据坐标、当地日期和时间、UTC 偏移及海拔，计算太阳高度角和方位角。'],
    ['太陽高度角與方位角', '根據座標、當地日期及時間、UTC 偏移與海拔，計算太陽高度角和方位角。'],
  ],
}

export function catalogCopy(locale: Locale, id: string, title: string, description = '') {
  const translated = Object.hasOwn(catalog, id) ? catalog[id] : undefined
  if (locale === 'en' || !translated) return { title, description }
  const [localizedTitle, localizedDescription] = translated[locale === 'zh-Hans' ? 0 : 1]
  return { title: localizedTitle, description: localizedDescription }
}
