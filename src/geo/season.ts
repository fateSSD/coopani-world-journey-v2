/**
 * 「这个时节，这里长什么样」—— 2026-11-07
 *
 * ## 为什么要有这个文件
 *
 * Mr.Q 发来一张图：她在承德（避暑山庄），气温零下二度，生出来的画面是
 * **红灯笼 + 绿柳 + 湿石板路 + 白墙黑瓦** —— 那是江南水乡的意象。
 *
 * 查下来不是没有视觉锚点（128 座城全有），锚点也写了「园林湖面开阔、古松成片、
 * 丹霞石柱、金顶黄琉璃」。问题是**提示词里没有任何一句说「现在是冬天」**：
 *
 *   `九月承德的避暑山庄，园林湖面开阔，岸边古松成片…，天气晴。`
 *
 * 模型只能拿「承德 + 湖 + 园林」去联想，一联想就到江南去了。
 *
 * 所以这个文件只干一件事：**把月份和地域翻译成画面**。树木什么状态、地面什么质感、
 * 水结不结冰、天什么颜色 —— 全是可以画出来的东西，不是形容词。
 *
 * ## 数据来源
 *
 * 2026-11-07 让子 agent 按气候区查证过一轮（气候资料、实景记录、旅游攻略、官方景区说明）。
 * 承德那一段单独立了 `CHENGDE_WINTER`：它虽然是仿江南造的皇家园林，但和江南民居水巷
 * 完全不是一回事 —— 青砖灰瓦 vs 白墙黑瓦、大冰面 vs 活水窄巷。这层区别不写清，
 * 模型永远会往江南跑。
 *
 * ## 只给中国城市
 *
 * 国外城市的季节特征没查过，硬套就是编。`regionOf()` 对国外返回 null，
 * 调用方按「没有季节修正」处理 —— 保持现状，不比现在更糟。
 */

/** 气候区。分法按**画面差异**，不按行政区。 */
export type SeasonRegion =
  | 'north'      // 华北 + 东北 + 山东：干冷、阔叶全秃、湖面封冻
  | 'northwest'  // 西北：极干、土黄、天空占比大、黄河不冻
  | 'jiangnan'   // 江南 + 华东：湿冷、常绿撑住、石板反光、湖不冻
  | 'central'    // 华中：比同纬度江南更秃更冷，有冻雨
  | 'sichuan'    // 川渝黔：灰白低云、日照极少、地面永远潮
  | 'yunnan'     // 云贵高原坝子：干暖、饱和蓝、冬樱和海鸥
  | 'south'      // 华南：常绿、三角梅、短袖与薄羽绒同框
  | 'plateau'    // 青藏 + 川西高原：极蓝、干、草甸枯黄、硬光
  /**
   * 东欧 / 俄罗斯 / 波兰（2026-11-07 加）。
   *
   * 原来的规则是「非中国一律不生成季节描述」—— 加俄罗斯之前这一点还能糊过去，
   * 加了之后会出现**摩尔曼斯克一月的照片里树叶是绿的**。那正是承德那次的老毛病：
   * 提示词里没有一句话说「现在是冬天」。
   */
  | 'eastEurope'
  /*
   * 西欧 / 中欧 / 阿尔卑斯 / 北欧 / 地中海（2026-11-07 加）。
   *
   * 这五个是按**照片里能看出差别**分的，不是按行政区：
   *
   * - 伦敦和柏林纬度差不多，但伦敦冬天草地是绿的、几乎不积雪，
   *   柏林冬天阔叶全秃、屋顶的雪能留几天。这两座城的照片不该长得一样。
   * - 尼斯和维也纳同一个季节完全两回事：一个是橄榄树和赭黄墙，
   *   一个是落叶尽光的灰白天。
   */
  | 'westEurope'
  | 'centralEurope'
  | 'alpine'
  | 'northEurope'
  | 'mediterranean'
  /*
   * 南半球三个（2026-11-07 加）。
   *
   * 加它们不只是为了那七座城 —— 是为了让 `slotOf()` 里的**半球翻转**
   * 有真正走到的路径。翻转换算写错的时候，表面上什么都不会报错，
   * 只是布宜诺斯艾利斯一月被画成冬天：光秃的树、铅灰的天。
   *
   * 这三个区的文案是按**季节**写的（不是按月份），月份 → 季节那一步
   * 由 `slotOf()` 按纬度翻转：南半球的一月会被算成 `summer`。
   * 所以这里的 `summer` 写的是「南半球十二到二月的画面」—— 盛夏天，
   * 不是北半球七八月那种。**两条不能混**，混了就变成一年四季里错两个。 */
  | 'southTemperate'      // 南温带湿润：布宜诺斯艾利斯、悉尼、奥克兰
  | 'patagonia'           // 巴塔哥尼亚 / 亚南极：埃尔卡拉法特、乌斯怀亚
  | 'subtropicalEvergreen'  // 亚热带常绿：伊瓜苏、里约
  /*
   * 2026-11-07 第二批四区（日韩、东南亚、北美、中东）。
   *
   * 这四区各自被一条明确的物理事实分开，不是凑数：
   *
   * - `eastAsia`：**梅雨**。东京六月的雨是连绵的，不是午后阵雨；
   *   花见在三月、秋天是枫叶打头 —— 和江南像，但不是江南。
   * - `eastAsiaCold`：**没有梅雨、雪齐膝**。札幌和东京同国不同季，
   *   塞进 `eastAsia` 会让它六月下梅雨、一月不下雪。
   * - `tropical`：**没有四季**，只有雨季和旱季。曼谷、新加坡、坎昆、檀香山
   *   一年到头的画面差别是「湿不湿」，不是「绿不绿」。
   * - `desert`：**干旱**。迪拜、拉斯维加斯、大峡谷；灌木贴地、天几乎无云、影子硬。
   *   拿地中海那套（柑橘、橄榄、草返青）去画，会画成希腊。
   */
  | 'eastAsia'
  | 'eastAsiaCold'
  | 'tropical'
  | 'desert';

/** 省份 → 气候区。取 `City.region` 那一栏的字。 */
const BY_PROVINCE: Record<string, SeasonRegion> = {
  北京: 'north', 天津: 'north', 河北: 'north', 山西: 'north', 内蒙古: 'north',
  辽宁: 'north', 吉林: 'north', 黑龙江: 'north', 山东: 'north',
  陕西: 'northwest', 甘肃: 'northwest', 宁夏: 'northwest', 青海: 'northwest', 新疆: 'northwest',
  上海: 'jiangnan', 江苏: 'jiangnan', 浙江: 'jiangnan', 安徽: 'jiangnan', 江西: 'jiangnan',
  河南: 'central', 湖北: 'central', 湖南: 'central',
  四川: 'sichuan', 重庆: 'sichuan', 贵州: 'sichuan',
  云南: 'yunnan',
  广东: 'south', 广西: 'south', 海南: 'south', 福建: 'south',
  中国香港: 'south', 中国澳门: 'south', 中国台湾: 'south',
  西藏: 'plateau',
};

/**
 * 国家 → 气候区。**只做兜底**：真正起作用的是下面那张 `CLIMATE` 单城表。
 *
 * 为什么两张都要：一个国家里常常横跨两个区（西班牙有地中海也有大西洋岸，
 * 美国有东北也有加州），所以国家只能给个「大差不差」的默认值。
 * 单城表精确，但它容易漏 —— 漏一个就退到这儿，不至于一句季节都不生成。
 *
 * 这个兜底是 2026-11-07 补的。上一版没有它，加俄罗斯时出现了
 * **摩尔曼斯克一月的照片里树叶是绿的** —— 因为 `regionOf` 对非中国城市
 * 直接返回 null，调用方按「没有季节修正」处理，提示词里就一个字都不提季节。
 */
const BY_COUNTRY: Record<string, SeasonRegion> = {
  RU: 'eastEurope',
  PL: 'eastEurope',
  DE: 'centralEurope',
  AT: 'centralEurope',
  CZ: 'centralEurope',
  HU: 'centralEurope',
  CH: 'alpine',
  FR: 'westEurope',
  GB: 'westEurope',
  IE: 'westEurope',
  NL: 'westEurope',
  BE: 'westEurope',
  /*
   * 第二批的国家兜底（2026-11-07）。**只做「大差不差」**，精度靠上面的单城表。
   * 美国横跨三个气候带，只能给一个折中的大陆性 —— 加新的美国城市时
   * 一定要在 `CLIMATE` 里单独写，不要指望这一行。
   */
  JP: 'eastAsia',
  KR: 'eastAsia',
  TH: 'tropical',
  MY: 'tropical',
  SG: 'tropical',
  VN: 'eastAsia',
  MX: 'subtropicalEvergreen',
  AE: 'desert',
  TR: 'mediterranean',
  US: 'centralEurope',
  CA: 'centralEurope',
  ES: 'mediterranean',
  PT: 'mediterranean',
  GR: 'mediterranean',
  IS: 'northEurope',
  SK: 'centralEurope',
  HR: 'mediterranean',
  SI: 'centralEurope',
  RS: 'centralEurope',
  BA: 'centralEurope',
  ME: 'mediterranean',
  BG: 'centralEurope',
  RO: 'eastEurope',
  /* 2026-12-18 第九批单 31：北欧四国。 */
  DK: 'northEurope',
  SE: 'northEurope',
  NO: 'northEurope',
  FI: 'northEurope',
};

/**
 * 单城 → 气候区。**国外城市的气候在这里定，不在国家上。**
 *
 * 键是城市 id —— 和 `NIGHTS`、`SHOWS`、`VISTA` 那几张表同一个约定，
 * 加一座城就在这里加一行。数据文件里也带着一个 `climate` 字段，
 * 那是给写数据的人看的；**代码认这一张**，因为这里还能塞进来
 * 那些早就存在、当初没记气候的老城（巴黎、伦敦、罗马）。
 *
 * 漏写会退到 `BY_COUNTRY`，不会一句话都不说 —— 但精度会掉。
 */
const CLIMATE: Record<string, SeasonRegion> = {
  /* ---- 早就存在的三座，2026-11-07 补上（之前它们一句季节都没有） ---- */
  paris: 'westEurope',
  london: 'westEurope',
  rome: 'mediterranean',

  /* ---- 西欧海洋性：冬天草地是绿的，几乎不积雪 ---- */
  bordeaux: 'westEurope',
  edinburgh: 'westEurope',
  bath: 'westEurope',
  york: 'westEurope',
  manchester: 'westEurope',
  oxford: 'westEurope',
  dublin: 'westEurope',
  galway: 'westEurope',
  amsterdam: 'westEurope',
  rotterdam: 'westEurope',
  thehague: 'westEurope',
  bruges: 'westEurope',
  brussels: 'westEurope',
  ghent: 'westEurope',

  /* ---- 中欧大陆性：阔叶落尽，屋顶的雪能留几天 ---- */
  berlin: 'centralEurope',
  munich: 'centralEurope',
  hamburg: 'centralEurope',
  cologne: 'centralEurope',
  dresden: 'centralEurope',
  heidelberg: 'centralEurope',
  nuremberg: 'centralEurope',
  vienna: 'centralEurope',
  zurich: 'centralEurope',
  lyon: 'centralEurope',
  strasbourg: 'centralEurope',
  prague: 'centralEurope',
  krumlov: 'centralEurope',
  kutnahora: 'centralEurope',
  budapest: 'centralEurope',
  eger: 'centralEurope',

  /* ---- 阿尔卑斯：雪厚、针叶林、雪线以下是谷地 ---- */
  salzburg: 'alpine',
  hallstatt: 'alpine',
  interlaken: 'alpine',
  lucerne: 'alpine',

  /* ---- 地中海：冬天绿、夏枯黄，和「欧洲冬天」几乎相反 ---- */
  marseille: 'mediterranean',
  nice: 'mediterranean',
  avignon: 'mediterranean',

  /*
   * 索契：俄罗斯，但它是亚热带，冬天有棕榈，海是灰蓝的，山上有雪。
   *
   * 归 `mediterranean` 而不是 `south`：`south` 是华南，冬天的文案写着
   * 「三角梅和紫荆还在开、街上以短袖为主」—— 那是一月二十几度的地方。
   * 索契一月平均六度，短袖是错的。地中海那套「常绿、草返青、天蓝而亮」
   * 更接近，虽然索契夏天其实多雨（不是典型地中海夏干）。
   */
  sochi: 'mediterranean',

  /*
   * ---- 南半球（2026-11-07）----
   *
   * 这几座城在这一版之前**一句季节描述都没有**，所以「一月是冬天还是夏天」
   * 这件事一直没暴露出来。配上气候区的那一刻它就暴露了：
   * 一月的布宜诺斯艾利斯是盛夏，梧桐正浓绿、气温三十度。
   *
   * `slotOf()` 按纬度翻转，这里只要给对区就行。
   */
  buenosaires: 'southTemperate',
  sydney: 'southTemperate',
  auckland: 'southTemperate',
  /* 巴塔哥尼亚的风比树重要：树被吹成一边歪，草贴着地长。 */
  elcalafate: 'patagonia',
  ushuaia: 'patagonia',
  /* 亚热带常绿：四季都绿，只能靠雨和水汽分辨季节。 */
  iguazu: 'subtropicalEvergreen',
  rio: 'subtropicalEvergreen',

  /*
   * ---- 第二批（2026-11-07）：日韩 / 东南亚 / 北美 / 中美 / 中东 ----
   *
   * 这一批之前全是 `null` —— 一句季节都不生成，于是「东京一月的照片和七月
   * 除了光没有一个字不同」。清单见 `test/photo-eu.test.mjs` 的 `PENDING`，
   * 现在那个清单清空了。
   */

  /* 东亚季风：梅雨、花见、红叶 */
  tokyo: 'eastAsia',
  osaka: 'eastAsia',
  kyoto: 'eastAsia',
  nara: 'eastAsia',
  fukuoka: 'eastAsia',
  naha: 'eastAsia',
  kanazawa: 'eastAsia',
  hiroshima: 'eastAsia',
  nagoya: 'eastAsia',
  sendai: 'eastAsia',
  seoul: 'eastAsia',
  /* 河内：亚热带，冬天有一段湿冷，不是曼谷那种全年热 */
  hanoi: 'eastAsia',
  /* 札幌：同国不同季，雪齐膝、没有梅雨 */
  sapporo: 'eastAsiaCold',

  /* 热带：没有四季 */
  bangkok: 'tropical',
  singapore: 'tropical',
  kualalumpur: 'tropical',
  cancun: 'tropical',
  merida: 'tropical',
  honolulu: 'tropical',

  /* 干旱 */
  dubai: 'desert',
  lasvegas: 'desert',
  /* 大峡谷是高原荒漠：谷底干热、崖顶冬天有雪，归 desert 比归 alpine 准 */
  grandcanyon: 'desert',

  /*
   * 北美东部：大陆性，和 `<centralEurope>` 的物理条件几乎一样
   * （阔叶落尽、雪能留几天、夏天闷热）。纽约中央公园的雪和柏林的雪是同一回事。
   */
  newyork: 'centralEurope',
  toronto: 'centralEurope',
  montreal: 'centralEurope',
  /* 温哥华反过来：海洋性，冬天草地是绿的、雨下个不停 */
  vancouver: 'westEurope',

  /*
   * 加州海岸：**地中海气候**。夏天干、草枯黄；冬天降雨、草返青。
   * 这一条最容易画错 —— 一月的洛杉矶不是雪，是绿的坡和蓝得发亮的海。
   */
  losangeles: 'mediterranean',
  sanfrancisco: 'mediterranean',
  santabarbara: 'mediterranean',
  monterey: 'mediterranean',
  /* 伊斯坦布尔也是地中海，只是冬天更冷、有几天雪 */
  istanbul: 'mediterranean',

  /* 优山美地：高山（谷底与崖顶两个季节），和阿尔卑斯同一套判据 */
  yosemite: 'alpine',

  /*
   * 墨西哥高原（墨西哥城、瓜纳华托）：海拔两千米，四季如春、干湿两季分明。
   * 归 `subtropicalEvergreen` 是因为那一条写的「常绿阔叶 + 蓝花楹开花」
   * 正好是墨西哥城三月的画面；棕榈芭蕉那一句对高原不成立，但那是次要景。
   */
  mexicocity: 'subtropicalEvergreen',
  guanajuato: 'subtropicalEvergreen',

  /* ---- 2026-12-08 新增海外 43 城（西欧/南欧/中东欧/巴尔干/冰岛/澳/日韩/泰） ---- */
  /* 西班牙 / 葡萄牙 / 希腊 / 意大利地中海沿岸与南部岛城 */
  barcelona: 'mediterranean',
  madrid: 'mediterranean',
  lisbon: 'mediterranean',
  athens: 'mediterranean',
  thessaloniki: 'mediterranean',
  santorini: 'mediterranean',
  florence: 'mediterranean',
  naples: 'mediterranean',
  siena: 'mediterranean',
  pisa: 'mediterranean',
  palermo: 'mediterranean',
  catania: 'mediterranean',
  syracuse: 'mediterranean',
  bari: 'mediterranean',
  matera: 'mediterranean',
  dubrovnik: 'mediterranean',
  split: 'mediterranean',
  kotor: 'mediterranean',
  /* 意大利北部与中欧 / 德国 / 斯洛伐克 / 巴尔干内陆 */
  venice: 'centralEurope',
  milan: 'centralEurope',
  bologna: 'centralEurope',
  verona: 'centralEurope',
  graz: 'centralEurope',
  frankfurt: 'centralEurope',
  stuttgart: 'centralEurope',
  rothenburg: 'centralEurope',
  brno: 'centralEurope',
  karlovyvary: 'centralEurope',
  bratislava: 'centralEurope',
  kosice: 'centralEurope',
  zagreb: 'centralEurope',
  ljubljana: 'centralEurope',
  belgrade: 'centralEurope',
  novisad: 'centralEurope',
  sarajevo: 'centralEurope',
  sofia: 'centralEurope',
  bucharest: 'centralEurope',
  /* 阿尔卑斯山地 */
  innsbruck: 'alpine',
  bled: 'alpine',
  /* 北欧与北大西洋 */
  reykjavik: 'northEurope',
  /* 2026-12-18 第九批单 31：北欧四国 10 城。丹麦/瑞典南部偏海洋性，
     挪威峡湾与芬兰/瑞典北部冬季多雪；画面统一走 northEurope 那一套
     （白桦与松、厚雪、冬季灰蓝短昼、夏夜不黑）。 */
  copenhagen: 'northEurope',
  aarhus: 'northEurope',
  stockholm: 'northEurope',
  gothenburg: 'northEurope',
  kiruna: 'northEurope',
  oslo: 'northEurope',
  bergen: 'northEurope',
  tromso: 'northEurope',
  helsinki: 'northEurope',
  rovaniemi: 'northEurope',
  /* 亚洲与南半球 */
  chiangmai: 'tropical',
  busan: 'eastAsia',
  melbourne: 'southTemperate',
};

/*
 * 单城覆盖。省的默认分法在这几个地方会错得很明显：
 *
 * - 九寨沟在四川，但它是川西高原（海拔 2000-3000），不是成都那种灰白低云；
 * - 香格里拉、丽江在云南，但它们是高原坝子，和昆明的"干暖"又不完全一样；
 * - 昆明虽然归 yunnan（对的），单列出来是为了让以后加城市时不用改映射表。
 */
const BY_CITY: Record<string, SeasonRegion> = {
  jiuzhaigou: 'plateau',
  xianggelila: 'plateau',
  /*
   * 汉中（2026-11-15）：按省一刀切会把它归进 `northwest`，于是十一月给它
   * 「胡杨和杨树落成光杆、地面是干土，尘土浮在鞋面上」—— 而汉中是秦岭以南的
   * 北亚热带，年降水八百到一千毫米，十一月银杏正黄、竹子还是深绿、地面是潮的。
   * 同一份数据里它自己的视觉锚点写着「水田连片，春季油菜花铺成明黄」。
   * 归 `sichuan`（盆地气候那一条）比归西北准确。
   */
  hanzhong: 'sichuan',
};

/**
 * 一座城属于哪个气候区。
 *
 * 三层：**单城表 → 国家兜底 → null**。
 *
 * 2026-11-07 之前是两层（单城 → 国家），国家表里只有俄波，
 * 于是巴黎、伦敦、东京、悉尼这些城市全都返回 null，一句季节都不生成。
 * 现在加了国家兜底，漏写单城表也不会一句话都不说。
 *
 * 中国走另一条路：省份表（91 座城，按省份分比按城市分省事）。
 */
export function regionOf(
  city: { id: string; region: string; country: string },
): SeasonRegion | null {
  if (city.country === 'CN') {
    return BY_CITY[city.id] ?? BY_PROVINCE[city.region] ?? null;
  }
  return CLIMATE[city.id] ?? BY_COUNTRY[city.country] ?? null;
}

/** 月份 → 五档。冬天跨年，12/1/2 合成一档。 */
type Slot = 'spring' | 'summer' | 'autumn' | 'lateAutumn' | 'winter';

/**
 * 月份 → 季节档。**南半球要倒过来。**
 *
 * ## 为什么这件事非做不可
 *
 * 2026-11-07 之前这个函数只吃月份。那时候还没关系 —— 南半球城市
 * （布宜诺斯艾利斯、里约、悉尼、奥克兰、伊瓜苏、乌斯怀亚）全都没配气候区，
 * 一句季节都不生成，错得「安静」。
 *
 * 一旦给它们配上气候区，一月的布宜诺斯艾利斯就会拿到「冬天」那一条：
 * 光秃的树、铅灰的天。而那里一月是盛夏，梧桐正浓绿、气温三十度。
 *
 * ## 怎么倒
 *
 * 直接把月份往后推六个月再套同一套规则。`LOOK` 里的文案是按季节写的，
 * 不认月份，所以**同一套文案南北半球都能用** —— 前提是文案里不出现
 * 「四五月」「正月」这种具体月份的锚点（中国的几条有，但那些只给中国城市用）。
 */
function slotOf(month: number, lat = 45): Slot {
  const m = lat < 0 ? ((month + 5) % 12) + 1 : month;
  if (m >= 3 && m <= 5) return 'spring';
  if (m >= 6 && m <= 8) return 'summer';
  if (m === 9 || m === 10) return 'autumn';
  if (m === 11) return 'lateAutumn';
  return 'winter';
}

export type SeasonTag = 'spring' | 'summer' | 'autumn' | 'winter';

/** 归一化四季标签（自动处理南半球反转；lateAutumn 归入 autumn）。 */
export function seasonTagOf(month: number, lat = 45): SeasonTag {
  const s = slotOf(month, lat);
  return s === 'lateAutumn' ? 'autumn' : s;
}

/**
 * 每个区每一档写什么。
 *
 * 规矩：**只写能画出来的东西**。「萧瑟」画不出来，「杨树只剩主干，枝杈上卡着几个
 * 空鸟巢」画得出来。每条控制在 60 字上下 —— 再长就开始稀释主体。
 */
const LOOK: Record<SeasonRegion, Record<Slot, string>> = {
  north: {
    spring: '杨树和柳树刚抽芽，嫩黄绿；四五月柳絮浮在路缘；地面干土浮尘，风一起就扬',
    summer: '国槐和杨树深绿浓密，叶子被晒得发亮；沥青发白，午后积云堆起来',
    autumn: '银杏金黄、元宝枫转红，落叶在路缘堆成一片；天空是全年最透的蓝',
    lateAutumn: '阔叶基本落尽，杨槐只剩光秃枝杈，枝间卡着空鸟巢；'
      + '柳条残留一点黄绿；油松和侧柏深绿；地面一层干枯的黄褐落叶；'
      + '天空低饱和灰蓝',
    winter: '阔叶全秃，枝干黑褐；雪后枝上挂着雪；地面是压实的灰黑雪泥，撒过盐的一段发白；'
      + '湖面封冻成灰白冰板，有裂纹；屋檐下挂着冰凌；烟囱和暖气管道冒白汽',
  },
  northwest: {
    spring: '四月才发芽，杨树柳树新叶浅绿；地面干土、浮尘，远处山脊发黄',
    summer: '杨树浓密成荫，葡萄架下是阴影；地面干裂扬尘；天空极蓝、云很少，紫外线硬',
    autumn: '胡杨和白杨转金黄，叶子干而脆；地面干燥；天空蓝得发透',
    lateAutumn: '胡杨和杨树落成光杆，榆树残叶发褐；地面是干土，尘土浮在鞋面上；'
      + '天空灰蓝、能见度极好，影子拉得很长；河面不冻，是青灰色',
    winter: '树全是光杆；沙丘阳面浅黄、阴面留着未化的白雪，是黄白沙脊配白雪沟槽；'
      + '河面不结冰，青灰色的水上浮着几只赤麻鸭；天空是没有任何云的深蓝',
  },
  jiangnan: {
    spring: '柳芽嫩黄绿，玉兰和樱花先开；香樟正落老叶又抽新绿；石板被雨打湿，反着光',
    summer: '浓绿，荷花铺满水面；地面湿，雨后积水不退；空气闷',
    autumn: '桂花开了，味道比颜色明显；银杏开始转黄；地面干爽，天空高而蓝',
    lateAutumn: '香樟和女贞还是深绿，银杏金黄，乌桕转红，柳条黄绿半落；'
      + '地面湿，落叶贴在石板上，石板有一点反光；'
      + '天空灰白，偶尔露一点蓝，有一层薄雾；檐下挂着一排酱色腊肠',
    winter: '常绿的香樟、女贞、桂花撑住绿色，落叶树光杆；蜡梅开半透明的黄花；'
      + '地面湿冷，青苔深绿，石板常年是潮的，雪只薄薄一层、当天就化；池水不结冰，是深绿色，'
      + '水面上立着折断的褐色枯荷梗',
  },
  central: {
    spring: '樱花和香樟换叶同时发生；地面湿滑；天空灰白多雨',
    summer: '樟树浓绿，法桐遮出一整条荫；地面发烫；江面有水汽',
    autumn: '法桐转黄褐，银杏金黄；地面干；江面早晨有雾',
    lateAutumn: '法桐半落，黄褐枯叶还挂在枝上；香樟深绿；银杏金黄；地面湿，落叶黏在地上；'
      + '江面有薄雾，天空灰白',
    winter: '法桐完全光杆，枝干可能被冻雨裹一层透明冰壳；香樟还是深绿，两排树同框反差很大；'
      + '天空是均匀的铅灰；街头煨汤摊冒白汽',
  },
  sichuan: {
    spring: '油菜花开在城外，城里是湿的青苔和新绿；地面总是潮的',
    summer: '竹子和树浓绿，青苔厚；地面湿滑；闷热，云压得低',
    autumn: '银杏在十一月转金黄，梧桐半落，竹子常绿；地面潮',
    lateAutumn: '银杏金黄而梧桐半落，竹子还是深绿；地面潮湿；'
      + '天空是一整片灰白低云，没有太阳也没有影子（这一带冬天日照极少）',
    winter: '银杏只剩枝干，梧桐全秃，竹子仍然深绿；地面湿冷、没有积雪；'
      + '天空是灰白色的一整片，看不见蓝天；街边火锅店门口一直冒白汽',
  },
  yunnan: {
    spring: '蓝花楹开成一片紫；光照强，影子边缘硬',
    summer: '树浓绿，阵雨来得快去得也快，雨后常见彩虹',
    autumn: '杨树转黄，草甸上的狼毒花染成红色',
    lateAutumn: '常绿树撑着绿色，冬樱花苞将开未开；地面干燥；天空是饱和的深蓝',
    winter: '常绿为主，冬樱开成一条粉带，山茶和玉兰也开；地面干；'
      + '天空饱和的蓝，一个月二十来天是晴的；白天暖、早晚冷，穿薄外套晒太阳',
  },
  south: {
    spring: '木棉先开花后长叶，红花掉一地；地砖表面浮着一层水膜（回南天）',
    summer: '榕树浓绿，凤凰木开红花；地面湿，积水退得慢；天空白亮',
    autumn: '榕树和樟树全是绿的，异木棉开粉花；地面干爽',
    lateAutumn: '榕树樟树常绿，三角梅盛花，异木棉粉花；地面干爽；天空是饱和的蓝',
    winter: '全常绿，三角梅和紫荆还在开，凤凰木短暂光杆；地面干；天空饱和蓝、少云；'
      + '街上以短袖为主，最多加一件薄外套',
  },
  eastEurope: {
    spring: '阔叶刚抽芽，嫩绿成片；草地返青，路边是化开的湿泥；天空是漂白过的浅蓝',
    summer: '阔叶浓密发深绿，草坪被晒得发亮；傍晚十点天还亮着，云是粉灰色',
    autumn: '白桦和椴树先黄，枫树转红，落叶在路缘积成一层；天空灰白偏冷',
    lateAutumn: '阔叶基本落尽，枝干黑褐；针叶树是画面里唯一的深绿；地面湿冷，屋顶深灰',
    winter: '积雪压低树枝，地面是压实发灰的雪泥；屋顶和窗台都是白的；天黑得早，天空铅灰',
  },
  /*
   * 西欧海洋性。**关键差别是「冬天也是绿的」** —— 大西洋把温度托住了，
   * 伦敦和柏林同纬度，但伦敦一月的草坪是绿的、雪几乎不落。
   * 这一条不写清，模型会按「欧洲 = 冬天白雪」的刻板印象画。
   */
  westEurope: {
    spring: '三月就抽芽，嫩绿成片；洋水仙和樱花同时开；草地在冬天也是绿的，雨后湿亮；天空低饱和的灰白，云压得低',
    summer: '阔叶浓绿却不油亮；草坪修得短、边上晒出黄；傍晚九点半还亮着；云在灰白和淡蓝之间换',
    autumn: '悬铃木和椴树先黄，落叶被雨打湿贴在路缘；草还是绿的；风大，天灰白',
    lateAutumn: '阔叶半落，枝上挂着黄褐残叶；常绿灌木和草坪还是绿的；砖墙墙脚发黑，地面一直是湿的；四点就暗',
    winter: '草地和常绿灌木仍然是绿的；阔叶光杆、枝干黑；几乎不积雪，偶尔一层薄雪当天就化；'
      + '天空是均匀的低灰；砖墙被雨打得发暗，窗里的灯是暖黄',
  },
  /** 中欧大陆性。和西欧的分界就在「雪留不留得住」和「草绿不绿」。 */
  centralEurope: {
    spring: '四月才明显返青，阔叶抽嫩黄绿；连翘和郁金香成片；地面是化开的湿泥；天是亮的浅蓝，风还冷',
    summer: '椴树和栗树深绿浓密，树荫很实；草坪晒出黄斑；傍晚十点还有天光；屋顶和广场被晒得发白',
    autumn: '栗树和椴树转黄褐，落叶在路缘积成一层；草地上早上有雾；天透蓝，风凉',
    lateAutumn: '阔叶基本落尽，枝干黑褐；针叶树和常绿灌木是仅有的绿；石板湿冷反光；天铅灰，四点就暗',
    winter: '阔叶全秃，细枝上挂着雪；屋顶、窗台、广场铺一层白雪，能留几天；'
      + '地面是压实的灰白雪泥；天铅灰，白天短',
  },
  /** 阿尔卑斯：海拔决定画面 —— 谷底和山腰是两种季节。 */
  alpine: {
    spring: '低处草甸返青、开满蒲公英；高处还是残雪和灰岩；雪水汇成小溪，路面一直湿；天蓝得发硬',
    summer: '草甸最绿，牛铃声从坡上下来；雪线退到山脊，只剩岩壁上一道道白；午后积云堆在山顶',
    autumn: '落叶松转金黄，山毛榉转红；草甸开始枯黄；雪线一天天往下压；天透亮，谷里有雾',
    lateAutumn: '阔叶落尽，落叶松只剩褐色针；草甸枯黄；两侧山壁上半段已经是白的，谷底还没积雪；天灰白',
    winter: '屋顶和坡上压着厚雪，雪从檐口垂下来；针叶树被雪压弯；'
      + '雾低低地挂在半山，山尖反而露在雾上',
  },
  /** 北欧。这一批还没有城市，但类型要完整 —— 下一批就用到。 */
  northEurope: {
    spring: '五月才返青，白桦嫩绿；融雪水在路面汇成一片；白天长得快，晚上九点还有光',
    summer: '白桦和松树浓绿；草地被晒亮；夜里十一点天还是灰蓝，不黑',
    autumn: '白桦先黄，叶子落得快；松树还是深绿；地面湿，天灰',
    lateAutumn: '阔叶全落，只剩白桦细枝和松；地面开始冻硬；下午三点就暗',
    winter: '积雪压着松枝，地面是厚雪；白天只有几小时灰蓝的光；窗户里透出暖黄',
  },
  /**
   * 地中海。**和「欧洲冬天」几乎相反**：冬天是绿的、下的是雨不是雪，
   * 夏天反而是枯黄的。模型最容易在这儿套错 —— 尼斯一月下大雪。
   */
  mediterranean: {
    spring: '柑橘和夹竹桃开花；草还是绿的，麦田已开始转黄；石头被晒得发白；天是饱和的蓝',
    summer: '草被晒成枯黄，土是赭红的；柏树和橄榄是深灰绿；蝉声；天几乎无云、蓝得发白；影子很硬',
    autumn: '橄榄还是灰绿，葡萄叶转红黄；雨后土是湿的深红；天蓝得透，傍晚有橙红',
    lateAutumn: '常绿撑住绿，悬铃木半落；草返青；石墙被雨打湿发暗；天是亮的蓝',
    winter: '常绿的松、柏、橄榄是画面里的绿；阔叶树掉了一半叶子；草返青成鲜绿；'
      + '石头是暖的浅黄；天蓝而亮，风冷',
  },
  /**
   * 南温带湿润（布宜诺斯艾利斯、悉尼、奥克兰）。
   *
   * 关键差别在西边：布宜诺斯艾利斯有**蓝花楹**，十一月开一树紫，落花铺满路缘 ——
   * 那是当地人认季节的标志。而奥克兰和悉尼是常绿桉树和蕨类。
   * 这一条取了布宜诺斯艾利斯为主，另外两座靠 `VISTA` 补自己的特征。
   */
  southTemperate: {
    spring: '蓝花楹开成一树紫，落花铺在路缘；桉树新叶是灰绿；草地返青；天是饱和的蓝',
    summer: '悬铃木和桉树浓绿，蓝花楹花期刚过、地上还留着紫；草坪被晒得发白；天几乎无云，紫外线硬',
    autumn: '悬铃木转黄，落叶贴在湿路缘；草还是绿的；天蓝而低，傍晚有长影',
    lateAutumn: '阔叶半落，枝上残着黄叶；常绿树撑着绿；地面湿；天灰',
    winter: '常绿树和草坪还是绿的；阔叶光杆或半秃；很少下雪；天是低饱和的灰蓝，风冷',
  },
  /**
   * 巴塔哥尼亚 / 亚南极（埃尔卡拉法特、乌斯怀亚）。
   *
   * 这里的画面里**风比树重要**：树被常年西风吹成一边歪，草贴着地长，
   * 云跑得很快。不写这一条，模型会画成瑞士那种安静的雪谷。
   */
  patagonia: {
    spring: '草甸枯黄里透出新绿；风把树吹成一边歪；雪线还很低；天蓝得发硬，云跑得快',
    summer: '草甸干黄，灌木贴着地长；雪线退到山脊；天几乎无云，风还是大；影子被拉得很长',
    autumn: '落叶木转黄转红，草甸变成黄褐；雪线开始往下压；天灰白',
    lateAutumn: '只剩光杆和枯黄草甸；山脊上的雪一天天变厚；天低，风把云压在山口',
    winter: '积雪盖住草甸，灌木只剩枝；湖面结成灰蓝的冰；天铅灰，白天短',
  },
  /** 亚热带常绿（伊瓜苏、里约）：**四季都是绿的**，只能靠雨和水汽分辨季节。 */
  subtropicalEvergreen: {
    spring: '常绿阔叶浓密，新叶是浅绿带红边；三角梅和蓝花楹开花；地面湿',
    summer: '浓绿，雨后水汽重；棕榈和芭蕉的叶子被晒得发亮；天白亮，午后一场阵雨',
    autumn: '常绿不变，只是地上多了一层落叶；草地还是绿的；天蓝',
    lateAutumn: '全常绿，三角梅还在开；地面干爽；天饱和蓝',
    winter: '常绿，棕榈和芭蕉不落叶；草地绿；天蓝而亮，白天短但暖',
  },
  plateau: {
    spring: '柳树五月才返青，草甸刚绿；风大，尘土扬起来',
    summer: '草甸最绿、开满野花；栈道有积水；雨后常有彩虹',
    autumn: '彩林从绿转黄再转红，草甸染成枯黄；天空蓝得发透，水面倒影最清',
    lateAutumn: '杨树柳树落成光杆，枝上卡着鸟巢；落叶铺地、褪成灰白；'
      + '草甸是均匀的枯黄；早晚结霜，背阴处结薄冰；天空深蓝、没有云，紫外线硬',
    winter: '光杆，枝上挂雪；草甸枯黄；栈道积雪结冰；'
      + '天空是没有任何云的深蓝，河谷里反而很少下雪（雪都在山脊上）',
  },
  /** 东亚季风（东京、大阪、京都、首尔、河内）：梅雨是它和江南最大的不同。 */
  eastAsia: {
    spring: '山樱先开成一片淡粉，谢的时候花瓣铺在路缘；山茶和梅花还没落尽；天是浅蓝，风软',
    summer: '梅雨刚过，阔叶浓绿油亮；蝉声；沥青被晒得发软；午后一场雷雨，水汽从地面蒸上来',
    autumn: '枫叶从绿转红，银杏跟着转金黄；天是全年最透的蓝；空气干，影子清楚',
    lateAutumn: '枫叶落到一半，枝上还残着红黄；落叶贴在湿石板上；早晚凉，天是浅灰蓝',
    winter: '松和山茶撑着绿，阔叶落尽、枝干深褐；很少积雪，偶尔一层当天就化；天是干冷的蓝',
  },
  /** 北海道 / 东北亚冷温带（札幌）：**没有梅雨，雪齐膝**。 */
  eastAsiaCold: {
    spring: '五月雪才化尽，山樱和梅同时开；融雪水在路边汇成一片；天蓝得发硬',
    summer: '紫丁香和薰衣草成片；阔叶浓绿；雨少而短，天干爽；夜里凉，风从海上过来',
    autumn: '枫叶先红，银杏随后转金；天极透；第一场雪可能已经落在山上',
    lateAutumn: '落叶松转褐，阔叶落尽；初雪压在枝上又化；天灰蓝，四点半就暗',
    winter: '积雪齐膝，路两侧堆成白墙；屋顶压着雪；天是灰白的低压，偶尔露出蓝',
  },
  /** 热带（曼谷、新加坡、坎昆、梅里达、檀香山）：**只有雨季和旱季**。 */
  tropical: {
    spring: '常绿，热带的树一片深绿；三角梅和凤凰木开花；地面被晒得发烫，午后闷',
    summer: '雨季：午后一场急雨，水从檐口连成线；雨停后水汽蒸上来，叶子发亮；天白亮',
    autumn: '雨少一些，空气还是湿热；棕榈和芭蕉不落叶；天是亮蓝，云厚',
    lateAutumn: '旱季开始，草有点发黄；海是青绿色；天几乎无云，紫外线硬',
    winter: '仍是一片常绿，棕榈和椰子不落叶；白天热，晚上稍凉；天蓝得发亮',
  },
  /** 干旱（迪拜、拉斯维加斯、大峡谷）：**灌木贴地、天几乎无云、影子硬**。 */
  desert: {
    spring: '荒漠里短暂开花，灌木贴地开小黄花；地面是碎石和沙；天极蓝，没有云',
    summer: '地面被晒得发白，热浪把远处扭弯；影子缩到脚下；天是白亮的一整片',
    autumn: '沙子还是烫的，傍晚降温快；岩层被夕阳照成橙红；天透蓝',
    lateAutumn: '白天热、晚上冷；灌木干成灰褐；空气里有浮尘，远处被吃掉一层',
    winter: '白天温和、夜里接近零度；岩壁的背阴处结着霜；天深蓝，能见度极好',
  },
};

/**
 * 承德避暑山庄：仿江南造的皇家园林，但不是江南。
 *
 * 模型最容易在这儿串味 —— 「湖 + 园林 + 古建」一出现就往江南民居水巷跑。
 * 所以这一条把**区别**直接写出来，而不只是描述它长什么样。
 */
const CHENGDE_WINTER =
  '这里是北方的皇家园林，不是江南水乡：墙是青砖灰调、屋顶是灰色筒瓦，'
  + '不是白墙黑瓦；水是一整片开阔湖面、中间有洲岛和长堤，不是贴着民居的窄河道；'
  + '房子是宫殿式大殿和二层楼阁，间距大，没有商铺和幌子；背景是占了大半园子的山峦和成片古松。'
  + '十一月末湖面已经冻成灰白冰板，冰上立着成片折断的褐色枯荷梗；'
  + '岸边的垂柳只剩细枝，油松是画面里唯一的深绿；朱红门窗和深棕原木柱，没有彩画。';

/**
 * 一句话：这个月在这座城，画面应该是什么样。没有就返回空串。
 *
 * `city` 允许只传关键字段，测试里不必造完整对象。
 *
 * **`lat` 可选但很重要**：南半球的季节是反的。不传按北纬 45° 处理
 * （等于「当北半球」），所以传了完整 `City` 的调用方一定要带上它 ——
 * 布宜诺斯艾利斯一月是盛夏，不是冬天。
 */
export function seasonLine(
  city: { id: string; region: string; country: string; lat?: number } | null | undefined,
  month: number,
): string {
  if (!city) return '';
  const r = regionOf(city);
  if (!r) return '';
  const m = ((Math.trunc(month) - 1) % 12 + 12) % 12 + 1;
  /* 承德 + 冬半年才用特例：夏天的避暑山庄确实该是浓绿湖区，那是对的。 */
  if (city.id === 'chengde' && (m === 11 || m === 12 || m === 1 || m === 2 || m === 3)) {
    return CHENGDE_WINTER.replace(/。+$/, '');
  }
  return LOOK[r][slotOf(m, city.lat)].replace(/。+$/, '');
}

/**
 * 这一张**不该**出现的意象。只在提示词末尾追加，且只给会串味的地方。
 *
 * 云端接口没有负向提示词这个参数（只有 ComfyUI 有），所以只能写成
 * 「这里不是…」这种正面否认句 —— 比不写强，但不如 ComfyUI 的 negative 干净。
 *
 * ## 为什么只给中国城市
 *
 * 不是因为国外不会串味，是因为**这一句本身有副作用**：否定句在生图模型上
 * 经常被读成强调，「没有雪」反而把「雪」塞了进去。
 *
 * 所以只有一种情况值得冒这个险：**同一个国家内部、同纬度的两块地方
 * 长得完全不一样**（北方的冬天 vs 江南的冬天）。欧洲那五个区之间没这么用 ——
 * 西欧「草地常绿、几乎不积雪」和中欧「屋顶积雪留几天」是靠**正面描述**
 * 分开的，加一句「不是北欧的雪」只会往画面里塞雪。
 */
export function avoidLine(
  city: { id: string; region: string; country: string; lat?: number } | null | undefined,
  month: number,
): string {
  if (!city || city.country !== 'CN') return '';
  const r = regionOf(city);
  if (!r) return '';
  const slot = slotOf(((Math.trunc(month) - 1) % 12 + 12) % 12 + 1, city.lat);
  const winter = slot === 'winter' || slot === 'lateAutumn';
  if (!winter) return '';
  /* 承德的冬半年有自己那段 `CHENGDE_WINTER`，已经把「不是江南」说透了，不再叠一遍。 */
  if (city.id === 'chengde') return '';
  switch (r) {
    /*
     * **北方的否定句也去掉了（2026-11-11 真机实测 + 本文件下面那段注释）。**
     *
     * 原来写着「不是江南水乡：没有白墙黑瓦、没有绿柳和荷叶、没有湿石板反光、没有小桥流水」——
     * 这一整句 36 字，把「白墙黑瓦」「乌篷船」「小桥流水」这些词**塞进了模型脑子里**。
     *
     * 下面 jiangnan 那条分支的注释早就写着：「否定句在生图模型上经常被读成强调」。
     * 知道归知道，这两条一直没改。
     *
     * 真机验过：60 字的那条提示词**没有任何否定句**，画出来照样是川西木构街 ——
     * 因为锚点里正面写了「穿斗木构、青瓦坡顶、白灰墙夹木壁板」。
     * **正面写清楚，比反面拦一百遍管用。**
     */
    case 'north':
    case 'northwest':
      return '';
    /*
     * **川渝留天气、不留形制（2026-11-11）。**
     *
     * 原来那句「不是江南水乡：没有白墙黑瓦和石桥，也没有蓝天和阳光，画面是灰白的」
     * 把「白墙黑瓦」「石桥」这两个词直接塞给模型 —— 越是说"没有"，越容易画出来。
     * 但「灰白」「没有太阳」是**真实的天气基调**，川渝冬天确实日照极少，这句要留。
     *
     * 所以只留后半段，改成正面陈述，不提任何形制。
     */
    case 'sichuan':
      return '天色常是灰白的，看不见蓝天，也没有太阳';
    /*
     * 江南不需要这一句。
     *
     * 北方的冬天（秃树 + 雪泥 + 冰板）串到江南来，靠的是江南那一大段**正面描述**挡住的：
     * 香樟常绿、蜡梅开黄花、石板潮、池水不冻、枯荷梗立着。这些写清楚了，模型自然画不出大雪。
     * 反过来写「没有齐膝积雪」，等于把「雪」这个词塞进它脑子里 —— 否定句在生图模型上
     * 经常被读成强调。
     */
    case 'jiangnan':
      return '';
    default:
      return '';
  }
}
