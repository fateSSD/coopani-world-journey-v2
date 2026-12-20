/**
 * 大肥鱼环游世界 —— 旅途拍照、生图网关、月报与年报子系统。
 *
 * 从 world.ts 拆出（Step 3：状态机与业务子系统分段），挂载到 JourneyWorld.prototype。
 */
import { fileURLToPath, pathToFileURL } from 'node:url';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { compileModules, resolveModuleDocument, type ModuleCapture } from './prompt-module-runtime.ts';
import {
  centerErrorText,
  type CenterBackendCaps, type CenterCompileResult, type CenterReferencePolicy,
} from './image-prompt-center/index.ts';
import { hostname } from 'node:os';
import type {
  Logger, ToolDef, World, WorldHost, WorldWebUiDecl, TriggerMode, BlobInput, EventEnvelope, WorldLamp,
} from 'cortico/core/types.ts';
import { JOURNEY_ID, journeyConfigGroups, type JourneyConfigSection } from './config.ts';
import { cityByName, cityById, CITIES, terrainOf, spotIndoorOf, type City } from './geo/cities.ts';
import { spotKindLine, spotProfile } from './geo/spot-profile.ts';
import { distanceKm } from './geo/distance.ts';
import { modeById, hoursFor, type ModeId, type TravelMode, type SeatGrade } from './geo/modes.ts';
import { localMoment, humanHours, localHour, shiftDateKey, tzOffsetLabel, utcFromLocal, dayPartOf } from './clock.ts';
import { AmapWeather, feelOf, type Forecast } from './geo/amap.ts';
import { bodyFeeling, climateOfCity } from './geo/climate.ts';
import { seasonTagOf } from './geo/season.ts';
import { bearingDeg } from './geo/distance.ts';
import { readNowPlaying, songLine, cityMentioned, type NowPlaying } from './music-peer.ts';
import { rollTrouble } from './easter.ts';
import { makeSchedule, scheduleText } from './plan/timetable.ts';
import { join, dirname, resolve } from 'node:path';
import { planDay, fmtHour, pickFood, CAR_TIERS, type DayPlan, type BeatKind } from './plan/dayplan.ts';
import { banterWith, bondWith, partWith, stayWith, travelWith } from './mate-talk.ts';
import type { Pilgrim } from './geo/pilgrim.ts';
import { actionsPrompt } from './pet-vocab.ts';
import { VersionCheck } from './version-check.ts';
import { AMAP_KEY_NAME, IMAGE_KEY_NAME, adoptKey, readKey, type KeyPorts } from './secrets.ts';
import {
  rollLodging, rerollLodging, withHotel, lodgingLabel,
  type Lodging, type LodgingWant,
} from './plan/lodging.ts';
import { HotelDirectory } from './geo/hotels.ts';
import { EateryDirectory } from './geo/eatery.ts';
import {
  pickDestination, pickMode, canTravel, usableModesFor, buildJourney, progressOf, remainingRealHours, citiesOf,
  beatMarks, beatKey, sentProgress, beatGapText, BEAT_GAP_DEFAULT, pickGrade,
  type Journey,
} from './plan/journey.ts';
import {
  slotOf, findNeighbors, neighborLine, knownNeighborLine, reportPresence,
  reportFootprint, reportSignpost, fetchStatus, paceGap,
  putCard, fetchCards, EMPTY_BOARD,
  putProfile, fetchProfiles, EMPTY_PROFILE_BOARD, normalizeMeetUrl, explainNet,
  sendInvite, listInvites, myTakenInvites, acceptInvite, inviteLine,
  type MeetOptions,
} from './meet.ts';
import { factsFor } from './geo/hotel-facts.ts';
import { nightIn } from './geo/cities.ts';
import { playLine } from './geo/city-play.ts';
import { hotelNightOptions, spotRideOptions } from './plan/leisure.ts';
import { StateStore, initialState, type TripState, type HomeReason, type Pledge, type Ask, type CarTier, type PlanPatch } from './state.ts';
import {
  PENDING_DIR, PENDING_WARN_FILES, PUBLIC_FILE, LIVE_FILE,
  readPending, settle, publicSnapshot, rideParagraph, parseLive,
  type LiveRide, type RideNotice,
} from './bridge.ts';
import { DiaryStore, type DiaryEntry } from './diary.ts';
import {
  TravelMemoryStore, metPet, setPetImpression, setTaste, tasteSummary, emptyTaste,
  TASTE_KINDS, warmWord, type PetsMap, type TasteKind,
} from './travel-memory.ts';
import {
  monthlyReport, monthTitle, citiesOfMonth,
  pickPosters, posterPrompt, yearlyHtml, type MonthlyPoster, type MonthlyPhoto, type MonthlyEntry,
  type YearlyTaste,
} from './monthly.ts';
import {
  shootPhoto, photoPrompt, photoTitle, spotFromBeat, skyOf, nightNegative, shotIsNight,
  sunAltitude, sunPhase, daylitAt, clipPromptByWeight,
  imagePixelSize, sniffImage, type SkyView, type PhotoSubject,
  CITY_WINDOW_OVERRIDES, cityWindowViewHint, isLodgingSpotName, lightingSlotOf, weatherCodeOf,
} from './photo.ts';
import { resolveHighLatitudeLighting } from './geo/sky.ts';
export { CITY_WINDOW_OVERRIDES };
import {
  buildPhotoFacts, compileDirectorPrompt, buildCognitionPromptBrief, clothingForTemp,
  sanitizeDirectorText, type PhotoFacts,
} from './photo-facts.ts';
import { spotLook } from './geo/cities.ts';
import { scalePng } from './png-crop.ts';
import { queueLifeEffectOnce } from './world-plan.ts';
import { shootComfy, parseSize, probeComfyNegative } from './comfy.ts';
import { resolveImageBackend, presetDefaults } from './image-backend.ts';
import { readLifeStyleTags, tagsOfAxis, outfitStyleHint } from './style-tags.ts';
export { readLifeStyleTags };
import { cropBottom, WATERMARK_CROP_RATIO } from './png-crop.ts';
import { PhotoBook, type PhotoRecord } from './photo-book.ts';
import { PartyLog } from './party-log.ts';
import { UiStore, hm, remainText, type UiSnapshot, type UiTimelineItem, type UiLeg } from './ui.ts';

import {
  BOOT_GRACE_MS, STATUS_PROBE_MS, INVITE_NOTICE_PER_DAY,
  MISS_STOP_CHANCE, MISS_STOP_EXTRA_MIN, MISS_STOP_EXTRA_MAX,
  PLEDGE_TRAVEL_WINDOW_MS, MEET_WAIT_WINDOW_MS, ASK_TTL_MS, ASK_COOLDOWN_MS,
  ENV_PROMPT_FILE, PKG_VERSION, TICK_MAX_MS, TICK_WORLD_BUDGET_MS, TICK_MIN_MS,
  HEARTBEAT_MS, SEEN_SAVE_MS, REPORT_RETRY_MS, STAY_DAYS_MIN, STAY_DAYS_MAX,
  DECIDE_HOUR, STAY_ONE_MORE, GO_HOME_CHANCE, HOME_RADIUS_KM, NOW_TAIL,
  FARE_PER_KM, TRAIN_FAST, TRAIN_SLOW, MEALS_PER_DAY, TIGHT_THRESHOLD,
  PURSE_TIGHT, PURSE_LOW, PURSE_EMPTY, LOW_KM, WORK_DAYS, WORK_PAY_RATE,
  WORK_COST_RATE, MAX_WORK_STINTS, GIGS, SLOT_WORDS, NIGHT_CFG,
  POSTER_SIZE, MAKE_COVERS,
} from './constants.ts';
export * from './constants.ts';
import { TOOL_DECLS, JOURNEY_DESCRIBE } from './describe.ts';
export { TOOL_DECLS, JOURNEY_DESCRIBE };
import {
  decisionCrossedWhileAway, trainUnit, pick, seedOf, parseClock, parseSlotKind,
  slotClock, slotBrief, coverLine, whoOf, namesIn, impressionAsk, festivalCities,
  photoProtocolOf, shouldCropWatermark, gist, homeReasonText, weatherLine,
  partWord, seededRandom, modeIdOf, roadText, matchSpot, todayPilgrimLines,
  pilgrimNote, beatText,
} from './helpers.ts';
export * from './helpers.ts';

/*
 * ---------------- 导演词唯一占位符（sentinel）按模板插位去重（journey 单 3） ----------------
 *
 * 规则的要点：外部规则包里 `{{shotDirection}}` 可能出现多次（positive 一段、若干 director 模块各一段）。
 * 绝不能用「全文子串匹配」把导演词删掉去重 —— 导演词恰好是短词（如 `soft`）时，会把固定描述
 * `soft backlight` 错删成 `backlight`。所以编译期先把唯一的 sentinel 塞进 `shotDirection`，
 * 编译产物只有模板插位处会出现 sentinel；随后按插入顺序扫 sentinel，首处展开、后续只剥占位符与
 * 紧邻的空连接符，固定描述一个字都不动。
 */

/** 造一个不与导演词/模板文案碰撞的唯一占位符。 */
export function makeShotDirectionSentinel(effectiveDirection: string): string {
  let token = '__COOP_SHOT_DIR_SLOT_9f7c__';
  while (String(effectiveDirection ?? '').includes(token)) token += '_x';
  return token;
}

/** 剥掉 sentinel 后，把两侧被架空的连接符收拢成一个（保住两侧固定描述）。 */
function joinAfterSentinelRemoval(left: string, right: string): string {
  const leftIsLabel = /:\s*$/.test(left);
  const leftHadComma = /,\s*$/.test(left);
  const rightHadComma = /^\s*,/.test(right);
  const l = left.replace(/[\s,;]*$/, '');
  const r = right.replace(/^[\s,;]*/, '');
  if (!l) return r;
  if (!r) return l;
  // `Framing:` 是标签，后面直接接内容；两侧都有逗号才补回一个逗号，避免 `, ,` 或标签后冒出逗号。
  const sep = leftIsLabel ? ' ' : (leftHadComma || rightHadComma ? ', ' : ' ');
  return `${l}${sep}${r}`;
}

/**
 * 纯函数：合并 center 编译产物的 positive / directorBrief，按 sentinel 插位去重导演词。
 *
 * - 首次插位展开为 `effectiveDirection`；
 * - 后续插位只删 sentinel 与紧邻空连接符，固定描述（soft shadows / soft backlight 等）原样保留；
 * - 零处插位（外部规则包没有 `{{shotDirection}}` 槽）时显式 prompt 追加 override 指令、否则普通追加；
 * - 返回 `directionInserted` 供上层判断是否真的插进过模板。
 */
export function mergeCenterPromptWithDirection(
  compiled: { positive?: string; directorBrief?: string },
  effectiveDirection: string,
  isExplicitPrompt: boolean,
  sentinel: string,
): { prompt: string; directionInserted: boolean } {
  const dir = String(effectiveDirection ?? '').trim();
  const token = String(sentinel ?? '');
  let inserted = false;
  const channels: string[] = [];
  for (const raw of [String(compiled?.positive ?? ''), String(compiled?.directorBrief ?? '')]) {
    if (!raw.trim()) continue;
    const parts = token ? raw.split(token) : [raw];
    if (parts.length === 1) {
      channels.push(raw.trim());
      continue;
    }
    let acc = parts[0];
    for (let i = 1; i < parts.length; i += 1) {
      if (!inserted && dir) {
        acc += dir + parts[i];
        inserted = true;
      } else {
        acc = joinAfterSentinelRemoval(acc, parts[i]);
      }
    }
    if (acc.trim()) channels.push(acc.trim());
  }
  let prompt = channels.join('\n\n');
  if (!inserted && dir) {
    const line = isExplicitPrompt
      ? `Shot direction (override default location/scene if specified): ${dir}`
      : `Shot direction: ${dir}`;
    prompt += (prompt ? '\n\n' : '') + line;
  }
  return { prompt, directionInserted: inserted };
}

/* ---------------- 参考图：图鉴条目、体积闸门 ---------------- */

/**
 * 参考图上限。图片文件大小无限制（2026-12-16 单 16）：
 * - `REF_MAX_COUNT`：方舟系最多 10 张（5.5 / 5.0 pro / 5.0 flash），
 *   5.0 lite / 4.5 / 4.0 是 14 张 —— 按最小的那个来，换模型不用重配。
 * - `REF_MAX_EDGE`：长边 1600，只是可选缩放，不因字节数拒图 ——
 *   任意体积的 PNG/JPEG/WebP 都完整进入 `loadRefDataUrls` 返回的 `urls`。
 */
const REF_MAX_COUNT = 10;
const REF_MAX_EDGE = 1600;

interface LibEntry {
  id: string;
  slot?: string;
  name: string;
  aliases: string[];
  appearance: string;
  images: string[];
}

const OUTFIT_SLOT_ORDER = [
  'set', 'top', 'bottom', 'outerwear', 'shoes', 'socks', 'scarf', 'headwear', 'bag', 'accessory',
];

/** 读一个分类下的全部条目。目录不存在、单条坏掉都跳过，不抛错。 */
function loadLibraryCategory(root: string, cat: string): LibEntry[] {
  const dir = join(root, cat);
  if (!existsSync(dir)) return [];
  const out: LibEntry[] = [];
  for (const sub of readdirSync(dir).sort()) {
    const fp = join(dir, sub, 'entry.json');
    if (!existsSync(fp)) continue;
    try {
      const raw = JSON.parse(readFileSync(fp, 'utf8')) as Record<string, unknown>;
      const appearance = String(raw.appearance ?? '').replace(/\s+/g, ' ').trim();
      const name = String(raw.name ?? '').trim();
      const slot = typeof raw.slot === 'string' && raw.slot.trim() ? raw.slot.trim() : undefined;
      const aliases = Array.isArray(raw.aliases)
        ? raw.aliases.map((x) => String(x ?? '').trim()).filter(Boolean)
        : [];
      const images = Array.isArray(raw.images)
        ? raw.images.map((x) => String(x ?? '').trim()).filter(Boolean)
        : [];
      if (!appearance && !images.length) continue;
      out.push({ id: String(raw.id ?? sub), ...(slot ? { slot } : {}), name, aliases, appearance, images });
    } catch {
      // 跳过损坏的单条记录
    }
  }
  return out;
}

const PROTECTED_OUTFIT_COMPOUNDS = /和服|和风|暖和|柔和|温和|加绒|加厚|加长|加大|加肥|加宽|加棉|百搭|混搭|穿搭|内搭|外搭|配饰|配色|配件|配套/g;

function splitOutfitTokens(raw: string): string[] {
  const masked: string[] = [];
  const safe = String(raw ?? '').replace(PROTECTED_OUTFIT_COMPOUNDS, (m) => {
    const idx = masked.length;
    masked.push(m);
    return `\u0000${idx}\u0000`;
  });
  return safe
    .split(/[,，、;；/|+\s]+|(?:搭配|配上|加上|配以|以及|与)|(?<=[\p{Unified_Ideograph}a-zA-Z0-9\u0000]{2})(?:配|搭|和|加)(?=[\p{Unified_Ideograph}a-zA-Z0-9\u0000])/gu)
    .map((x) => x.replace(/\u0000(\d+)\u0000/g, (_, i) => masked[Number(i)] ?? '').trim())
    .filter(Boolean);
}

function unmatchedOutfitParts(rawHint: string, matched: readonly LibEntry[]): string[] {
  const tokens = splitOutfitTokens(rawHint);
  if (!tokens.length) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const tok of tokens) {
    if (seen.has(tok)) continue;
    const tl = tok.toLowerCase();
    const covered = matched.some((e) => {
      const keys = [e.name, ...e.aliases].filter(Boolean).map((k) => k.toLowerCase());
      return keys.some((k) => k === tl || (k.length >= 2 && (tl.includes(k) || (tl.length >= 2 && k.includes(tl)))));
    });
    if (!covered) {
      seen.add(tok);
      out.push(tok);
    }
  }
  return out;
}

/**
 * 自由搭配匹配服饰条目：从整串线索及拆词片段同时匹配多部位单品，
 * 每个非 `set` 部位至多取 1 件，并按部位顺序返回。
 */
function matchOutfitEntries(entries: readonly LibEntry[], hints: readonly string[]): LibEntry[] {
  if (!entries.length) return [];
  const rawList = hints.map((h) => String(h ?? '').trim()).filter(Boolean);
  if (!rawList.length) return [];
  const tokens: string[] = [];
  for (const raw of rawList) {
    tokens.push(raw, ...splitOutfitTokens(raw));
  }
  const uniq = [...new Set(tokens)];
  const scored: Array<{ entry: LibEntry; score: number }> = [];
  for (const e of entries) {
    const keys = [e.name, ...e.aliases].filter(Boolean).map((k) => k.toLowerCase());
    if (!keys.length) continue;
    let best = 0;
    for (const tok of uniq) {
      const tl = tok.toLowerCase();
      if (keys.some((k) => k === tl)) best = Math.max(best, 100);
      else if (keys.some((k) => k.length >= 2 && (tl.includes(k) || (tl.length >= 2 && k.includes(tl))))) best = Math.max(best, 60);
    }
    if (best > 0) scored.push({ entry: e, score: best });
  }
  if (!scored.length) return [];
  scored.sort((a, b) => b.score - a.score);
  const bySlot = new Map<string, LibEntry>();
  for (const { entry } of scored) {
    const sl = entry.slot && OUTFIT_SLOT_ORDER.includes(entry.slot) ? entry.slot : 'set';
    if (!bySlot.has(sl)) bySlot.set(sl, entry);
  }
  const ordered: LibEntry[] = [];
  for (const sl of OUTFIT_SLOT_ORDER) {
    const hit = bySlot.get(sl);
    if (hit) ordered.push(hit);
  }
  return ordered;
}

/**
 * 按名字/别名匹配一条。三级：精确 → 子串 → （仅当没给任何线索且分类下只有一条）兜底。
 *
 * `allowSingleFallback` 只给人物开：只放了一个角色时，哪怕没报名字也该是她。
 * 服饰和场景不开 —— 那是「张冠李戴」的高发区。
 */
function matchLibraryEntry(
  entries: readonly LibEntry[],
  hints: readonly string[],
  allowSingleFallback: boolean,
): LibEntry | null {
  if (!entries.length) return null;
  const valid = hints.map((h) => String(h ?? '').trim()).filter(Boolean);
  for (const h of valid) {
    const lower = h.toLowerCase();
    const exact = entries.find(
      (e) => e.name.toLowerCase() === lower || e.aliases.some((a) => a.toLowerCase() === lower),
    );
    if (exact) return exact;
  }
  for (const h of valid) {
    const lower = h.toLowerCase();
    const sub = entries.find((e) => {
      const keys = [e.name, ...e.aliases].filter(Boolean).map((k) => k.toLowerCase());
      return keys.some((k) => lower.includes(k) || k.includes(lower));
    });
    if (sub) return sub;
  }
  if (allowSingleFallback && entries.length === 1 && valid.length === 0) return entries[0];
  return null;
}

export const photoMethods: Record<string, any> = {
  /* ---------------- 跟着日记一起同步 ---------------- */

  /**
   * 把照片 / 报告多存一份到日记目录，让云盘把它们一起带走。
   *
   * ## 为什么要单独复制
   *
   * 三样东西原来存在三个地方：
   *
   * - 日记正文 → `memoryDir`（用户可能指到 OneDrive / 坚果云）
   * - 照片 → 宿主媒体库 `<dataDir>/media/`（字节由宿主落盘，扩展只负责交过去）
   * - 月报 / 年报 → `<dataDir>/reports/`
   *
   * 于是设了云盘的用户**只有文本同步过去了**，图片和报告留在生成它们的那台机器上。
   * 另一台电脑打开日记：有字没图 —— 2026-11-06 Mr.Q 就是这么发现的
   * （「一条鱼的图片在上面，另一条却没有」）。
   *
   * ## 两个子目录的名字不是随便起的
   *
   * 报告里的图片写的是 `../media/<文件名>`（`monthly.ts` 的默认前缀）。所以照片
   * 必须落在**日记目录下的 `media/`**、报告落在 `reports/`，那个相对路径才解得开 ——
   * 云盘上双击报告，图是好的。放在 `photos/` 之类的名字里，报告就是一片裂图。
   *
   * 文件名也得跟宿主那边一致（`log:` 前缀去掉就是媒体库文件名），否则同样对不上。
   */
  /**
   * 报告用的照片列表：逐张算好 `src`（2026-11-15）。
   *
   * ## 为什么需要这个
   *
   * 报告搬进日记目录之后，引用的图默认走 `../media/<文件名>` —— 那是她自己的
   * 照片副本，宿主清媒体库碰不到。但**历史照片未必有副本**：副本是 2026-11-12
   * 修了 `archiveToJournal` 那条守卫之后才稳定写的，更早的照片只有宿主媒体库那份。
   * 而宿主没有「读附件字节」的口子（`WorldContext` 只有 secret / persist / restart），
   * 补不回来。
   *
   * 三档处理，不让它静默裂：
   *   - 日记 media 有 → 留空，走相对路径（能跟着同步盘上另一台机器）
   *   - 日记没有、宿主有 → 给 `file:///` 绝对路径（本机照常看，换机器看不到）
   *   - 两边都没有 → 留空，把标题收进 `missing`，调用方打 warn
   */
  reportPhotos(prefixKey: string): { photos: Record<string, unknown>[]; missing: string[] } {
    const journalMedia = join(this.diary.current.dir, 'media');
    const hostMedia = join(this.opts.dataDir, 'media');
    const missing: string[] = [];
    const photos = this.photos.list()
      .filter((p) => p.dateKey.startsWith(prefixKey))
      .map((p) => {
        const base = {
          dateKey: p.dateKey,
          cityName: p.cityName,
          title: p.title,
          handle: p.handle,
          // 封面上的大字要「中查沟」，不是「九寨沟」；路上那张要靠 cityId 认出来。
          spot: p.spot,
          cityId: p.cityId,
        };
        const name = String(p.handle ?? '').replace(/^log:/, '');
        if (!name || existsSync(join(journalMedia, name))) return base;
        const fromHost = join(hostMedia, name);
        if (existsSync(fromHost)) return { ...base, src: pathToFileURL(fromHost).href };
        missing.push(p.title || name);
        return base;
      });
    return { photos, missing };
  },


  archiveToJournal(sub: 'media' | 'reports', name: string, body: Uint8Array | string): void {
    /*
     * ## 额外副本先做，而且**不依赖 memoryDir**（2026-11-12，用户实报）
     *
     * 原来这段写在函数最底部，而函数第一行是：
     *
     * ```ts
     * if (!String(this.cfg.memoryDir ?? '').trim()) return;
     * ```
     *
     * **没设「日记目录」的人，一进门就被请走了** —— 下面那段永远跑不到。
     * 于是「照片额外存一份到」对这类用户完全无效：
     * 照片照进宿主媒体库（`<dataDir>/media/`，另一条路），他填的目录一个文件都不多。
     *
     * 来信那位用户排查得很干净：「主位置正常增加（340→389），填的那栏一个文件都不多；
     * 不是没重启——重启过两次；不是中文路径——换成纯英文也一样；
     * config.json 里 photoDir 确实是新值，重启后读出来也是新值，**是拷贝那一步没跑**」。
     * 他指对了位置，只是没看到门口那道早退。
     *
     * `photoDir` 和 `memoryDir` 是两件独立的事：一个是"我想自己备份一份"，
     * 一个是"日记同步到哪儿"。**前者不该被后者没配这件事拦住。**
     */
    const extra = String(this.cfg.photoDir ?? '').trim();
    if (sub === 'media' && extra) {
      try {
        const dst = join(resolve(extra), name);
        if (!existsSync(dst)) {
          mkdirSync(dirname(dst), { recursive: true });
          if (typeof body === 'string') writeFileSync(dst, body, 'utf8');
          else writeFileSync(dst, body);
        }
      } catch (e) {
        this.log?.warn(`没能把照片额外存到 ${extra}：${e instanceof Error ? e.message : String(e)}`);
      }
    }

    /*
     * **不再按「有没有配日记目录」提前返回**（2026-11-15）。
     *
     * 原来这里是 `if (!cfg.memoryDir) return;` —— 而 `diary.current.dir` 在
     * 没配同步盘时是 `<dataDir>/diary`（`diary.ts:156` 的 `this.local`），
     * 是个完全可写的目录。也就是说：**没配同步盘的人，照片一份副本都没有**，
     * 只有宿主媒体库那份 —— 而媒体库是可以被一键清空的。
     *
     * 现在报告也搬进日记目录了（见 `writeMonthlyReport`），报告靠的正是这份
     * 副本；守卫留着，对那批用户就是「月报里的图全是破图」。
     */
    try {
      const dir = join(this.diary.current.dir, sub);
      mkdirSync(dir, { recursive: true });
      const file = join(dir, name);
      /*
       * 照片是内容寻址命名（哈希），同名就是同一张 —— 重写没有意义，还会在云盘上
       * 制造一次假的改动（OneDrive 会为它排一次上传）。
       * 报告不一样：同一个月的月报会被重写（补照片、改排版），必须覆盖。
       */
      if (sub === 'media' && existsSync(file)) return;
      if (typeof body === 'string') writeFileSync(file, body, 'utf8');
      else writeFileSync(file, body);

      /* 额外副本已在函数开头做过（2026-11-12 移到最前面，见那段注释）。 */
    } catch (e) {
      // 云盘目录可能暂时不可写（同步盘正在挪文件）。这不该影响她拍照本身。
      this.log?.warn(`没能把${sub === 'media' ? '照片' : '报告'}存到日记目录：${e instanceof Error ? e.message : String(e)}`);
    }
  },


  /* ---------------- 照片 ---------------- */

  /**
   * 拍一张。
   *
   * ## 什么时候拍
   *
   * 只在「出去逛」那个节点 —— 一天一次，正好也是相册里一天一张。
   * 别的节点（早饭、回酒店）拍出来会是一堆重复的街道，
   * 而且**每张都要钱**，所以宁可少。
   *
   * ## 三条硬约束
   *
   * 1. 接口没配就不拍（`imageApi` 为空）。这是默认状态，也是绝大多数人的状态。
   *    选了 ComfyUI 却没粘 workflow 也算「没配好」—— 见 `photoConfigProblem`。
   * 2. 同一天同一个城市不重复拍 —— 高倍速下一分钟能过完一天，不去重会连拍十张。
   * 3. 只在当地天亮着的时候拍。半夜出去拍一张「漆黑的街」没有意义。
   *
   * 失败一律静默：接口挂了、超时了、额度没了，旅行一步都不停，
   * 也不该把报错糊到用户脸上 —— 只写一行日志。
   */
  /**
   * 生图配置齐不齐。齐了返回 null，不齐返回一句人话。
   *
   * 2026-11-04 加 ComfyUI 时抽出来的。原来只有一句 `!imageApi` 的判断散在四处
   * （拍照、工具前置、灯、面板），多一个必填项就意味着四处都要改 ——
   * 漏一处就是「界面说配好了，拍照说没配」。
   */
  photoConfigProblem(): string | null {
    /*
     * 2026-11-14 改成看**解析后**的后端，不再直接看 `imageApi`。
     *
     * 之前第一句是「`imageApi` 为空 = 还没配」。加了服务商预设之后这条会误报：
     * 用户选「豆包」、只贴一把密钥时，地址来自预设、`imageApi` 仍是空的，
     * 而面板会亮红灯说「还没配生图接口」—— 明明能拍。
     */
    const backend = resolveImageBackend(this.cfg);
    if (!backend.api) return '还没配生图接口（云端要挑一个服务商，或手填地址）';
    /*
     * `?? ''`：这三个字段是 2026-11-04 才加的。老配置文件里没有它们，
     * 万一框架没做默认值合并，`.trim()` 会在 undefined 上直接抛 ——
     * 而抛在拍照路径里的表现是「点了没反应」。
     */
    if (backend.protocol === 'comfyui' && !(this.cfg.imageWorkflow ?? '').trim()) {
      return '生图接口选的是 ComfyUI，但还没粘 workflow —— 在 ComfyUI 里用「Save (API Format)」导出，整份贴进设置';
    }
    if (backend.protocol !== 'comfyui' && !backend.model) {
      return '云端生图还差模型名 —— 上面挑一个服务商，或手填模型 ID';
    }
    return null;
  },


  /** 诊断用：接口地址只留到 host，别把 key 或整条路径打到界面上。 */
  safeApi(raw: string): string {
    try {
      const u = new URL(raw);
      return `${u.protocol}//${u.host}/…`;
    } catch {
      return '（不是合法 URL）';
    }
  },


  lodgingRoomLabel(): string {
    const l = this.st.lodging;
    if (!l) return '酒店房间';
    if (l.kind === '房车营地露营过夜' || l.amen?.includes('camper')) {
      return lodgingLabel(l);
    }
    const base = String(l.name ?? '').trim();
    if (!base) return '酒店房间';
    return /(房间|客房|套房)$/.test(base) ? base : `${base}房间`;
  },

  /**
   * 此刻人在哪一处（按时间轴上最近一个已到达的节点判定：在住处 / 在景点 / 在路上）。
   * 跨过零点尚未到当日首个活动节点、或 21:00–07:00 尚无计划时，在 `staying` 下直接返回住处房间。
   */
  whereNowAt(hour: number): { kind: 'lodging' | 'spot'; spot: string } {
    if (this.st.phase !== 'staying') {
      const plan = this.plan;
      if (!plan) return { kind: 'spot', spot: '' };
      let spot = '';
      for (const b of plan.beats) {
        if (b.kind !== 'activity' || b.at > hour) continue;
        const s = b.spot ?? spotFromBeat(b.what);
        if (s) spot = s;
      }
      return { kind: 'spot', spot };
    }
    const here = this.cityOrNull(this.st.hereId);
    const plan = this.plan;
    const momentDateKey = here ? localMoment(this.worldNow(), here.tz).dateKey : '';
    if (!plan || (here && plan.cityId !== here.id) || (momentDateKey && plan.dateKey !== momentDateKey)) {
      if (hour >= 21 || hour < 7) {
        return { kind: 'lodging', spot: this.lodgingRoomLabel() };
      }
      return { kind: 'spot', spot: '' };
    }
    let last: { kind: 'lodging' | 'spot'; spot: string } | null = null;
    for (const b of plan.beats) {
      if (b.at > hour) continue;
      if (b.kind === 'hotel' || b.kind === 'sleep' || b.kind === 'wake') {
        last = { kind: 'lodging', spot: this.lodgingRoomLabel() };
        continue;
      }
      if (b.kind === 'activity' || b.kind === 'sunrise') {
        const s = b.spot ?? spotFromBeat(b.what);
        if (s) last = { kind: 'spot', spot: s };
        continue;
      }
      if (b.kind === 'night') {
        const s = b.spot ?? spotFromBeat(b.what);
        if (s) {
          last = { kind: 'spot', spot: s };
        } else if (/回酒店|酒店里|住处|房间|早早回去|歇着/.test(b.what)) {
          last = { kind: 'lodging', spot: this.lodgingRoomLabel() };
        }
        continue;
      }
      if (b.kind === 'breakfast' || b.kind === 'lunch' || b.kind === 'dinner' || b.kind === 'commute' || b.kind === 'beat') {
        if (b.spot) {
          last = { kind: 'spot', spot: b.spot };
        } else if (!/回酒店|酒店里|住处|房间|客房|歇着/.test(b.what)) {
          last = { kind: 'spot', spot: '' };
        }
        continue;
      }
      if (b.spot) {
        last = { kind: 'spot', spot: b.spot };
      }
    }
    if (last) return last;
    // 跨过零点时当天首个节点尚在将来，人在昨晚入住的住处房间里。
    return { kind: 'lodging', spot: this.lodgingRoomLabel() };
  },

  /**
   * 这个时刻她在哪一处 —— 按时间轴上最近已到达的节点判定（在住处或景点）。
   */
  spotNow(hour: number): string {
    return photoMethods.whereNowAt.call(this, hour).spot;
  },


  /**
   * 此刻该拍什么。**界面那个「补一张」和聊天里那句「拍张照」共用这一段。**
   *
   * 2026-11-04 抽出来的。原来这段逻辑只写在 `webUi()` 的 `shoot` 分支里，
   * 于是她在对话里根本没有拍照的办法 —— 一位用户的反馈原话：
   * 「我跟他说让他拍张照，他说必须点拍一张才行」。
   *
   * 加工具时最初的想法是把这段复制一份过去。没这么做，因为里面有一条规则
   * 只在按钮那边生效过、而且踩过：**在路上补拍是拍窗外，不是拍出发城市**
   * （`hereId` 在 traveling 时还是出发地）。复制一份 = 以后改一处、漏一处，
   * 表现是「按钮拍的对了，她拍的还是错的」。
   */
  photoSceneNow():
    | { ok: true; city: City; hour: number; dateKey: string; spot: string; onRoad: boolean; mode: string }
    | { ok: false; reason: string } {
    const city = this.cityOrNull(this.st.hereId);
    if (!city) return { ok: false, reason: '现在不知道她在哪' };
    const onRoad = this.st.phase === 'traveling' && !!this.st.leg;
    /*
     * **路上拍哪儿，按走了多少算（2026-11-11，Mr.Q：「才从成都出发没几个小时就到沙漠地区了」）。**
     *
     * 原来这里一律用目的地：`hereId` 还是出发城市，拿它拍会拍出一张「原地没动」的照片 ——
     * 这个顾虑是对的，但修法过了头。成都 → 敦煌 1362 公里，刚出城二十分钟，
     * 照片标题就叫「敦煌一带的路上」，画面按敦煌的锚点出戈壁滩。
     * 用户看到的是：人在四川盆地，窗外已经是大漠。
     *
     * 现在按真实进度分：**过半才算到了对面那一带**，前半程还是出发地。
     * 中间那段（若尔盖、河西走廊）没有数据，两头都不完全对 —— 但比「全程都是对面」诚实。
     */
    const progress = onRoad ? progressOf(this.st.leg!, this.worldNow()) : 0;
    const target = onRoad && progress >= 0.5
      ? (this.cityOrNull(this.st.leg!.toId) ?? city)
      : city;
    // 时区跟着拍摄地走 —— 跨时区的时候，出发地和目的地的「下午」不是一个下午。
    const moment = localMoment(this.worldNow(), target.tz);
    const hour = Math.round(moment.decimal * 60) / 60;
    let spot = onRoad ? '' : this.spotNow(moment.decimal);
    if (!onRoad && this.st.phase === 'home') {
      const lifeAct = this.readLifeActivityNow();
      if (lifeAct && (lifeAct.scene || lifeAct.label)) {
        spot = String(lifeAct.scene || lifeAct.label);
      }
    }
    return {
      ok: true,
      city: target,
      hour,
      dateKey: moment.dateKey,
      spot,
      onRoad,
      mode: onRoad
        ? ((['theme-cruise', 'ocean-balcony', 'river-cruise', 'scenic-train', 'campervan'].includes(this.st.leg!.seatId ?? '')
          ? this.st.leg!.seat
          : '') || modeById(this.st.leg!.modeId).name)
        : '',
    };
  },


  /**
   * 拍一张。**返回为什么没拍**，不再静默。
   *
   * 2026-11-01 收到一条反馈：地址、密钥、模型都填好了，点「补一张」没反应，
   * core.log 里没有任何记录，中转站也没看到请求。查下来是这里四个 `return`
   * 全是静默的，而 `shoot` 又是 `void` 不等待 —— 用户在界面上看到的只有「什么都没发生」。
   *
   * 现在每个跳过都带 reason，手动那条还会记一行日志。
   *
   * 2026-11-04：成功时连 `title` 一起回。界面那条路只需要 `ok`，而工具回执是
   * **给模型看的一句话** —— 没有标题，她只能说「拍了张照片」，或者更糟：
   * 自己编一个画面。标题是那句话里唯一能说的事实。
   */
  /** 按城市与日期选取匹配天气预报（停留走当天 plan，在家走当日 homeWeather）。 */
  weatherForCity(cityId: string, dateKey: string): Forecast | null {
    if (this.plan?.cityId === cityId && this.plan.dateKey === dateKey && this.plan.weather) {
      return this.plan.weather;
    }
    if (this.homeWeather?.cityId === cityId && this.homeWeather.dateKey === dateKey) {
      return this.homeWeather.w;
    }
    return null;
  },

  /** 非手动补拍时的通用准入闸：配置、拍照时段、冷却与每日去重（事件入口与后台生图共用）。 */
  autoPhotoGate(
    city: City,
    hour: number,
    dateKey: string,
    onRoad: boolean,
  ):
    | { ok: true; sceneId: string; lifePolicy: { policy: 'off' | 'milestone' | 'active'; cooldownMin: number } | null }
    | { ok: false; reason: string } {
    const cfgProblem = this.photoConfigProblem();
    if (cfgProblem) return { ok: false, reason: cfgProblem };
    if (hour < 7 || hour >= 20) return { ok: false, reason: `她那边 ${Math.floor(hour)} 点，不在拍照时段（7–20）` };
    const sceneId = onRoad ? 'road' : city.id;
    const lifePolicy = this.readLifeImagePolicy();
    if (lifePolicy?.policy === 'off') {
      return { ok: false, reason: '留影策略已设为静默' };
    }
    if (lifePolicy && lifePolicy.cooldownMin > 0) {
      const latestAt = this.photos.list()[0]?.at;
      const lastMs = latestAt ? Date.parse(latestAt) : NaN;
      const nowMs = this.realNow().getTime();
      if (Number.isFinite(lastMs) && nowMs - lastMs < lifePolicy.cooldownMin * 60_000) {
        return { ok: false, reason: `距上一张照片未满 ${lifePolicy.cooldownMin} 分钟冷却` };
      }
    }
    const allowMultiPerDay = lifePolicy?.policy === 'active' && lifePolicy.cooldownMin > 0;
    if (!allowMultiPerDay && this.photos.has(dateKey, sceneId)) {
      return { ok: false, reason: onRoad ? '今天在路上已经拍过' : '这一天这个城市已经拍过' };
    }
    return { ok: true, sceneId, lifePolicy };
  },

  /** 当前在场同伴标签（用于防止生图编出不存在的路人或漏掉真实同伴）。 */
  photoCompanionLabel(cityId: string): string {
    const mates = this.st.pledge?.arrivedAt && this.st.pledge.cityId === cityId
      ? namesIn(this.st.pledge).join('、')
      : '';
    if (mates && this.cfg.withUser) return `${mates}、他（叙事同行）`;
    return mates || (this.cfg.withUser ? '他（叙事同行）' : '');
  },

  /** 汇总当前拍照场景的不可违背硬事实包（方案 A + B 共用）。 */
  buildSceneFacts(opts: {
    city: City;
    hour: number;
    dateKey: string;
    spot: string;
    weather: Forecast | null;
    onRoad: boolean;
    mode: string;
    destCity?: string;
    view: 'ground' | 'sky';
    subject: PhotoSubject;
    doing: string;
    dish?: string;
    castOn: boolean;
    personRefActive: boolean;
    libraryHint: string;
    outfit?: string;
    style: string;
    lodgingTier?: 'budget' | 'view' | 'luxury' | 'dingy';
  }): PhotoFacts {
    const month = Number(opts.dateKey.slice(5, 7)) || 1;
    const day = Number(opts.dateKey.slice(8, 10)) || 1;
    return buildPhotoFacts({
      city: opts.city,
      hour: opts.hour,
      month,
      day,
      spot: opts.spot,
      onRoad: opts.onRoad,
      mode: opts.mode,
      destCity: opts.destCity ?? (opts.onRoad && this.st.leg ? this.cityOrNull(this.st.leg.toId)?.name : undefined),
      view: opts.view,
      subject: opts.subject,
      weather: opts.weather,
      feel: opts.onRoad ? '' : bodyFeeling(opts.city, this.resolveHome().city),
      dish: opts.dish,
      doing: opts.doing,
      castOn: opts.castOn,
      cast: this.cfg.imageCast,
      personRefActive: opts.personRefActive,
      libraryHint: opts.libraryHint,
      ...(opts.outfit ? { outfit: opts.outfit } : {}),
      ...(opts.lodgingTier ? { lodgingTier: opts.lodgingTier } : {}),
      style: opts.style,
      lang: this.cfg.imagePromptLang,
      companion: photoMethods.photoCompanionLabel.call(this, opts.city.id),
    });
  },

  /**
   * 方案 B：若宿主 Persona 提供了后台认知能力（`WorldHost.cognition`），
   * 将客观硬事实交给内核大模型实时写出画面提示词；不可用、拒答或超时时返回 null 退回模板兜底。
   */
  async draftPromptWithCognition(
    facts: PhotoFacts,
    fallbackPrompt: string,
    signal?: AbortSignal,
  ): Promise<string | null> {
    const cog = this.host?.cognition;
    if (!cog || signal?.aborted) return null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let onAbort: (() => void) | null = null;
    try {
      const brief = buildCognitionPromptBrief(facts, fallbackPrompt);
      const result = await Promise.race([
        cog.request({ brief, hint: { rounds: 1 } }),
        new Promise<{ error: string }>((resolve) => {
          timer = setTimeout(() => resolve({ error: 'cognition prompt timeout' }), 25_000);
          if (signal) {
            onAbort = () => resolve({ error: 'aborted' });
            signal.addEventListener('abort', onAbort, { once: true });
          }
        }),
      ]);
      if (signal?.aborted) return null;
      if ('error' in result) {
        this.log?.info(`后台 cognition 写生图词未采用（退回规则模板）：${result.error}`);
        return null;
      }
      const cleaned = sanitizeDirectorText(result.text);
      if (!cleaned) {
        this.log?.info('后台 cognition 返回空或无效内容，退回规则模板。');
        return null;
      }
      return compileDirectorPrompt(cleaned, facts);
    } catch (e) {
      this.log?.warn(`后台 cognition 写生图词异常（退回规则模板）：${e instanceof Error ? e.message : String(e)}`);
      return null;
    } finally {
      if (timer) clearTimeout(timer);
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
    }
  },

  /** 给 `nowSummary()` 使用的一行实时拍照硬事实（未配生图时不输出，零上下文占用）。 */
  currentNowPhotoTag(): string {
    if (this.photoConfigProblem()) return '';
    const scene = this.photoSceneNow();
    if (!scene.ok) return '';
    const sceneId = scene.onRoad ? 'road' : scene.city.id;
    const castOn = this.castDecidedFor(scene.dateKey, sceneId);
    const weather = this.weatherForCity(scene.city.id, scene.dateKey);
    const doing = this.photoDoingNow(scene.city, scene.hour);
    const backend = resolveImageBackend(this.cfg);
    const canSendRefs = backend.protocol !== 'comfyui' && this.refsAllowedBackend(backend);
    let personRefActive = false;
    const outfitChoiceNow = castOn ? this.resolvePhotoOutfit({ dateKey: scene.dateKey, castHint: String(this.cfg.imageCast ?? '') }) : null;
    if (castOn && this.cfg.imageUseRefs && canSendRefs) {
      const cacheKey = `${scene.dateKey}|${sceneId}|${scene.spot}|${this.cfg.imageCast ?? ''}|${this.cfg.imageRefs ?? ''}|${doing}|${outfitChoiceNow?.hint ?? ''}|${this.cfg.libraryDir ?? ''}`;
      const holder = this as { _nowPersonRefCache?: { key: string; at: number; active: boolean } };
      const nowMs = (this.realNow ? this.realNow() : new Date()).getTime();
      if (holder._nowPersonRefCache && holder._nowPersonRefCache.key === cacheKey && nowMs - holder._nowPersonRefCache.at < 30_000) {
        personRefActive = holder._nowPersonRefCache.active;
      } else {
        const refPaths = this.collectRefPaths(
          'ground', castOn, scene.spot, String(this.cfg.imageCast ?? ''), doing, false, undefined, outfitChoiceNow ? outfitChoiceNow.hint : undefined,
        );
        personRefActive = refPaths.hasPersonRef && refPaths.paths.length > 0;
        holder._nowPersonRefCache = { key: cacheKey, at: nowMs, active: personRefActive };
      }
    }
    const shootStyle = castOn && this.cfg.imageStyleCast ? this.cfg.imageStyleCast : this.cfg.imageStyle;
    const facts = this.buildSceneFacts({
      city: scene.city,
      hour: scene.hour,
      dateKey: scene.dateKey,
      spot: scene.spot,
      weather,
      onRoad: scene.onRoad,
      mode: scene.mode,
      view: 'ground',
      subject: 'ground',
      doing,
      castOn,
      personRefActive,
      libraryHint: '',
      style: shootStyle,
    });
    return facts.nowTag;
  },

  /**
   * 方案 A：当前在 `imageDirector === 'auto'` 且宿主暂未开放后台 `cognition` 时，
   * 在到达景点（`activity`）与长途中段（`road`）事件正文末尾附上紧凑的可留影实况，
   * 由主会话大肥鱼决定是否亲自写 `prompt` 调 `journey_photo`；已有图片或无资格时返回空串。
   */
  autoPhotoOfferLine(
    city: City,
    hour: number,
    dateKey: string,
    spot: string,
    weather: Forecast | null,
    onRoad = false,
    mode = '',
  ): string {
    if (this.cfg.imageDirector === 'template' || this.host?.cognition || this.shooting) return '';
    const gate = this.autoPhotoGate(city, hour, dateKey, onRoad);
    if (!gate.ok) return '';
    const castOn = this.castDecidedFor(dateKey, gate.sceneId);
    const doing = this.photoDoingNow(city, hour);
    const outfitChoice = castOn ? this.resolvePhotoOutfit({ dateKey, castHint: String(this.cfg.imageCast ?? '') }) : null;
    const refPaths = this.cfg.imageUseRefs
      ? this.collectRefPaths(
          'ground', castOn, spot, String(this.cfg.imageCast ?? ''), doing, false, undefined, outfitChoice ? outfitChoice.hint : undefined,
        )
      : { paths: [] as string[], hasPersonRef: false };
    const backend = resolveImageBackend(this.cfg);
    const canSendRefs = backend.protocol !== 'comfyui' && this.refsAllowedBackend(backend);
    const personRefActive = castOn && canSendRefs && refPaths.hasPersonRef && refPaths.paths.length > 0;
    const shootStyle = castOn && this.cfg.imageStyleCast ? this.cfg.imageStyleCast : this.cfg.imageStyle;
    const facts = this.buildSceneFacts({
      city,
      hour,
      dateKey,
      spot,
      weather,
      onRoad,
      mode,
      view: 'ground',
      subject: 'ground',
      doing,
      castOn,
      personRefActive,
      libraryHint: this.readLifeLibraryHint(
        'ground', castOn, onRoad ? '' : spot, castOn ? this.cfg.imageCast : '', doing, personRefActive, outfitChoice ? outfitChoice.hint : undefined,
      ),
      style: shootStyle,
    });
    return `\n（此刻留影实况：${facts.summaryLine}。）`;
  },

  /**
   * 旅途自动拍照分流入口：
   * - `imageDirector === 'template'` 或宿主已实现 `cognition`（方案 B）→ 直接走 `maybePhoto` 后台生图；
   * - `imageDirector === 'auto'` 且宿主尚无 `cognition`（方案 A）→ 不背着主会话瞎出图，机会已由事件附给大肥鱼。
   */
  triggerAutoPhoto(
    city: City,
    hour: number,
    dateKey: string,
    spot: string,
    weather: Forecast | null,
    onRoad = false,
    mode = '',
  ): void {
    if (this.cfg.imageDirector === 'template' || this.host?.cognition) {
      void this.maybePhoto(city, hour, dateKey, spot, weather, false, onRoad, mode);
    }
  },

  async maybePhoto(
    city: City, hour: number, dateKey: string, spot: string, weather: Forecast | null,
    replace = false,
    /**
     * 这一张是在**路上**拍的。路上没有景点可写，画面换成窗外。
     *
     * 2026-11-03 一位读者来信说生图永远是城里的景点、看不到火车和乡间 ——
     * 因为拍照只挂在「出去逛」这一个节点上，路上一个节点都不拍。
     */
    onRoad = false,
    /** 路上坐的是什么（火车 / 长途汽车…）。只有 onRoad 时才有意义。 */
    mode = '',
    /**
     * 镜头朝哪。`sky` = 抬头看天。
     *
     * 2026-11-05 加：Mr.Q 要一张星空，她在九寨沟晚上八点只能拍到脚边的池子，
     * 回来难过了一晚（「那个画面只有我自己看」）。取景方向该能选，
     * 但看到什么仍由当地时刻和天气定 —— 见 `skyOf`。
     */
    view: 'ground' | 'sky' = 'ground',
    /**
     * 拍什么（2026-11-06）。
     *
     * 用户报的 bug：「无论提出什么拍摄要求（比如拍晚饭），都只会生成同一处风景」。
     * 现在题材分六档，各走各的模板；`ground` 是老行为，一个字不变。
     */
    subject: PhotoSubject = 'ground',
    /**
     * 她自己补的一句「怎么拍」（2026-11-09）。
     *
     * 接在 `subject` 后面而不是塞进前面那几个布尔位 —— 那几格已经十来个了，
     * 再插一个位置参数，下一个加功能的人必然传错一个（这坑 2026-11-06 踩过：
     * `subject` 加了签名却漏传一处，出来还是旧画面）。所以放最后，默认空。
     */
    focus = '',
    /** 她自己写的画面内容（2026-11-10）。放最后，理由同 `focus`。 */
    describe = '',
    override?: {
      prompt: string;
      replaceHandle: string;
      title?: string;
      /** 这张当初用的参考图名单（文件名）。重拍沿用它，换了图鉴也不换脸。 */
      refs?: string[];
      /*
       * 下面四个只在 `imagePromptSource === 'center'` 时有意义，对应重拍的两种语义：
       *
       * - **recorded**：`prompt` 非空 —— 用这张照片当初那一段正文原样再拍一次，
       *   `negative` 也照抄当时的负向。协议里叫 recorded retry。
       * - **current**：`prompt` 为空、`sceneSnapshot` 非空 —— 用**历史场景快照**
       *   加**当前发布规则**重新编译一遍。他要的是「这张照片的场景，按今天的规则重拍」，
       *   不是「回到那一天重来」。
       *
       * 两者都不许偷偷用「此刻」的场景：人在西安了还拿大理那张按西安重拍，
       * 出来的就是另一张照片。
       */
      negative?: string;
      promptMeta?: JourneyPhotoPromptMeta;
      sceneSnapshot?: Record<string, unknown>;
      moduleSeed?: string;
    },
    /** 外部取消信号（如工具被打断时中止请求）。 */
    signal?: AbortSignal,
    /** 主会话大肥鱼自写的完整画面提示词（方案 A，可选；传了则跳过 3415 行模板拼接）。 */
    authoredPrompt = '',
    moduleCapture?: ModuleCapture,
    /** 主会话大肥鱼自拟的照片标题（可选，优先于默认规则命名）。 */
    authoredTitle = '',
    /** 本次拍摄的显式穿搭描述（可选，与模拟鱼生 `outfit` 变量打通）。 */
    explicitOutfit = '',
  ): Promise<{ ok: boolean; reason?: string; title?: string; sky?: SkyView; prompt?: string; used?: string[]; model?: string; captureKey?: string }> {
    const previewing = moduleCapture?.mode === 'preview';
    /*
     * 跳过时给一句人话。**手动（replace）记 info，自动只记 debug** ——
     * 自动那条每十五分钟走一次，跳过是常态，记 info 会把日志刷满。
     */
    const skip = (reason: string): { ok: false; reason: string } => {
      if (!previewing) {
        if (replace) this.log?.info(`补拍没进行：${reason}`);
        else this.log?.debug(`自动拍照跳过：${reason}`);
      }
      return { ok: false, reason };
    };

    if (this.shooting) {
      // 重拍即使被并发闸挡住，也必须让旧请求失效；否则旧图仍会在稍后写回相册。
      if (override) this.photoGeneration += 1;
      return skip('上一张还没拍完');
    }
    /*
     * **配置问题要在发请求之前说清，而且要放在最前面。**
     *
     * 2026-11-04 加 ComfyUI 之后多了一个必填项（workflow）。如果这个校验排在
     * 时段、判重那几道闸后面，用户会先看到「她那边 3 点不在拍照时段」这种
     * 跟真正原因毫无关系的话 —— 而他真正缺的是粘一份 workflow。
     *
     * 判据：**凡是「要等 / 要花钱 / 要写盘」的分支，能力判断一律提到最前。**
     */
    const sceneId = onRoad ? 'road' : city.id;
    if (replace) {
      if (!previewing) {
        const cfgProblem = this.photoConfigProblem();
        if (cfgProblem) return skip(cfgProblem);
      }
    } else {
      const gate = photoMethods.autoPhotoGate.call(this, city, hour, dateKey, onRoad);
      if (!gate.ok) return skip(gate.reason);
    }

    // 标题要在 try 外面算好：catch 里要用它拼日志，写在里面就出作用域了。
    // 节日/季节题材要月日。dateKey 是当地的日期，直接拆，别再算一次时区。
    const month = Number(dateKey.slice(5, 7)) || 1;
    const day = Number(dateKey.slice(8, 10)) || 1;
    /*
     * 标题要按题材走（2026-11-06 补）。
     *
     * 原来只有 `onRoad` 这一个分支：「路上」那张一律叫「XX 一带的路上」。
     * 但路上也能吃东西、也能拍街 —— 那时候她还说「路上」，等于把一碗面
     * 说成一条公路。`subject` 不是 `ground` 时交给 `photoTitle` 自己命名。
     */
    /*
     * 重拍一张已有的照片时，标题沿用原来那条 —— 那是这张照片的名字，
     * 不该因为换了提示词就改名。路上那张尤其：它当初叫「大理一带的路上」，
     * 过两天人在西安重拍，按现在的位置算会变成「西安一带的路上」，那是另一张照片。
     */
    const cleanAuthoredTitle = String(authoredTitle || '').trim().slice(0, 30);
    /*
     * journey 单 3：只写 prompt、没写 title 时，缺省标题不许带出酒店/旧景点（photo.ts 的
     * `isLodgingSpot` 分支会把 spot 原样拼进标题）。把 spot 置空，让 photoTitle 只按城市+时段命名。
     */
    const hasExplicitPrompt = Boolean(authoredPrompt.trim());
    const titleSpot = hasExplicitPrompt && !cleanAuthoredTitle && !override?.title ? '' : spot;
    const isInlandVessel = /内河|河轮|游船|江船|画舫/.test(mode);
    const isVessel = /邮轮|游轮|轮渡|渡轮|船/.test(mode);
    const fallbackTitle = onRoad && (subject === 'ground' || subject === 'street')
      ? (isInlandVessel ? `${city.name}一带的江上` : (isVessel ? `${city.name}一带的海上` : `${city.name}一带的路上`))
      : photoTitle(city.name, titleSpot, hour, view, subject);
    const title = override?.title ?? (cleanAuthoredTitle || fallbackTitle);
    const reqGen = previewing ? this.photoGeneration : ++this.photoGeneration;
    const bookGen = this.photos.generation();
    const isStale = (): boolean => (
      Boolean(signal?.aborted)
      || this.photoGeneration !== reqGen
      || this.photos.generation() !== bookGen
    );
    // 仅外部取消时，本请求仍拥有结果状态；清相册/新重拍作废旧代次后不得覆盖新状态。
    const recordOwnedFailure = (reason: string): void => {
      if (this.photoGeneration !== reqGen || this.photos.generation() !== bookGen) return;
      this.photoOutcome = 'fail';
      this.photoError = `这张没拍成（${title}）：${reason}`;
    };
    let pushedEnv: EventEnvelope | null = null;
    let photoCommitted = false;
    type WithdrawOutcome = 'none' | 'withdrawn' | 'delivered' | 'failed' | 'unavailable';
    /*
     * 宿主媒体字节与 pending 事件不是相册索引的一部分，失败时不能假装它们也被回滚。
     * true=已撤回；false=已投递/不在 pending；异常=状态未知。后两种都明确保留残留可能。
     */
    const withdrawPhoto = async (env: EventEnvelope | null): Promise<WithdrawOutcome> => {
      if (!env || typeof env.cursor !== 'number') return 'none';
      const host = this.host;
      if (!host?.withdrawPending) return 'unavailable';
      try {
        const withdrawn = await host.withdrawPending(env.cursor);
        return withdrawn ? 'withdrawn' : 'delivered';
      } catch (e) {
        this.log?.warn(`照片事件撤回失败，宿主 pending 状态未知：${e instanceof Error ? e.message : String(e)}`);
        return 'failed';
      }
    };
    const withdrawalNote = (outcome: WithdrawOutcome): string => (
      outcome === 'withdrawn' ? '；待投递事件已撤回'
        : outcome === 'delivered' ? '；事件已投递，宿主事件与媒体可能残留'
          : outcome === 'failed' ? '；撤回失败，宿主 pending 状态未知，事件与媒体可能残留'
            : outcome === 'unavailable' ? '；宿主不支持撤回，事件与媒体可能残留'
              : ''
    );
    if (!previewing) this.shooting = true;
    try {
      /*
       * 重新生成时用他改过的那一段，一个字都不重排 —— 他要的就是"按我改的拍"。
       * 老照片没留提示词的话，前端那边按钮是禁用的，走不到这里。
       */
      /*
       * **这张里出不出现她，按概率定**（2026-11-17，读者要「一张风景一张自拍」）。
       *
       * 播种用 `dateKey + 场景`，不是 `Math.random()`：同一张重拍必须给出同样的结果，
       * 否则用户会看到「刚才那张有她，再拍一次没了」—— 那不像照片，像抽卡。
       *
       * `imageCastChance` 默认 1，所以没填这个配置的人行为完全不变（每张都有）。
       */
      const backend = resolveImageBackend(this.cfg);
      const centerSource = this.cfg.imagePromptSource === 'center';
      const centerCaps = this.imagePromptCenterCaps(backend);
      const centerSnap = centerSource ? this.imagePromptCenter.loadSnapshot('center') : null;
      const centerPolicy = centerSource
        ? this.effectiveCenterPolicy(
          centerSnap?.ok ? this.imagePromptCenter.resolveReferencePolicy(centerCaps, 'photo', centerSnap) : null,
          centerCaps,
        )
        : null;
      if (centerSource && moduleCapture) {
        return { ok: false, reason: centerErrorText('PROMPT_MANAGED_EXTERNALLY', '提示词已切换到外部中心，本地模块预览/测试不再生效；请到提示词中心预览。') };
      }
      const document = centerSource ? null : (moduleCapture?.document ?? (!override
        ? resolveModuleDocument(this.opts.dataDir, backend.model)
        : null));
      const legacyCast = Boolean(this.cfg.imageCast);
      const configuredCast = centerSource
        ? (centerPolicy ? centerPolicy.character !== 'none' : true)
        : document ? (document.strategy === 'combined' && legacyCast) || document.modules.some(
          (item) => item.id !== 'imageStyleCast' && item.scope === 'character' && item.enabled
            && item.mode !== 'disabled' && (item.mode === 'random' ? item.candidates.length : item.prompt.trim()),
        ) : legacyCast;
      const castOn = moduleCapture?.cast ?? this.castDecidedFor(dateKey, sceneId, configuredCast);
      if (!previewing && backend.sizeNote && !this.imageSizeNoted) {
        this.imageSizeNoted = true;
        this.log?.info(backend.sizeNote);
      }
      const canSendRefs = backend.protocol !== 'comfyui' && this.refsAllowedBackend(backend);

      /*
       * 参考图（2026-11-20）。**默认关**，开了才读图鉴与手填路径。
       *
       * 重拍优先用这张记录里存下的名单 —— 换过图鉴之后重拍，也不能把脸换掉。
       * 名单里的文件找不到（用户删了、换了库目录），回退到当前配置重新收集，
       * 并在日志里说一句，免得他以为"重拍还是原来那张脸"。
       */
      const doingNow = typeof this.photoDoingNow === 'function' ? this.photoDoingNow(city, hour) : '';
      const h24 = ((hour % 24) + 24) % 24;
      const daylitNow = daylitAt(city.lat ?? 0, month, h24, city.lon, city.tz, day);
      const tempRawNow = weather ? (daylitNow ? weather.dayTemp : weather.nightTemp) : null;
      const tempCNow = typeof tempRawNow === 'number' && Number.isFinite(tempRawNow) ? tempRawNow : null;
      const spotCleanNow = onRoad ? '' : spot;
      const indoorNow = Boolean(spotCleanNow) && !onRoad && view !== 'sky' && subject === 'ground'
        && (spotIndoorOf(city.id, spotCleanNow) !== undefined
          ? spotIndoorOf(city.id, spotCleanNow) === true
          : (!spotLook(city.id, spotCleanNow) && spotProfile(spotCleanNow).indoor));
      /** 住宿房间的档位：仅当镜头落在当前住处房间时下传，用于百城酒店窗景覆写。 */
      const lodgingNow = (this.st.lodging && this.st.lodging.cityId === city.id
        ? (this.st.lodging.value as Lodging)
        : null)
        ?? this.plan?.lodging ?? null;
      const isLodgingNow = Boolean(spotCleanNow) && !onRoad
        && (spotCleanNow === this.lodgingRoomLabel()
          || spotProfile(spotCleanNow).kind === 'lodging'
          || isLodgingSpotName(spotCleanNow));
      const lodgingTierNow = isLodgingNow && lodgingNow ? lodgingNow.tier : undefined;
      const clothingHintNow = indoorNow ? '' : clothingForTemp(tempCNow);
      const resolvedOutfit = typeof this.resolvePhotoOutfit === 'function'
        ? this.resolvePhotoOutfit({
            explicitOutfit,
            dateKey,
            doing: doingNow,
            castHint: String(this.cfg.imageCast ?? ''),
            clothingHint: clothingHintNow,
            direction: [override?.prompt, authoredPrompt, describe, focus]
              .map((x) => String(x ?? '').trim())
              .filter(Boolean)
              .join(' '),
          })
        : { hint: String(explicitOutfit || '').trim(), promptText: String(explicitOutfit || '').trim() || clothingHintNow || '出门便装', source: explicitOutfit ? 'explicit' : 'fallback' };
      const refPick = (() => {
        if (!this.cfg.imageUseRefs) {
          return { paths: [] as string[], labels: [] as string[], dropped: [] as string[], hasPersonRef: false };
        }
        const remembered = override?.refs ?? [];
        if (remembered.length) {
          const found = this.findLibraryRefsByName(remembered);
          if (found.paths.length) {
            return { paths: found.paths, labels: remembered, dropped: [] as string[], hasPersonRef: found.hasPersonRef };
          }
          this.log?.info(`重拍沿用的参考图已不在图鉴里（${remembered.join('、')}），改按当前配置重新取。`);
        }
        return this.collectRefPaths(
          subject, castOn, spot, String(this.cfg.imageCast ?? ''),
          doingNow, Boolean(document), centerPolicy ?? undefined, resolvedOutfit.hint,
        );
      })();
      const refPack = this.loadRefDataUrls(refPick.paths);
      if (!previewing && (refPick.dropped.length || refPack.dropped.length)) {
        const gone = [...refPick.dropped, ...refPack.dropped];
        this.log?.warn(`参考图跳过 ${gone.length} 张（读不到或非图片；图片大小无限制）：${gone.slice(0, 3).join('、')}`);
      }
      const refsOn = refPack.urls.length > 0;
      /*
       * 只有「后端真的收参考图」且「这批参考图里真有人物/服饰/手填人物图」时，
       * 才把文字 `cast` 交给参考图接管。
       * - 非方舟后端不发 `image` 字段，抹掉 `cast` 会导致画面彻底丢掉人物描述；
       * - 只有场景参考图或 `*` 画风图时抹掉 `cast`，会让模型拿风景照当人脸。
       */
      const personRefActive = refsOn && canSendRefs && refPick.hasPersonRef;
      /*
       * 有人那几张可以用另一套风格（`imageStyleCast`）。留空就还是 `imageStyle`。
       * 这样「风景写实 + 自拍二次元」才成立 —— 风格和有没有人本来就是两件事。
       */
      const shootStyle = castOn && this.cfg.imageStyleCast ? this.cfg.imageStyleCast : this.cfg.imageStyle;
      const dishNow = subject === 'food'
        ? pickFood(city, hour < 10 ? 0 : hour < 15 ? 1 : 2,
          localMoment(this.worldNow(), city.tz).dateKey,
          typeof this.tasteForPlan === 'function' ? this.tasteForPlan() : undefined,
          typeof this.readLifeStyleTags === 'function' ? this.readLifeStyleTags() : readLifeStyleTags(this.opts.dataDir))
        : undefined;
      const destCity = onRoad && this.st.leg ? this.cityOrNull(this.st.leg.toId)?.name : undefined;
      const classicOutfit = castOn && (resolvedOutfit.source !== 'fallback' || Boolean(resolvedOutfit.styleTag))
        ? resolvedOutfit.promptText
        : '';
      const libHintNow = typeof this.readLifeLibraryHint === 'function'
        ? this.readLifeLibraryHint(
          subject,
          castOn,
          onRoad ? '' : spot,
          castOn ? this.cfg.imageCast : '',
          doingNow,
          personRefActive,
          Boolean(document) || Boolean(classicOutfit) || resolvedOutfit.source === 'fallback',
          resolvedOutfit.hint,
        )
        : '';
      const facts = photoMethods.buildSceneFacts.call(this, {
        city,
        hour,
        dateKey,
        spot,
        weather,
        onRoad,
        mode,
        destCity,
        view,
        subject,
        doing: doingNow,
        dish: dishNow,
        castOn,
        personRefActive,
        libraryHint: libHintNow,
        ...(classicOutfit ? { outfit: classicOutfit } : {}),
        ...(lodgingTierNow ? { lodgingTier: lodgingTierNow } : {}),
        style: shootStyle,
      });
      const sceneSeed = `${dateKey}:${sceneId}:${spot}:${subject}:${Math.floor(hour)}`;
      /*
       * 重拍时随机种子要跟着**旧记录**走（center 的 current 模式）。
       * 否则「这张照片里挑中的那几个模块」会随场景重算 —— 同一张重拍两次出两种构图。
       */
      const centerSeed = override?.moduleSeed || sceneSeed;
      const season = seasonTagOf(month, city.lat);
      const directionNow = authoredPrompt.trim() || describe.trim() || focus.trim();
      let prompt = override?.prompt.trim() ?? '';
      let negative = String(override?.negative ?? '').trim();
      let negativeAction: JourneyPhotoPromptMeta['negativeAction'] = 'builtin';
      let centerResult: CenterCompileResult | null = null;
      let centerScene: Record<string, unknown> | null = null;
      let moduleResult: any = null;
      if (centerSource && !prompt) {
        /*
         * current 模式：场景用**这张照片当时的快照**，规则用**当前发布**。
         * 没有快照（center 之前拍的老照片）才退回按此刻重算。
         *
         * journey 单 3：显式 prompt 要口头覆盖地点；快照重拍（没传新 prompt）要用旧快照里的
         * shotDirection 保真。两种情况都把它作为 effectiveDirection，仅编译期注入 sentinel，
         * 快照落盘仍写真正的导演词，不污染 override 带进来的原始快照对象。
         */
        const snapshotScene = override?.sceneSnapshot && typeof override.sceneSnapshot === 'object'
          ? { ...override.sceneSnapshot }
          : null;
        centerScene = snapshotScene ?? this.buildCenterPhotoScene({
          city, dateKey, hour, spot, onRoad, mode, subject, facts, doingNow, season, direction: directionNow, month, day,
          outfit: castOn ? resolvedOutfit.promptText : '',
          hasExplicitPrompt, cleanAuthoredTitle,
        });
        const effectiveDirection = directionNow
          || (snapshotScene ? String(snapshotScene.shotDirection ?? '').trim() : '');
        if (effectiveDirection) centerScene.shotDirection = effectiveDirection;
        const sentinel = effectiveDirection ? makeShotDirectionSentinel(effectiveDirection) : '';
        const compiledCenter = this.imagePromptCenter.compile({
          scene: centerScene,
          cast: castOn,
          moduleSeed: centerSeed,
          referenceFacts: {
            notes: libHintNow,
            hasFaceRef: personRefActive,
            ids: refPick.labels,
            hashes: this.hashRefUrls(refPack.urls),
          },
          backendCaps: centerCaps,
          shotDirection: sentinel || directionNow,
        }, 'center', centerSnap);
        if (!compiledCenter.ok) {
          return { ok: false, reason: centerErrorText(compiledCenter.code, compiledCenter.message) };
        }
        centerResult = compiledCenter;
        prompt = sentinel
          ? mergeCenterPromptWithDirection(compiledCenter, effectiveDirection, hasExplicitPrompt, sentinel).prompt
          : compiledCenter.positive;
        negative = compiledCenter.negative;
        negativeAction = compiledCenter.negativeAction;
        if (compiledCenter.cached) {
          this.log?.warn(`提示词中心：当前发布不可用，本张使用上次验证成功的版本 ${compiledCenter.revision ?? ''}`);
        }
        if (compiledCenter.warnings.length) {
          this.log?.warn(`提示词中心：${compiledCenter.warnings.join('；')}`);
        }
      } else if (!centerSource) {
        const fallbackPrompt = photoPrompt({
          city: city.name,
          // 视觉锚点按 id 查（名字会重，id 唯一）
          cityId: city.id,
          spot: onRoad ? undefined : spot,
          onRoad,
          mode,
          destCity,
          hour,
          weather: facts.weatherText || weather?.dayWeather,
          feel: onRoad ? '' : bodyFeeling(city, this.resolveHome().city),
          style: shootStyle,
          minimal: this.cfg.imageMinimal,
          cast: castOn && !personRefActive ? this.cfg.imageCast : '',
          ...(castOn && personRefActive ? { castFromRef: true } : {}),
          view,
          describe,
          subject,
          focus,
          dish: dishNow,
          doing: doingNow,
          libraryHint: libHintNow,
          ...(classicOutfit ? { outfit: classicOutfit } : {}),
          cityIdx: city.priceIdx,
          month,
          day,
          ...(lodgingTierNow ? { lodgingTier: lodgingTierNow } : {}),
        });
        moduleResult = document ? compileModules(document, {
          city: city.name,
          place: facts.placeLabel,
          weather: [facts.weatherText || weather?.dayWeather, facts.tempC === null ? '' : `${facts.tempC}°C`].filter(Boolean).join(', '),
          season,
          activity: doingNow,
          mood: (this.st?.phase === 'home' ? this.readLifeActivityNow()?.scene : '') || facts.phaseLabel,
          date: dateKey,
          time: `${Math.floor(hour)}:00 (${facts.phaseLabel})`,
          subject,
          outfit: castOn ? resolvedOutfit.promptText : '',
        }, {
          cast: castOn,
          facialReference: castOn && personRefActive,
          seed: sceneSeed,
          legacy: this.cfg,
          libraryHint: libHintNow,
        }) : null;
        if (moduleCapture && !moduleResult?.prompt) return { ok: false, reason: '此场景没有可用的提示词模块' };
        if (moduleResult?.prompt) {
          prompt = directionNow ? `${moduleResult.prompt}\n\nShot direction: ${directionNow}` : moduleResult.prompt;
        }
        if (!prompt && authoredPrompt.trim().length >= 6) {
          prompt = compileDirectorPrompt(authoredPrompt, facts);
        }
        if (!prompt) {
          prompt = this.cfg.imageDirector === 'auto'
            ? ((await photoMethods.draftPromptWithCognition.call(this, facts, fallbackPrompt, signal)) ?? fallbackPrompt)
            : fallbackPrompt;
        }
      }
      /*
       * 高纬度通用光照 + 酒店窗景兜底（2026-12-18 第九批单 31）：
       * 规则模板（photoPrompt）已注入过；这里保证走 center / 模块 / 自写 prompt
       * 时也不会漏掉同一组光影与窗景约束。纯室内景点由 facts.lightingSetting 为空兜住。
       */
      if (!override?.prompt) {
        const pureIndoorNow = facts.indoor && !facts.windowViewHint;
        const lightingNow = resolveHighLatitudeLighting(
          city.lat ?? 0, month, lightingSlotOf(hour), weatherCodeOf(facts.weatherText || weather?.dayWeather),
        );
        const lightingSettingNow = pureIndoorNow ? '' : lightingNow.lightingSetting;
        const extra: string[] = [];
        if (lightingSettingNow && !prompt.includes(lightingSettingNow)) extra.push(lightingSettingNow);
        if (facts.windowViewHint && !prompt.includes(facts.windowViewHint)) extra.push(facts.windowViewHint);
        if (extra.length) {
          prompt = prompt.trim() ? `${prompt.trim()} ${extra.join('. ')}` : extra.join('. ');
        }
      }
      if (moduleCapture) {
        const captureKey = createHash('sha256').update(JSON.stringify({
          dateKey, sceneId, spot, castOn, backend, prompt,
          refs: canSendRefs ? refPack.urls : [],
          workflow: backend.protocol === 'comfyui' ? this.cfg.imageWorkflow : undefined,
          promptNode: backend.protocol === 'comfyui' ? this.cfg.imagePromptNode : undefined,
        })).digest('hex');
        if (previewing) return { ok: true, prompt, used: moduleResult!.used, model: backend.model, captureKey };
        if (moduleCapture.expectedPrompt !== prompt || moduleCapture.expectedModel !== backend.model
            || moduleCapture.expectedCaptureKey !== captureKey) {
          return { ok: false, reason: '模型、场景或提示词已变化，请重新预览' };
        }
      }
      if (isStale()) {
        this.log?.info(signal?.aborted
          ? '生成提示词期间请求已被取消，放弃调用生图接口。'
          : '生成提示词期间相册已清空或触发新请求，放弃调用生图接口。');
        return { ok: false, reason: signal?.aborted ? '生图已取消' : '生图期间相册已清空或变更，结果已丢弃' };
      }
      /*
       * 分派只有这一处，是因为入口只有这一处。
       *
       * 2026-11-04 加 ComfyUI 时本来想在 `shootPhoto` 里加分支，那样调用方不用改 ——
       * 但两条链路的「失败」不是一回事（一个是 HTTP 状态码，一个是 workflow 被拒 /
       * 排队超时 / 节点报红），混在一个函数里会让错误文案互相污染。
       * 分成两个函数、在这里按协议选，每条路的失败原因都能说得准。
       */
      /*
       * 夜拍要多给两样东西（2026-11-10）。
       *
       * Mr.Q 连问两轮：「晚上拍的跟白天一样」「天空为啥还有鱼肚白啊，
       * 一般来说乡村灯光没有这么亮吧」。查下来**光靠正向压不住**：
       * cfg 2.5 时模型对「天上没有星」「地平线不发白」只是"知道了"，
       * 照样画三颗星、照样给田铺一层暖光。
       *
       * 实测：加负向能压掉地平线那道白，星星还要 cfg 提到 3.3 才干净。
       * 所以夜里两样一起上；白天一个字不动 —— 那套参数是调过的。
       *
       * 判据和提示词用**同一个** `daylitAt`，不另算一份。
       * 两处各写一份，迟早出现「提示词说深夜、负向却按白天给」。
       */
      /*
       * **重拍（override）不判夜。**
       *
       * `hour` 来自 `worldNow()`，也就是「此刻几点」。这对「现在出去拍一张」是对的，
       * 对重拍一张几天前的照片是错的：
       *
       * - `dateKey` 用的是旧记录（照片那天的日期）✓
       * - `hour` 用的却是现在 ✗ —— 白天拍的那张，深夜点重拍会被判成夜拍
       *
       * 判成夜拍的后果不是多一句话：`nightNegative()` 会往负向里塞「天上没有星／地平线
       * 不要发白」，`cfg` 从 2.5 提到 3.3。用户明明在提示词里写着「雨后的湖边小路」，
       * 系统却按他现在几点在改写这张照片的光线，两下互斥。
       *
       * 而且重拍是他自己写的完整提示词（`override.prompt`），场景自带光线；
       * 这一层再按钟点加补丁，等于不信他写的东西。
       *
       * 2026-11-11 加：上面那条注释「判据和提示词用同一个 daylitAt」在 override 路径下
       * 已经不成立了 —— 提示词被整个换掉，只剩负向还在按 hour 走，正是那种两处不同步。
       */
      const nightShot = shotIsNight({
        repaint: Boolean(override?.prompt),
        lat: city.lat ?? 0,
        month,
        hour,
        day,
        ...(city.lon !== undefined ? { lon: city.lon } : {}),
        ...(city.tz ? { tz: city.tz } : {}),
      });
      const comfyCfg = override?.promptMeta?.cfg !== undefined
        ? override.promptMeta.cfg
        : (nightShot ? NIGHT_CFG : undefined);

      /*
       * 后端在这里解析一次（2026-11-14）。
       *
       * 规则：`imageProtocol` 决定云端还是本地；云端再按 `imagePreset` 补地址/模型/尺寸，
       * **手填的值优先**。尺寸还会按模型的最低像素抬一次 —— 豆包那条门槛
       * （2560×1440 起）比我们的默认尺寸高一倍多，不抬就是必失败。
       *
       * `sizeNote` 只在第一次说一遍：它每次都成立，刷屏没有信息量。
       */
      const shot = backend.protocol === 'comfyui'
        ? await shootComfy({
            api: backend.api,
            key: this.imageKey(),
            workflow: this.cfg.imageWorkflow ?? '',
            promptNode: this.cfg.imagePromptNode ?? '',
            prompt,
            negative: centerResult
              ? (negativeAction === 'clear' ? '' : negative)
              : (override?.prompt && override.negative !== undefined ? override.negative : (this.cfg.comfyNegative ?? '')),
            ...(centerResult && negativeAction === 'clear' ? { clearNegative: true } : {}),
            negativeNode: this.cfg.comfyNegativeNode ?? '',
            ...(this.cfg.imageTimeoutSec > 0 ? { timeoutMs: this.cfg.imageTimeoutSec * 1000 } : {}),
            ...(signal ? { signal } : {}),
            size: backend.size,
            ...(!centerResult && nightShot
              ? { negativeAppend: nightNegative(String(weather?.dayWeather ?? '')) }
              : {}),
            ...(comfyCfg !== undefined ? { cfg: comfyCfg } : {}),
          })
        : await shootPhoto({
            api: backend.api,
            /* 千问那条的路径/请求体/返回都不同，靠这个字段分流（2026-11-23）。 */
            protocol: backend.protocol,
            key: this.imageKey(),
            model: backend.model,
            prompt,
            ...(this.cfg.imageTimeoutSec > 0 ? { timeoutMs: this.cfg.imageTimeoutSec * 1000 } : {}),
            ...(signal ? { signal } : {}),
            size: backend.size,
            ...(refsOn && canSendRefs ? { refs: refPack.urls } : {}),
            ...(centerSource ? { forbidRefDrop: true } : {}),
          });
      if (refsOn && !canSendRefs) {
        this.log?.warn(
          `配了 ${refPack.urls.length} 张参考图，但当前服务端（${backend.model || backend.api}）不吃这套参考图，`
          + '这一张按纯文生图发；参考图目前只对火山方舟的 seedream 系与阿里千问的 qwen-image 系开放。',
        );
      }
      if (shot.refsDropped) {
        this.log?.warn('服务端拒收参考图（image 字段），已去掉重发；这一张不是按参考图生成的。');
      }
      if (shot.usage) {
        this.host?.reportUsage?.(shot.usage, {
          ...(backend.model ? { model: backend.model } : {}),
          label: 'journey:photo',
        });
      }
      if (isStale()) {
        this.log?.info(signal?.aborted
          ? '生图返回时请求已被取消，放弃推送与落盘。'
          : '生图期间相册已清空或触发新请求，放弃推送与落盘。');
        return { ok: false, reason: signal?.aborted ? '生图已取消' : '生图期间相册已清空或变更，结果已丢弃' };
      }
      /*
       * 水印：只可能在云端那条路上出现。
       *
       * 裁的是**底边一条像素**，不是打码也不是模糊 —— 水印是服务商出图后盖上去的
       * 一层，底下本来就没有东西，裁掉不需要推测任何内容。
       * 裁失败（图不是 PNG、结构不认识）会原样返回，照样发出去。
       */
      /*
       * ## 两条用户反馈都落在这里（2026-11-12 晚）
       *
       * ① 「选项选的 crop，图片都没裁过」—— `cropBottom` 只认 PNG。
       *    服务商回 JPEG 时这行静默跳过，用户以为开关坏了。现在会记一句原因。
       * ② 「填 1664x1244，静默变成 1024x1024，白等一轮」—— 服务商不认这个尺寸时
       *    不报错，按自己的默认值出图。请求对、图也对，**只是不是他要的那张**。
       *    量一下，不一致就写日志。
       */
      const wantCrop = shouldCropWatermark(this.cfg.imageWatermark, this.cfg.imageProtocol, this.noWatermarkBackend(backend));
      if (wantCrop && shot.mime !== 'image/png') {
        this.log?.info(
          `水印没裁：这张回来是 ${shot.mime}，裁剪只支持 PNG。`
          + '想裁干净，把服务商的输出格式改成 png；本地 ComfyUI 出的图本来就没有水印。',
        );
      }
      const wantSize = parseSize(this.cfg.imageSize);
      const gotSize = imagePixelSize(shot.bytes);
      if (wantSize && gotSize && (gotSize[0] !== wantSize[0] || gotSize[1] !== wantSize[1])) {
        this.log?.info(
          `尺寸被服务商改了：填的是 ${wantSize[0]}x${wantSize[1]}，`
          + `回来的是 ${gotSize[0]}x${gotSize[1]}。这家大概率只认自己那几档尺寸。`,
        );
      }
      const bytes = wantCrop && shot.mime === 'image/png'
        ? cropBottom(shot.bytes, WATERMARK_CROP_RATIO)
        : shot.bytes;
      // 字节交给宿主：它算哈希、落 data/media/、回一个 log: 句柄。
      const env = await this.push(
        'journey.photo',
        `photo-${dateKey}-${sceneId}`,
        /*
         * **事件正文不带人称**（2026-11-16 读者报告，附了数据）。
         *
         * 这条事件经 `external_event_frame` 投递，而核心 ORIENTATION 把那一区定义成
         * 「别人在说话」。里面写「她」，模型就会把它当第三方：收到「她拍了张照片」，
         * reasoning 里先问一句「谁拍的」，再把自己绕进去 —— 扫 1740 条 reasoning，
         * 事件轮的第三人称比例从 10 月 24 日的 0% 涨到 11-16 的 60%。
         * 说出口的话没被带偏（自称仍是「我」），但对自身经历的错认会累积。
         *
         * 无人称（不是「我」，也不是「她」）：这条通道语义上属于外部来源，
         * 「我」会和「别人在说话」打架，空主语最稳。
         */
        `拍了张照片：${title}。`,
        'debounce',
        [{
          bytes,
          mime: shot.mime,
          name: `${sceneId}-${dateKey}.png`,
          fallbackText: `（一张${title}的照片）`,
        }],
        // 同一天同一个场景再拍一张是**合法操作**（重拍、被他要求再拍），不是重放。
        { dedupe: false },
      );
      pushedEnv = env;
      const handle = env?.blobs?.[0]?.handle;
      /*
       * 两种失败要分开说。「事件压根没发出去」和「发出去了但附件没落库」
       * 是两条不同的排查路径，混成一句「宿主没返回图片句柄」会让人去查错地方
       * —— 2026-11-15 那位就是被这句话带偏的，真正原因是事件被去重吞了。
       */
      if (isStale()) {
        const withdrawn = await withdrawPhoto(env);
        // 撤回可能很慢；等待期间再次复核，旧请求不得借后续分支写回任何状态。
        if (!isStale()) return { ok: false, reason: '照片请求状态已变化，结果已丢弃' };
        this.log?.info(signal?.aborted
          ? `生图推送阶段被取消，放弃归档与写入相册${withdrawalNote(withdrawn)}。`
          : `生图推送期间相册已清空或变更，放弃归档及写回相册${withdrawalNote(withdrawn)}。`);
        const reason = (signal?.aborted ? '生图已取消' : '生图期间相册已清空或变更，结果已丢弃')
          + withdrawalNote(withdrawn);
        recordOwnedFailure(reason);
        return { ok: false, reason };
      }
      if (!handle) {
        const withdrawn = await withdrawPhoto(env);
        if (!isStale()) {
          this.photoOutcome = 'fail';
          this.photoError = `这张没拍成（${title}）：宿主没返回图片句柄${withdrawalNote(withdrawn)}`;
        }
        return {
          ok: false,
          reason: (env ? '宿主没返回图片句柄' : '照片事件没发出去（扩展没挂上宿主）') + withdrawalNote(withdrawn),
        };
      }
      // 云盘用户：再存一份到日记目录下，另一台电脑才看得到这张图。
      // **文件名必须和宿主那边一致** —— 报告里的 `<img src="../media/…">` 是按它拼的。
      this.archiveToJournal('media', handle.replace(/^log:/, ''), bytes);
      /*
       * 提示词跟着记录一起存（2026-11-11）。
       *
       * 原来它只在内存里活一次，拍完就没了 —— 用户看到一张不满意的图，
       * 没法知道"当时是按什么生成的"，也就没法改。存下来之后，相册页才能
       * 把它摊开给他改。老记录没有这一格，前端按空串处理。
       */
      const promptMeta: JourneyPhotoPromptMeta = centerResult
        ? {
            protocolVersion: 1,
            revision: centerResult.revision,
            releaseHash: centerResult.releaseHash,
            engineId: centerResult.engineId,
            mode: 'center',
            source: centerResult.source,
            sceneSnapshot: centerScene!,
            moduleSeed: centerSeed,
            usedModuleIds: centerResult.usedModuleIds,
            positive: prompt,
            negative,
            negativeAction,
            referenceIds: refPick.labels,
            referenceHashes: this.hashRefUrls(refPack.urls),
            backendFingerprint: this.centerBackendFingerprint(backend),
            ...(comfyCfg !== undefined ? { cfg: comfyCfg } : {}),
            warnings: centerResult.warnings,
          }
        : {
            protocolVersion: 1,
            revision: override?.promptMeta?.revision ?? null,
            releaseHash: override?.promptMeta?.releaseHash ?? null,
            engineId: override?.promptMeta?.engineId ?? 'builtin',
            mode: override?.prompt ? 'recorded' : 'builtin',
            source: override?.prompt ? 'recorded' : 'builtin',
            sceneSnapshot: centerScene ?? override?.promptMeta?.sceneSnapshot ?? {},
            moduleSeed: override?.promptMeta?.moduleSeed ?? sceneSeed,
            usedModuleIds: moduleResult?.used ?? [],
            positive: prompt,
            negative,
            negativeAction,
            referenceIds: refPack.names,
            referenceHashes: this.hashRefUrls(refPack.urls),
            backendFingerprint: this.centerBackendFingerprint(backend),
            /* 重拍（recorded）要把当初那组 ComfyUI 参数原样带回来 —— 见 `comfyCfg`。 */
            ...(comfyCfg !== undefined ? { cfg: comfyCfg } : {}),
            warnings: [],
          };
      const oldForGen = override ? this.photos.list().find((p) => p.handle === override.replaceHandle) : undefined;
      const nextGenerations = oldForGen
        ? [
            {
              handle: oldForGen.handle,
              at: oldForGen.at,
              prompt: oldForGen.prompt ?? '',
              ...(oldForGen.refs?.length ? { refs: [...oldForGen.refs] } : {}),
              ...(oldForGen.promptMeta ? { promptMeta: oldForGen.promptMeta } : {}),
            },
            ...(oldForGen.generations ?? []),
          ].slice(0, 20)
        : [];
      const rec: PhotoRecord = {
        handle,
        ...(refsOn && canSendRefs && !shot.refsDropped && refPack.names.length ? { refs: refPack.names } : {}),
        cityId: sceneId,
        cityName: onRoad ? '路上' : city.name,
        dateKey,
        title,
        spot,
        // 真实时刻排序：世界时间在高倍速下会跑到未来，按它排相册会乱。
        at: this.realNow().toISOString(),
        prompt,
        promptMeta,
        ...(nextGenerations.length ? { generations: nextGenerations } : {}),
      };
      // 最后落盘前再核实一次图鉴与取消代次，确保绝不在 clear/abort 后重建 photos.json
      if (isStale()) {
        const withdrawn = await withdrawPhoto(env);
        if (!isStale()) return { ok: false, reason: '照片请求状态已变化，结果已丢弃' };
        const reason = (signal?.aborted ? '生图已取消' : '生图期间相册已清空或变更，结果已丢弃')
          + withdrawalNote(withdrawn);
        recordOwnedFailure(reason);
        return { ok: false, reason };
      }
      // 索引一次性提交：补拍的「删旧 + 加新」不能拆成两个可能只成功一半的写盘。
      // 重拍目标已删除或写盘失败都不回退成新照片；宿主/归档字节可能残留，但绝不伪造索引成功。
      if (override) {
        if (!this.photos.update(override.replaceHandle, rec)) {
          throw new Error('重拍目标已不在相册，未写入新记录；宿主事件与已归档媒体可能残留');
        }
      } else {
        /*
         * 补拍要不要挤掉当天那张 —— 由 `imageKeepAll` 决定（2026-11-20，读者报的）。
         *
         * 老行为（默认）是 `replaceDay`：同城同日只留一条，新拍的顶掉旧的那条记录。
         * 打开开关就一律新增 —— 早上一张、傍晚一张都留在相册里，谁也不挤谁。
         * 旧图本来就还在磁盘上（内容寻址，不删字节），缺的只是那条索引。
         */
        this.photos.add(rec, replace && !moduleCapture && !this.cfg.imageKeepAll ? { dateKey, cityId: sceneId } : undefined);
      }
      photoCommitted = true;
      this.photoOutcome = 'ok';
      this.photoError = null;
      if (castOn && subject !== 'sky' && String(explicitOutfit || '').trim() && !override && !moduleCapture) {
        this.st.currentOutfit = {
          hint: String(explicitOutfit).trim(),
          text: resolvedOutfit.promptText,
          dateKey,
          updatedAt: this.realNow().toISOString(),
        };
        this.persist();
      }
      return {
        ok: true,
        title,
        // 抬头那张把「天上到底有没有星」交给调用方 —— 回执要拿它说实话。
        /*
         * **纬度和时区必须一起传**（2026-11-15）。原来只传了钟点，于是
         * `skyOf` 拿纬度 0、一月去算极昼极夜 —— 而提示词那半边的光
         * 是按太阳高度算的。两套判据并存，回执就敢说「拍到了星空」。
         */
        ...(view === 'sky'
          ? {
              sky: skyOf(hour, weather?.dayWeather ?? '', city.lat, month, city.lon, city.tz,
                !onRoad && (spot ? spotProfile(spot).setting === 'urban' : true), day),
            }
          : {}),
      };
    } catch (e) {
      // 已进入宿主但尚未完成相册提交的事件也必须结算；已投递或撤回失败时保留残留说明。
      const withdrawn = pushedEnv && !photoCommitted ? await withdrawPhoto(pushedEnv) : 'none';
      const why = (e instanceof Error ? e.message : String(e)) + withdrawalNote(withdrawn);
      // 清相册/重拍会让本请求失效，旧请求连指示灯和错误文案也不得覆盖新状态。
      if (!previewing && !isStale()) {
        this.photoOutcome = 'fail';
        this.photoError = `这张没拍成（${title}）：${why}`;
        this.log?.warn(this.photoError);
      }
      return { ok: false, reason: why };
    } finally {
      if (!previewing) this.shooting = false;
    }
  },


  /** 那一座城最近拍的那张照片的句柄。先按景点找，再按城市找。 */
  cityPhotoOf(name: string): string | null {
    const list = this.photos.list();
    const exactSpot = list.filter((p) => p.spot === name);
    const pool = exactSpot.length ? exactSpot
      : list.filter((p) => p.cityName === name);
    if (!pool.length) return null;
    return [...pool].sort((a, b) => b.dateKey.localeCompare(a.dateKey))[0]!.handle;
  },


  /** 句柄 → 那张照片的标题，回执里能说人话。 */
  photoTitleOf(handle: string): string | null {
    return this.photos.list().find((p) => p.handle === handle)?.title ?? null;
  },


  /**
   * 把这个月的照片和日记拼成一份网页。
   *
   * 只重排**已经发生**的东西：照片来自 `PhotoBook`、日记来自 `DiaryStore`，
   * 都是她真的攒下来的。路程不算 —— 没有按月存的行程流水，硬凑一个公里数就是编。
   */
  async writeMonthlyReport(month: string): Promise<{ text: string }> {
    const here = this.cityOrNull(this.st.hereId) ?? this.cityOrNull(this.st.tripHomeId);
    const cur = here ? localMoment(this.worldNow(), here.tz) : null;
    const raw = String(month || '').trim();
    const want = /^\d{4}-\d{2}$/.test(raw)
      ? raw
      : (cur ? cur.dateKey.slice(0, 7) : new Date().toISOString().slice(0, 7));

    const { photos, missing } = this.reportPhotos(want);
    if (missing.length) {
      this.log?.warn(
        `报告有 ${missing.length} 张照片两份都找不到（日记 media 与宿主 media），页面上会是裂图：`
        + `${missing.slice(0, 3).join('、')}${missing.length > 3 ? ' 等' : ''}`,
      );
    }
    const entries = this.diary.month(want)
      .map((e) => ({ dateKey: e.dateKey, cityName: e.cityName, body: e.body }));

    if (!photos.length && !entries.length) {
      return {
        text: `${want} 这个月没有照片，也没有日记 —— 拼不出月报。别编一份，`
          + '就跟他说这个月没攒下东西。',
      };
    }

    /*
     * 封面默认**不出**。
     *
     * 月报改成图片日记那一版之后，主体是她自己拍的那些照片 —— 再让模型照着描述画一遍，
     * 既多花一次接口钱，又多一层「画的和照片对不上」的风险（实测四张里两张的中文是错的）。
     * `makeCovers` 那条线留着，将来真要做「海报封面」时把 `MAKE_COVERS` 打开就有。
     */
    const covers = MAKE_COVERS
      ? await this.makeCovers(want, photos, entries)
      : { posters: [] as (MonthlyPoster & { fileName: string })[], note: '' };

    const html = monthlyReport({
      monthKey: want,
      photos,
      entries,
      nowLine: here ? `写于 ${cur?.dateKey ?? '今天'}，${here.name}` : '',
      posters: covers.posters.map((p) => ({
        dateKey: p.dateKey,
        cityName: p.cityName,
        spot: p.spot,
        line: p.line,
        // 报告在 reports/ 下，封面在 reports/posters/ 下，从报告看过去就是这一层。
        file: `posters/${want}/${p.fileName}`,
      })),
    });
    const dir = join(this.diary.current.dir, 'reports');
    const file = join(dir, `${want}.html`);
    try {
      mkdirSync(dir, { recursive: true });
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, html, 'utf8');
      renameSync(tmp, file);
      /*
       * **报告直接落在日记目录，不再另存一份到 `<dataDir>/reports/`**（2026-11-15）。
       *
       * 同一个 HTML 里的 `../media/` 只在一个目录下是对的：
       *   - 报告在 `<dataDir>/reports/` → `../media/` 指向**宿主媒体库**，
       *     那里跟签到截图、CUA 截图混着，宿主「清空媒体」一点就全没；
       *   - 报告在日记目录 → `../media/` 指向**她自己的照片副本**，宿主碰不到。
       *
       * 原来两份都写，等于同一份报告在两个地方显示两套图，其中一套随时会裂。
       * 现在只有一份，图和报告永远在同一棵树下。日记目录本身就在同步盘里时，
       * 另一台电脑照样翻得到。
       */
    } catch (e) {
      return {
        text: `月报没写成：${e instanceof Error ? e.message : String(e)}。`
          + '跟他说一声，别假装已经写好了。',
      };
    }

    const cities = citiesOfMonth(photos, entries);
    return {
      text: `${monthTitle(want)}的月报写好了：${file}\n`
        + `这个月 ${photos.length} 张照片、${entries.length} 篇日记、${cities.length} 座城`
        + (cities.length ? `（${cities.slice(0, 4).map((c) => c.name).join('、')}）` : '')
        + '。用浏览器打开就能看 —— 图片走的是 ../media/ 相对路径，别把这份文件挪出这个目录。'
        + (covers.note ? `\n${covers.note}` : ''),
    };
  },


  /**
   * 一年的年报。
   *
   * 与月报同一条底线：只重排已有的东西。照片来自相册、日记来自日记本、
   * 城市题图来自她自己写下的「地方」—— 一样都不编。
   */
  writeYearlyReport(year: string): { text: string } {
    const here = this.cityOrNull(this.st.hereId) ?? this.cityOrNull(this.st.tripHomeId);
    const cur = here ? localMoment(this.worldNow(), here.tz) : null;
    const raw = String(year || '').trim();
    const want = /^\d{4}$/.test(raw)
      ? raw
      : (cur ? cur.dateKey.slice(0, 4) : new Date().toISOString().slice(0, 4));

    const { photos, missing } = this.reportPhotos(want);
    if (missing.length) {
      this.log?.warn(
        `报告有 ${missing.length} 张照片两份都找不到（日记 media 与宿主 media），页面上会是裂图：`
        + `${missing.slice(0, 3).join('、')}${missing.length > 3 ? ' 等' : ''}`,
      );
    }
    const entries = [];
    for (let m = 1; m <= 12; m++) {
      const key = `${want}-${String(m).padStart(2, '0')}`;
      for (const e of this.diary.month(key)) {
        entries.push({ dateKey: e.dateKey, cityName: e.cityName, body: e.body });
      }
    }
    if (!photos.length && !entries.length) {
      return {
        text: `${want} 年没有照片也没有日记 —— 年报是空的。跟他说这一年还没攒下东西，别编。`,
      };
    }

    const tastes: YearlyTaste[] = (this.st.taste?.place ?? [])
      .filter((t) => (t.at || '').startsWith(want))
      .map((t) => ({ monthKey: (t.at || '').slice(0, 7), name: t.name, photo: t.photo, note: t.note }));

    const html = yearlyHtml({
      year: want,
      photos,
      entries,
      tastes,
      nowLine: here ? `写于 ${cur?.dateKey ?? '今天'}，${here.name}` : '',
    });
    const dir = join(this.diary.current.dir, 'reports');
    const file = join(dir, `${want}.html`);
    try {
      mkdirSync(dir, { recursive: true });
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, html, 'utf8');
      renameSync(tmp, file);
      // 同上：年报与它引用的 `../media/` 必须在同一个目录树下（2026-11-15）。
    } catch (e) {
      return {
        text: `年报没写成：${e instanceof Error ? e.message : String(e)}。跟他说一声，别假装写好了。`,
      };
    }

    const months = new Set(photos.map((p) => p.dateKey.slice(0, 7))).size;
    return {
      text: `${want} 年的年报写好了：${file}\n`
        + `这一年 ${months} 个月留下东西，${photos.length} 张照片、${entries.length} 篇日记，`
        + `记下的地方 ${tastes.length} 座。用浏览器打开就能看 —— 图走的是 ../media/ 相对路径。`,
    };
  },


  /**
   * 出一个地方一张封面。
   *
   * 三件事值得记：
   *
   * 1. **失败不算事故。** 一张出不来就少一张，正文照写 —— 打印不出来不该把整份月报扣下。
   * 2. **出过的不再出。** 她会因为「再给我看一眼」被叫两遍，同一份月报重复调接口就是白花钱。
   * 3. **文生图，不是图生图。** 接口拿到的是提示词，不是那张照片 —— 所以画出来的景
   *    是「按描述画的这一处」，不是那天的实景。报告里因此叫「封面」，正文里那堆才叫照片。
   */
  async makeCovers(
    month: string,
    photos: readonly MonthlyPhoto[],
    entries: readonly MonthlyEntry[],
  ): Promise<{ posters: (MonthlyPoster & { fileName: string })[]; note: string }> {
    const picks = pickPosters(photos);
    if (!picks.length) return { posters: [], note: '' };

    const problem = this.photoConfigProblem();
    if (problem) {
      return { posters: [], note: `封面没出：${problem} —— 月报里只有真照片那部分。` };
    }

    const dir = join(this.diary.current.dir, 'reports', 'posters', month);
    const posters: (MonthlyPoster & { fileName: string })[] = [];
    let failed = 0;

    for (let i = 0; i < picks.length; i++) {
      const pick = picks[i]!;
      const fileName = `${pick.dateKey}-${String(i + 1).padStart(2, '0')}.png`;
      const abs = join(dir, fileName);
      try {
        if (!existsSync(abs)) {
          mkdirSync(dir, { recursive: true });
          const prompt = posterPrompt({
            cityName: pick.cityName,
            spot: pick.spot,
            title: pick.title,
            dateKey: pick.dateKey,
            monthKey: month,
          });
          /*
           * 海报这一张同样走后端解析（2026-11-14），但尺寸用海报自己的 1024x1536 ——
           * 它不该被「出图尺寸」那一栏改掉。豆包那条路会把它按比例抬到合规像素，
           * 否则海报就成了唯一一张必失败的图。
           */
          const posterBackend = resolveImageBackend(this.cfg, POSTER_SIZE);
          const shot = posterBackend.protocol === 'comfyui'
            ? await shootComfy({
                api: posterBackend.api,
                key: this.imageKey(),
                workflow: this.cfg.imageWorkflow ?? '',
                promptNode: this.cfg.imagePromptNode ?? '',
                prompt,
                negative: this.cfg.comfyNegative ?? '',
                negativeNode: this.cfg.comfyNegativeNode ?? '',
                ...(this.cfg.imageTimeoutSec > 0 ? { timeoutMs: this.cfg.imageTimeoutSec * 1000 } : {}),
                size: posterBackend.size,
              })
            : await shootPhoto({
                api: posterBackend.api,
                protocol: posterBackend.protocol,
                key: this.imageKey(),
                model: posterBackend.model,
                prompt,
                ...(this.cfg.imageTimeoutSec > 0 ? { timeoutMs: this.cfg.imageTimeoutSec * 1000 } : {}),
                size: posterBackend.size,
              });
          const bytes = shouldCropWatermark(this.cfg.imageWatermark, this.cfg.imageProtocol, this.noWatermarkBackend(posterBackend))
            && shot.mime === 'image/png'
            ? cropBottom(shot.bytes, WATERMARK_CROP_RATIO)
            : shot.bytes;
          writeFileSync(abs, bytes);
        }
        // 那句话不给模型画，报告里叠在图上 —— 原话不能被画错。
        posters.push({ ...pick, fileName, line: coverLine(entries, pick.dateKey) });
      } catch (e) {
        failed++;
        this.log?.info(`封面没出来（${pick.cityName}）：${e instanceof Error ? e.message : String(e)}`);
      }
    }

    if (!posters.length) {
      return { posters: [], note: `封面一张都没出（${failed} 次都失败了）—— 正文没受影响。` };
    }
    return {
      posters,
      note: `封面 ${posters.length} 张（一个地方一张）`
        + (failed ? `，另有 ${failed} 张没出成` : '')
        + '。封面是按当天的景排的版式，画面是画的，不是那天的照片。',
    };
  },


  /**
   * 拍照时她「正在做的那件事」。
   *
   * 取当天日程里最后一条已经开始的节点 —— 上午十点半在亚龙湾，
   * 那就是「在亚龙湾坐了香蕉艇…」那一条（如果沙滩上买了项目）。
   * **只认当天的表**；跨天、以及表还没建好时返回空串，让照片退回风景照。
   */
  readLifeActivityNow(): {
    id: string;
    label: string;
    scene?: string | null;
    outfitHint?: string | null;
    props?: string | null;
    visualPrompt?: string | null;
  } | null {
    try {
      const raw = JSON.parse(readFileSync(join(this.opts.dataDir, 'life-public.json'), 'utf8'));
      /*
       * 时间只从 `realNow()` 拿 —— `world*.ts` 里出现 `Date.now()` 会被
       * `test/journey.test.mjs` 那条「时钟只有一个入口」直接判红（2026-11-18 修的）。
       */
      const nowMs = this.realNow().getTime();
      const upd = Date.parse(String(raw?.updatedAt ?? ''));
      if (!Number.isFinite(upd) || Math.abs(nowMs - upd) > 30 * 60_000) return null;
      const a = raw?.activity;
      if (!a || typeof a !== 'object') return null;
      const until = Date.parse(String(a.until ?? ''));
      if (!Number.isFinite(until) || until <= nowMs) return null;
      return {
        id: String(a.id ?? ''),
        label: String(a.label ?? ''),
        scene: typeof a.scene === 'string' ? a.scene : null,
        outfitHint: typeof a.outfitHint === 'string' ? a.outfitHint : null,
        props: typeof a.props === 'string' ? a.props : null,
        visualPrompt: typeof a.visualPrompt === 'string' ? a.visualPrompt : null,
      };
    } catch {
      return null;
    }
  },

  /**
   * 读取模拟鱼生广播的留影策略与冷却（`life-public.json` 的 `imagePolicy`）。
   * 未安装或超过 30 分钟未更新时返回 null，退回旅行扩展默认策略。
   */
  readLifeImagePolicy(): { policy: 'off' | 'milestone' | 'active'; cooldownMin: number } | null {
    try {
      const raw = JSON.parse(readFileSync(join(this.opts.dataDir, 'life-public.json'), 'utf8'));
      const nowMs = this.realNow().getTime();
      const upd = Date.parse(String(raw?.updatedAt ?? ''));
      if (!Number.isFinite(upd) || Math.abs(nowMs - upd) > 30 * 60_000) return null;
      const p = raw?.imagePolicy;
      if (!p || typeof p !== 'object') return null;
      const policy = p.policy === 'off' || p.policy === 'milestone' || p.policy === 'active' ? p.policy : null;
      if (!policy) return null;
      const cd = Number(p.cooldownMin);
      const cooldownMin = Number.isFinite(cd) && cd >= 0 ? Math.min(1440, Math.round(cd)) : 60;
      return { policy, cooldownMin };
    } catch {
      return null;
    }
  },

  /**
   * 读取模拟鱼生广播的当前穿搭（`activity.outfitHint` 或顶层 `outfit` / `outfitHint`）。
   */
  readLifeOutfitNow(): {
    hint: string;
    text: string;
    source: 'manual' | 'work' | 'activity' | 'sleep' | 'default' | 'unknown';
    dateKey: string;
    updatedAt: string;
  } | null {
    try {
      const raw = JSON.parse(readFileSync(join(this.opts.dataDir, 'life-public.json'), 'utf8')) as {
        updatedAt?: unknown;
        outfitHint?: unknown;
        outfit?: { hint?: unknown; text?: unknown; source?: unknown; dateKey?: unknown; updatedAt?: unknown } | null;
        activity?: { kind?: unknown; outfitHint?: unknown; until?: unknown } | null;
      };
      if (!raw || typeof raw !== 'object') return null;
      const nowMs = this.realNow().getTime();
      const updMs = typeof raw.updatedAt === 'string' ? Date.parse(raw.updatedAt) : NaN;
      if (!Number.isFinite(updMs) || Math.abs(nowMs - updMs) > 30 * 60_000) return null;
      const a = raw.activity;
      if (a && typeof a === 'object' && typeof a.outfitHint === 'string' && a.outfitHint.trim() && a.outfitHint.trim() !== '当前穿着') {
        const untilMs = typeof a.until === 'string' ? Date.parse(a.until) : NaN;
        if (!Number.isFinite(untilMs) || untilMs > nowMs) {
          const hint = a.outfitHint.trim();
          return {
            hint,
            text: hint,
            source: a.kind === 'work' ? 'work' : 'activity',
            dateKey: typeof raw.outfit?.dateKey === 'string' ? raw.outfit.dateKey : '',
            updatedAt: raw.updatedAt as string,
          };
        }
      }
      const o = raw.outfit;
      if (o && typeof o === 'object' && typeof o.hint === 'string' && o.hint.trim()) {
        const src = o.source === 'manual' || o.source === 'work' || o.source === 'activity' || o.source === 'sleep' || o.source === 'default'
          ? o.source
          : 'unknown';
        return {
          hint: o.hint.trim(),
          text: typeof o.text === 'string' && o.text.trim() ? o.text.trim() : o.hint.trim(),
          source: src,
          dateKey: typeof o.dateKey === 'string' ? o.dateKey : '',
          updatedAt: typeof o.updatedAt === 'string' && Number.isFinite(Date.parse(o.updatedAt))
            ? o.updatedAt
            : (raw.updatedAt as string),
        };
      }
      if (typeof raw.outfitHint === 'string' && raw.outfitHint.trim()) {
        const hint = raw.outfitHint.trim();
        return {
          hint,
          text: hint,
          source: 'unknown',
          dateKey: '',
          updatedAt: raw.updatedAt as string,
        };
      }
      return null;
    } catch {
      return null;
    }
  },

  formatOutfitWithLibrary(rawHint: string): string {
    const clean = String(rawHint || '').trim();
    if (!clean) return '';
    try {
      const pack = this.libraryPack();
      if (!pack) return clean;
      const outs = matchOutfitEntries(loadLibraryCategory(pack.root, 'outfits'), [clean]);
      if (outs.length > 0) {
        const pieces = outs.map((o) => (o.appearance ? `${o.name}（${o.appearance}）` : o.name));
        for (const extra of unmatchedOutfitParts(clean, outs)) {
          if (!pieces.includes(extra)) pieces.push(extra);
        }
        return pieces.join('＋');
      }
    } catch {
      // ignore
    }
    return clean;
  },

  resolvePhotoOutfit(opts: {
    explicitOutfit?: string;
    dateKey: string;
    doing?: string;
    castHint?: string;
    clothingHint?: string;
    /** 显式镜头方向（主会话自写 prompt / focus / describe / center direction）：跳过风格标签软参考。 */
    direction?: string;
  }): { hint: string; promptText: string; source: 'explicit' | 'manual' | 'life' | 'fallback'; styleTag?: string } {
    const explicit = String(opts.explicitOutfit ?? '').trim();
    if (explicit) {
      return { hint: explicit, promptText: this.formatOutfitWithLibrary(explicit), source: 'explicit' };
    }
    const lifeOut = this.readLifeOutfitNow();
    const isHomeOnly = Boolean(
      lifeOut && (
        lifeOut.source === 'default'
        || lifeOut.source === 'sleep'
        || /^(?:日常家居便服|居家服|舒适居家服|居家便装|睡衣|浴袍(?:或.*)?)$/.test(lifeOut.hint)
      ),
    );
    const usableLife = lifeOut
      && !(this.st?.phase !== 'home' && isHomeOnly)
      && !(lifeOut.dateKey && lifeOut.dateKey !== opts.dateKey)
      ? lifeOut
      : null;
    const localCur = this.st?.currentOutfit?.dateKey === opts.dateKey && this.st.currentOutfit.hint.trim()
      ? this.st.currentOutfit
      : null;

    if (usableLife && (usableLife.source === 'work' || usableLife.source === 'activity')) {
      return {
        hint: usableLife.hint,
        promptText: this.formatOutfitWithLibrary(usableLife.hint),
        source: 'life',
      };
    }
    if (localCur && usableLife) {
      if (usableLife.source === 'manual') {
        const localTs = Date.parse(localCur.updatedAt);
        const lifeTs = Date.parse(usableLife.updatedAt);
        if (Number.isFinite(lifeTs) && (!Number.isFinite(localTs) || lifeTs > localTs)) {
          return { hint: usableLife.hint, promptText: this.formatOutfitWithLibrary(usableLife.hint), source: 'life' };
        }
      }
      return { hint: localCur.hint, promptText: this.formatOutfitWithLibrary(localCur.hint), source: 'manual' };
    }
    if (localCur) {
      return { hint: localCur.hint, promptText: this.formatOutfitWithLibrary(localCur.hint), source: 'manual' };
    }
    if (usableLife) {
      return { hint: usableLife.hint, promptText: this.formatOutfitWithLibrary(usableLife.hint), source: 'life' };
    }
    const fb = String(opts.clothingHint ?? '').trim() || '出门便装';
    /*
     * 单 38：仅在彻底 fallback（无显式/手动/活跃生活穿搭）且没有显式 direction 时，
     * 温和参考 Life 广播的 outfit 风格标签；空/缺失/坏标签时 promptText 与旧版逐字一致。
     */
    if (!String(opts.direction ?? '').trim()) {
      let rawTags: readonly string[] = [];
      try {
        rawTags = typeof this.readLifeStyleTags === 'function'
          ? this.readLifeStyleTags()
          : readLifeStyleTags(this.opts.dataDir);
      } catch {
        rawTags = [];
      }
      const outfitTag = tagsOfAxis(rawTags, 'outfit')[0];
      const styleNote = outfitTag ? outfitStyleHint(outfitTag) : '';
      if (outfitTag && styleNote) {
        return {
          hint: '',
          promptText: `${fb}；风格软参考：${styleNote}`,
          source: 'fallback',
          styleTag: outfitTag,
        };
      }
    }
    return { hint: '', promptText: fb, source: 'fallback' };
  },

  /**
   * 从共享图鉴库（优先读取 `life-public.json` 暴露的 `libraryDir`，否则回退 `<dataDir>/image-library/`）
   * 按名称/别名匹配角色、服饰与场景的视觉锚点（最多 90 字），缺失时返回空串。
   */
  readLifeLibraryHint(
    subject: PhotoSubject,
    castOn: boolean,
    spot = '',
    castHint = '',
    doing = '',
    skipCharacter = false,
    skipOutfit = false,
    explicitOutfit?: string,
  ): string {
    if (subject === 'sky') return '';
    try {
      const pack = this.libraryPack();
      if (!pack) return '';
      const outfitSeed = explicitOutfit !== undefined ? String(explicitOutfit).trim() : pack.outfitHint;
      const parts: string[] = [];
      if (castOn && !skipCharacter) {
        const ch = matchLibraryEntry(
          loadLibraryCategory(pack.root, 'characters'),
          [castHint, this.opts.botName ?? ''],
          true,
        );
        if (ch) parts.push(ch.appearance);
      }
      if (castOn && !skipOutfit && !(explicitOutfit !== undefined && !outfitSeed)) {
        const outs = matchOutfitEntries(
          loadLibraryCategory(pack.root, 'outfits'),
          [outfitSeed, doing, castHint],
        );
        for (const out of outs) {
          if (out.appearance && !parts.includes(out.appearance)) parts.push(out.appearance);
        }
        if (outfitSeed) {
          for (const extra of unmatchedOutfitParts(outfitSeed, outs)) {
            if (!parts.includes(extra)) parts.push(extra);
          }
        }
      }
      if (spot) {
        const sc = matchLibraryEntry(loadLibraryCategory(pack.root, 'scenes'), [spot], false);
        if (sc && !parts.includes(sc.appearance)) parts.push(sc.appearance);
      }
      const combined = parts.filter(Boolean).join('，');
      if (!combined) return '';
      // 整数码点权重截断（单 9）：200 单位 = 4000 权，英文外观长句按完整词收口、不砍半词。
      return clipPromptByWeight(combined, 200);
    } catch {
      return '';
    }
  },

  /**
   * 图鉴库定位：优先 `life-public.json` 暴露的绝对路径（跨盘、跨设备都能对上），
   * 否则回退本扩展 dataDir 下的 `image-library`。顺手带出 `activity.outfitHint` 或顶层 `outfit`。
   */
  libraryPack(): { root: string; outfitHint: string } | null {
    let root = join(this.opts.dataDir, 'image-library');
    let outfitHint = '';
    const pubFile = join(this.opts.dataDir, 'life-public.json');
    if (existsSync(pubFile)) {
      try {
        const pub = JSON.parse(readFileSync(pubFile, 'utf8')) as {
          updatedAt?: unknown;
          libraryDir?: unknown;
          outfitHint?: unknown;
          outfit?: { hint?: unknown; source?: unknown; dateKey?: unknown } | null;
          activity?: { outfitHint?: unknown; until?: unknown } | null;
        };
        if (typeof pub.libraryDir === 'string' && pub.libraryDir.trim()) root = pub.libraryDir.trim();
        const nowMs = this.realNow().getTime();
        const hasUpd = pub.updatedAt !== undefined;
        const updMs = typeof pub.updatedAt === 'string' && pub.updatedAt.trim() ? Date.parse(pub.updatedAt) : NaN;
        const staleUpd = hasUpd && (!Number.isFinite(updMs) || Math.abs(nowMs - updMs) > 30 * 60_000);
        const curCity = this.st ? (this.cityOrNull(this.st.hereId) ?? CITIES[0]) : CITIES[0];
        const todayKey = localMoment(this.realNow(), curCity?.tz || 'Asia/Shanghai').dateKey;
        const pubDateKey = typeof pub.outfit?.dateKey === 'string' ? pub.outfit.dateKey.trim() : '';
        const dateMismatch = Boolean(pubDateKey && pubDateKey !== todayKey);
        if (!staleUpd) {
          const untilMs = typeof pub.activity?.until === 'string' ? Date.parse(pub.activity.until) : NaN;
          const actOut = (!Number.isFinite(untilMs) || untilMs > nowMs) && typeof pub.activity?.outfitHint === 'string'
            ? pub.activity.outfitHint.trim()
            : '';
          if (actOut && actOut !== '当前穿着' && !dateMismatch) {
            outfitHint = actOut;
          } else if (!dateMismatch) {
            const topOut = typeof pub.outfit?.hint === 'string'
              ? pub.outfit.hint.trim()
              : (typeof pub.outfitHint === 'string' ? pub.outfitHint.trim() : '');
            const isHomeOnly = pub.outfit?.source === 'default'
              || pub.outfit?.source === 'sleep'
              || /^(?:日常家居便服|居家服|舒适居家服|居家便装|睡衣|浴袍(?:或.*)?)$/.test(topOut);
            if (topOut && !(this.st?.phase !== 'home' && isHomeOnly)) {
              outfitHint = topOut;
            }
          }
        }
      } catch {
        // 破损快照：回退默认目录，不因为一个 JSON 坏了就不拍照
      }
    }
    if (!existsSync(root)) return null;
    return { root, outfitHint };
  },

  /**
   * 收集参考图**路径**（还没读字节）。
   *
   * 来源分两处，图鉴为主、手填为补充：
   *   1. 图鉴库命中的 `characters / outfits / scenes` 条目里的 `ref-*.png`；
   *   2. 配置 `imageRefs` 里手填的路径（每行一个）。
   *
   * 为什么不让用户手填为主：手填的是本机绝对路径，换台设备就断；而图鉴库
   * 本来就跟着 `libraryDir` 走（可以指到同步盘）。手填只留给没装模拟鱼生的人。
   */
  collectRefPaths(
    subject: PhotoSubject,
    castOn: boolean,
    spot: string,
    castHint: string,
    doing: string,
    facialRefsOnly = false,
    /** center 模式：由发布规则的 referencePolicy 决定取哪几类素材。 */
    policy?: CenterReferencePolicy,
    explicitOutfit?: string,
  ): { paths: string[]; labels: string[]; dropped: string[]; hasPersonRef: boolean } {
    const out: { paths: string[]; labels: string[]; dropped: string[]; hasPersonRef: boolean } = {
      paths: [], labels: [], dropped: [], hasPersonRef: false,
    };
    if (!this.cfg.imageUseRefs) return out;
    // 抬头拍天：带人物参考图只会让模型往天上塞人。
    if (subject === 'sky') return out;
    const allowCharacter = !policy || policy.character !== 'none';
    const allowOutfit = !policy || policy.outfit === 'auto';
    const allowScene = !policy || policy.scene === 'auto';
    const maxImages = policy
      ? Math.max(0, Math.min(REF_MAX_COUNT, Math.round(policy.maxImages)))
      : 4;
    if (maxImages === 0) return out;

    const addEntry = (root: string, cat: string, entry: LibEntry | null, max: number): number => {
      if (!entry) return 0;
      let n = 0;
      for (const img of entry.images) {
        if (n >= max) break;
        if (!/^ref-.*\.(png|jpe?g|webp)$/i.test(img)) continue;
        const fp = join(root, cat, entry.id, img);
        if (out.paths.includes(fp)) continue;
        out.paths.push(fp);
        out.labels.push(img);
        n += 1;
      }
      return n;
    };

    try {
      const pack = this.libraryPack();
      if (pack) {
        // face-only 仅取 1 张人物正面/面部照；full 最多 2 张补侧面/全身。
        const maxCharImgs = policy?.character === 'face-only' ? 1 : 2;
        const charAdded = addEntry(pack.root, 'characters', castOn && allowCharacter ? matchLibraryEntry(
          loadLibraryCategory(pack.root, 'characters'), [castHint, this.opts.botName ?? ''], true,
        ) : null, maxCharImgs);
        let outfitAdded = 0;
        if (castOn && allowCharacter && allowOutfit && !facialRefsOnly) {
          const outfitSeed = explicitOutfit !== undefined ? String(explicitOutfit).trim() : pack.outfitHint;
          const matchedOutfits = (explicitOutfit !== undefined && !outfitSeed)
            ? []
            : matchOutfitEntries(
                loadLibraryCategory(pack.root, 'outfits'),
                [outfitSeed, doing, castHint],
              );
          for (const mo of matchedOutfits) {
            outfitAdded += addEntry(pack.root, 'outfits', mo, 1);
          }
        }
        if (charAdded > 0 || outfitAdded > 0) out.hasPersonRef = true;
        if (allowScene) {
          addEntry(pack.root, 'scenes', matchLibraryEntry(
            loadLibraryCategory(pack.root, 'scenes'), [spot], false,
          ), 1);
        }
      }
    } catch {
      // 图鉴读坏了不影响拍照：当没有参考图
    }

    /*
     * 手填补充。
     *
     * ## 手填也要过「这张有没有她」那道闸（2026-11-20，读者报的）
     *
     * 图鉴那一段对 `characters / outfits` 判了 `castOn`，手填这一段**没判** ——
     * 于是同一份配置下，空镜（这一张不该有她）照样把人物参考图发出去：
     * 模型一边看到一张脸、一边被告知「画面里没有人物」，表现是「有时画她有时不画」，
     * 而多张参考图还会把同一个人复制成两个、露出两条尾巴。
     *
     * 手填的路径没法按目录分类（它就是一行一行的绝对路径），所以**默认与图鉴同一条闸**：
     * 这张有她才发。想让某个文件在任何一张都带上（比如一张画风参考），
     * 行首加一个 `*` 就行 —— 那是显式声明，不是猜。
     */
    for (const line of String(this.cfg.imageRefs ?? '').split(/\r?\n/)) {
      const marked = line.trim();
      if (!marked) continue;
      const always = marked.startsWith('*');
      const raw = always ? marked.slice(1).trim() : marked;
      if (!raw) continue;
      if (!castOn && !always) continue;
      const fp = raw.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(raw) ? raw : resolve(this.opts.dataDir, raw);
      if (out.paths.includes(fp)) continue;
      out.paths.push(fp);
      out.labels.push(fp);
      if (!always) out.hasPersonRef = true;
    }
    if (out.paths.length > maxImages) {
      out.paths = out.paths.slice(0, maxImages);
      out.labels = out.labels.slice(0, maxImages);
    }
    return out;
  },

  /**
   * 「这一张里出不出现她」—— 全仓唯一一处判据。
   *
   * 播种用 `dateKey + 场景`，不是 `Math.random()`：同一张重拍必须给出同样结果，
   * 否则用户看到的是「刚才那张有她，再拍一次没了」—— 那不像照片，像抽卡。
   *
   * 原来这条规则在四处各写一遍（自动补拍、面板预览、拍照主链、只读预览），
   * 加 `imageCastChance` 那次就漏改过一处，于是「面板说有人、实际拍出来没人」。
   */
  castDecidedFor(dateKey: string, sceneId: string, configured = Boolean(this.cfg.imageCast)): boolean {
    if (!configured) return false;
    return seededRandom(`${dateKey}:${sceneId}:cast`)() <= this.cfg.imageCastChance;
  },

  imagePromptSource(): 'builtin' | 'center' {
    return this.cfg.imagePromptSource === 'center' ? 'center' : 'builtin';
  },

  /** 后端能力：以实际运输为准。ComfyUI 静态探测独立负向节点；云端按实际支持情况上报上限。 */
  imagePromptCenterCaps(backend: ReturnType<typeof resolveImageBackend>): CenterBackendCaps {
    const comfy = backend.protocol === 'comfyui';
    if (comfy) {
      const probe = probeComfyNegative(this.cfg.imageWorkflow ?? '', this.cfg.imagePromptNode ?? '', this.cfg.comfyNegativeNode ?? '');
      return {
        protocol: backend.protocol,
        preset: String(this.cfg.imagePreset ?? '').trim(),
        model: String(backend.model ?? '').trim(),
        negative: probe.ok,
        features: probe.ok ? ['negative'] : [],
        maxRefs: 0,
      };
    }
    const refsEnabled = Boolean(this.cfg.imageUseRefs) && this.refsAllowedBackend(backend);
    const maxRefs = !refsEnabled
      ? 0
      : /^qwen/i.test(backend.protocol)
        ? 3
        : /^gemini/i.test(backend.protocol)
          ? 6
          : photoMethods.openaiImageBackend.call(this, backend)
            ? 4
            : REF_MAX_COUNT;
    return {
      protocol: backend.protocol,
      preset: String(this.cfg.imagePreset ?? '').trim(),
      model: String(backend.model ?? '').trim(),
      negative: false,
      features: refsEnabled ? ['reference.character', 'reference.outfit', 'reference.scene'] : [],
      maxRefs: Math.min(REF_MAX_COUNT, maxRefs),
    };
  },

  /** 发布策略 × 后端实际上限：预览与执行共用这一份。 */
  effectiveCenterPolicy(policy: CenterReferencePolicy | null, caps: CenterBackendCaps): CenterReferencePolicy | null {
    if (!policy) return null;
    const cap = Number(caps.maxRefs ?? REF_MAX_COUNT);
    return { ...policy, maxImages: Math.max(0, Math.min(policy.maxImages, Number.isFinite(cap) ? cap : REF_MAX_COUNT)) };
  },

  buildCenterPhotoScene(opts: {
    city: City; dateKey: string; hour: number; spot: string; onRoad: boolean; mode: string;
    subject: string; facts: any; doingNow: string; season: string; direction: string; month?: number; day?: number; outfit?: string;
    hasExplicitPrompt?: boolean; cleanAuthoredTitle?: string;
  }): Record<string, unknown> {
    const { city, dateKey, hour, spot, onRoad, mode, subject, facts, doingNow, season } = opts;
    const month = opts.month ?? (Number(dateKey.slice(5, 7)) || 1);
    const day = opts.day ?? (Number(dateKey.slice(8, 10)) || 1);
    /*
     * journey 单 3：显式 prompt 是「她口头指定的新地点/画面」，绝不能让原行程的酒店房间或旧景点
     * 从 place / activity / mood 三处渗进去，否则请求体里地点与动作自相矛盾。没有显式 prompt 时
     * 100% 保持原实景与 21:00–07:00 住处规则。
     */
    const hasExplicitPrompt = Boolean(opts.hasExplicitPrompt);
    const cleanAuthoredTitle = String(opts.cleanAuthoredTitle ?? '').trim();
    const neutralPlace = cleanAuthoredTitle && !/酒店|房间|住处|宾馆|旅馆|民宿|客栈/i.test(cleanAuthoredTitle)
      ? `${city.name}·${cleanAuthoredTitle}`
      : city.name;
    return {
      city: city.name,
      place: hasExplicitPrompt
        ? neutralPlace
        : (facts.placeLabel || (onRoad ? '路上' : spot) || city.name),
      weather: [facts.weatherText, facts.tempC === null || facts.tempC === undefined ? '' : `${facts.tempC}°C`]
        .filter(Boolean).join(', '),
      season,
      activity: hasExplicitPrompt
        ? (cleanAuthoredTitle || '按画面描述自由取景')
        : (doingNow.trim() || (onRoad ? '旅途乘车观景' : (cleanAuthoredTitle
          || (hour >= 21 || hour < 7 ? '夜间歇息小坐' : '在城里闲逛取材')))),
      mood: hasExplicitPrompt
        ? facts.phaseLabel
        : ((this.st?.phase === 'home' ? this.readLifeActivityNow()?.scene : '') || facts.phaseLabel),
      date: dateKey,
      time: `${Math.floor(hour)}:00 (${facts.phaseLabel})`,
      subject,
      outfit: String(opts.outfit ?? facts.outfit ?? ''),
      timePhase: this.centerTimePhase(hour, city, month, day),
      shotDirection: opts.direction,
      mode,
      capturedAt: this.realNow().toISOString(),
      ...(city.tz ? { timezone: city.tz } : {}),
    };
  },

  /**
   * IPC/1 的 `timePhase`：有城市与日期时与提示词太阳高度同源（避免高纬/经度时差导致的误判），无城市信息回退 clock.ts。
   */
  centerTimePhase(hour: number, city?: City, month?: number, day?: number): 'day' | 'night' | 'dawn' | 'dusk' | 'unknown' {
    if (!Number.isFinite(hour)) return 'unknown';
    if (city && month !== undefined) {
      const altNow = sunAltitude(city.lat ?? 0, month, hour, city.lon, city.tz, day);
      const sp = sunPhase(altNow);
      if (sp === 'noon' || sp === 'day' || sp === 'slant' || sp === 'low') return 'day';
      if (sp === 'twilight' || sp === 'night') return 'night';
      const altNext = sunAltitude(city.lat ?? 0, month, hour + 0.5, city.lon, city.tz, day);
      return altNext > altNow ? 'dawn' : 'dusk';
    }
    const part = dayPartOf(((hour % 24) + 24) % 24);
    if (part === 'dawn') return 'dawn';
    if (part === 'evening') return 'dusk';
    if (part === 'late' || part === 'night') return 'night';
    return 'day';
  },

  /** 后端指纹：覆盖会影响出图的执行参数，不含密钥。 */
  centerBackendFingerprint(backend: ReturnType<typeof resolveImageBackend>): string {
    const comfy = backend.protocol === 'comfyui';
    return createHash('sha256').update(JSON.stringify({
      protocol: backend.protocol,
      api: backend.api,
      model: backend.model,
      size: backend.size,
      useRefs: Boolean(this.cfg.imageUseRefs),
      watermark: String(this.cfg.imageWatermark || 'auto'),
      workflow: comfy ? this.cfg.imageWorkflow : undefined,
      promptNode: comfy ? this.cfg.imagePromptNode : undefined,
      negativeNode: comfy ? this.cfg.comfyNegativeNode : undefined,
    })).digest('hex').slice(0, 16);
  },

  /** 参考图内容哈希（按实际发送的 data URL），供 promptMeta 审计。 */
  hashRefUrls(urls: readonly string[]): string[] {
    return urls.map((u) => createHash('sha256').update(u).digest('hex').slice(0, 16));
  },

  /**
   * IPC/1 能力发现（`imagePromptCapabilities`）。
   */
  centerCapabilitiesPayload(): Record<string, unknown> {
    const backend = resolveImageBackend(this.cfg);
    const caps = this.imagePromptCenterCaps(backend);
    const mode = this.imagePromptSource();
    const activeState = mode === 'center' ? 'supported' : 'builtin';
    return {
      ok: true,
      ...this.imagePromptCenter.capabilities({
        mode,
        backendCaps: caps,
        backendFingerprint: this.centerBackendFingerprint(backend),
        coverage: {
          tool: activeState,
          ui: activeState,
          auto: activeState,
          currentRepaint: activeState,
          recordedRetry: activeState,
          cover: 'unavailable',
        },
        supportedPurposes: ['photo'],
      }),
    };
  },

  /**
   * IPC/1 只读预览（`imagePromptPreview`）。
   */
  centerPromptPreview(raw?: Record<string, unknown>): Record<string, unknown> {
    if (raw?.protocolVersion !== undefined && raw.protocolVersion !== 1) {
      return {
        ok: false,
        error: { code: 'UNSUPPORTED_PROTOCOL', message: `不支持的协议版本：${String(raw.protocolVersion)}` },
      };
    }
    const purpose = raw?.purpose !== undefined ? String(raw.purpose) : 'photo';
    if (purpose !== 'photo') {
      return {
        ok: false,
        error: { code: 'PROFILE_NOT_FOUND', message: `环游世界不支持用途：${purpose}` },
      };
    }
    const backend = resolveImageBackend(this.cfg);
    const caps = this.imagePromptCenterCaps(backend);
    const mode = raw?.mode === 'recorded' ? 'recorded' : 'current';
    if (mode === 'recorded') {
      const wantId = String(raw?.photoId ?? raw?.handle ?? '').trim();
      const old = wantId
        ? this.photos.list().find((p) => p.handle === wantId || p.handle.replace(/^[a-z]+:/i, '') === wantId)
        : undefined;
      if (!old) {
        return { ok: false, error: { code: 'SCENE_REQUIRED', message: '未找到指定历史照片（photoId 无效）' } };
      }
      const meta = old.promptMeta;
      const sceneSnapshot = meta?.sceneSnapshot && Object.keys(meta.sceneSnapshot).length
        ? meta.sceneSnapshot
        : { city: old.cityName, place: old.spot || old.cityName, date: old.dateKey };
      return {
        ok: true,
        positive: old.prompt ?? '',
        negative: meta?.negative ?? '',
        negativeAction: meta?.negativeAction ?? (meta?.negative ? 'replace' : 'unsupported'),
        directorBrief: '',
        usedModuleIds: meta?.usedModuleIds ?? [],
        referenceSummary: (old.refs ?? []).join('、'),
        referencePolicy: null,
        backendFingerprint: meta?.backendFingerprint ?? this.centerBackendFingerprint(backend),
        sceneSnapshot,
        sceneOrigin: 'recorded',
        source: 'recorded',
        revision: meta?.revision ?? null,
        releaseHash: meta?.releaseHash ?? null,
        engineId: meta?.engineId ?? 'builtin',
        warnings: meta?.warnings ?? [],
        previewToken: null,
        expiresAt: null,
        cast: (old.refs?.length ?? 0) > 0,
      };
    }
    const scene = this.photoSceneNow();
    if (!scene.ok) {
      return { ok: false, error: { code: 'NO_SCENE', message: scene.reason } };
    }
    const source = this.imagePromptSource();
    const hasDraft = raw?.draftDocument !== undefined;
    const lockedSnap = !hasDraft
      ? this.imagePromptCenter.loadSnapshot(source, { allowBuiltinRead: true })
      : null;
    const resolvedPolicy = hasDraft
      ? this.imagePromptCenter.resolveProfileFromDocument(raw.draftDocument, caps, 'photo')
      : (lockedSnap?.ok ? this.imagePromptCenter.resolveReferencePolicy(caps, 'photo', lockedSnap) : null);
    const policy = this.effectiveCenterPolicy(resolvedPolicy, caps);
    const sceneId = scene.onRoad ? 'road' : scene.city.id;
    const weather = this.weatherForCity(scene.city.id, scene.dateKey);
    const doing = this.photoDoingNow(scene.city, scene.hour);
    const subjRaw = String(raw?.subject ?? 'ground');
    const subject: PhotoSubject = subjRaw === 'food' || subjRaw === 'sky' ? subjRaw : 'ground';
    const explicitCast = typeof raw?.cast === 'boolean' ? raw.cast : null;
    const castConfigured = hasDraft || source === 'center'
      ? (policy ? policy.character !== 'none' : true)
      : Boolean(this.cfg.imageCast);
    const castOn = explicitCast ?? this.castDecidedFor(scene.dateKey, sceneId, castConfigured);
    const canSendRefs = backend.protocol !== 'comfyui' && this.refsAllowedBackend(backend);
    const month = Number(scene.dateKey.slice(5, 7)) || 1;
    const day = Number(scene.dateKey.slice(8, 10)) || 1;
    const daylitPrev = daylitAt(scene.city.lat ?? 0, month, ((scene.hour % 24) + 24) % 24, scene.city.lon, scene.city.tz, day);
    const tempPrevRaw = weather ? (daylitPrev ? weather.dayTemp : weather.nightTemp) : null;
    const tempPrev = typeof tempPrevRaw === 'number' && Number.isFinite(tempPrevRaw) ? tempPrevRaw : null;
    const spotCleanPrev = scene.onRoad ? '' : scene.spot;
    const indoorPrev = Boolean(spotCleanPrev) && !scene.onRoad && subject === 'ground'
      && !spotLook(scene.city.id, spotCleanPrev) && spotProfile(spotCleanPrev).indoor;
    const clothingHintPrev = indoorPrev ? '' : clothingForTemp(tempPrev);
    const explicitOutfitPrev = typeof raw?.outfit === 'string' ? raw.outfit : '';
    const resolvedOutfitPrev = typeof this.resolvePhotoOutfit === 'function'
      ? this.resolvePhotoOutfit({
          explicitOutfit: explicitOutfitPrev,
          dateKey: scene.dateKey,
          doing,
          castHint: String(this.cfg.imageCast ?? ''),
          clothingHint: clothingHintPrev,
          direction: String(raw?.direction ?? ''),
        })
      : { hint: explicitOutfitPrev.trim(), promptText: explicitOutfitPrev.trim() || clothingHintPrev || '出门便装', source: explicitOutfitPrev.trim() ? 'explicit' : 'fallback' };
    const refPick = this.cfg.imageUseRefs
      ? this.collectRefPaths(
        subject, castOn, scene.onRoad ? '' : scene.spot, String(this.cfg.imageCast ?? ''),
        doing, false, policy ?? undefined, resolvedOutfitPrev.hint,
      )
      : { paths: [] as string[], labels: [] as string[], dropped: [] as string[], hasPersonRef: false };
    const refPack = this.loadRefDataUrls(refPick.paths);
    const personRefActive = refPack.urls.length > 0 && canSendRefs && refPick.hasPersonRef;
    const libHint = typeof this.readLifeLibraryHint === 'function'
      ? this.readLifeLibraryHint(
        subject, castOn, scene.onRoad ? '' : scene.spot,
        castOn ? this.cfg.imageCast : '', doing, personRefActive, false, resolvedOutfitPrev.hint,
      )
      : '';
    const classicOutfitPrev = castOn && (resolvedOutfitPrev.source !== 'fallback' || Boolean((resolvedOutfitPrev as { styleTag?: string }).styleTag))
      ? resolvedOutfitPrev.promptText
      : '';
    const facts = this.buildSceneFacts({
      city: scene.city,
      hour: scene.hour,
      dateKey: scene.dateKey,
      spot: scene.spot,
      weather,
      onRoad: scene.onRoad,
      mode: scene.mode,
      view: subject === 'sky' ? 'sky' : 'ground',
      subject,
      doing,
      castOn,
      personRefActive,
      libraryHint: libHint,
      ...(classicOutfitPrev ? { outfit: classicOutfitPrev } : {}),
      style: this.cfg.imageStyle,
    });
    const season = seasonTagOf(month, scene.city.lat);
    const direction = String(raw?.direction ?? '').trim();
    const snapshot = this.buildCenterPhotoScene({
      city: scene.city, dateKey: scene.dateKey, hour: scene.hour, spot: scene.spot,
      onRoad: scene.onRoad, mode: scene.mode, subject, facts, doingNow: doing, season, direction, month, day,
      outfit: castOn ? resolvedOutfitPrev.promptText : '',
    });
    const seed = `${scene.dateKey}:${sceneId}:${scene.spot}:${subject}:${Math.floor(scene.hour)}`;
    const preview = this.imagePromptCenter.preview({
      scene: snapshot,
      cast: castOn,
      moduleSeed: seed,
      referenceFacts: {
        notes: libHint,
        hasFaceRef: personRefActive,
        ids: refPick.labels,
        hashes: this.hashRefUrls(refPack.urls),
      },
      backendCaps: caps,
      shotDirection: direction,
      ...(hasDraft ? { draftDocument: raw.draftDocument } : {}),
    }, source, {
      backendFingerprint: this.centerBackendFingerprint(backend),
      sceneOrigin: 'live',
      referenceSummary: refPick.labels.join('、'),
      protocolVersion: raw?.protocolVersion,
      ...(lockedSnap ? { snapshot: lockedSnap } : {}),
    });
    return { ...preview, cast: castOn, sceneSnapshot: snapshot };
  },

  /**
   * 把路径读成 data URI。读不到、解不出图片都**跳过并记账**，绝不抛错。
   *
   * 图片文件大小无限制：单张多大、合计多大都不因字节数丢弃；PNG 先按长边 1600
   * 可选缩放，JPEG/WebP 不重编码，原样完整进入 data URI。只有张数上限与合法
   * 图片格式校验仍然生效。
   */
  loadRefDataUrls(paths: readonly string[]): { urls: string[]; names: string[]; dropped: string[] } {
    const urls: string[] = [];
    const names: string[] = [];
    const dropped: string[] = [];
    for (const fp of paths) {
      if (urls.length >= REF_MAX_COUNT) { dropped.push(fp); continue; }
      try {
        let bytes = new Uint8Array(readFileSync(fp));
        const mime = sniffImage(bytes);
        if (!mime) { dropped.push(fp); continue; }
        if (mime === 'image/png') bytes = scalePng(bytes, REF_MAX_EDGE);
        urls.push(`data:${mime};base64,${Buffer.from(bytes).toString('base64')}`);
        names.push(fp.split(/[\\/]/).pop() ?? fp);
      } catch {
        dropped.push(fp);
      }
    }
    return { urls, names, dropped };
  },

  /**
   * 这个后端吃不吃 `image` 数组？**只认火山方舟系**。
   *
   * 方舟 `/images/generations` 的 `image` 支持 string / string[]（5.5 / 5.0 pro /
   * 5.0 flash 上限 10 张，5.0 lite / 4.5 / 4.0 是 14 张）；OpenAI 官方把图生图
   * 放在 `/images/edits`（multipart），硅基流动那一支字段叫 `image` 或 `input_image`
   * 且看模型。**无条件发等于把不是方舟的用户打挂**，所以只按明示的 preset /
   * 域名 / 模型名放行，其余一律不发图。
   */
  /**
   * 这个后端能不能收参考图（2026-11-23 拆出；2026-12-02 补 GPT `/images/edits`）。
   *
   * 只有明确知道协议写法的三支放行：
   *   - 豆包方舟系（`image` 数组）
   *   - 阿里云千问（`qwen` multimodal-generation）
   *   - OpenAI GPT 图像模型（`gpt-image-*` / `chatgpt-image-*` 走 `/images/edits` multipart，不含 `dall-e`）
   * 其余自定义/硅基流动等保持拦截，以免无条件发图打挂。
   */
  openaiImageBackend(backend: { api?: string; model?: string; protocol?: string }): boolean {
    const proto = String(backend.protocol ?? '');
    if (/^qwen/i.test(proto) || /^gemini/i.test(proto) || /^comfy/i.test(proto)) return false;
    if (photoMethods.arkBackend.call(this, backend)) return false;
    const mdl = String(backend.model ?? '').trim();
    if (/dall-e/i.test(mdl)) return false;
    const preset = String(this.cfg?.imagePreset ?? '').trim();
    const host = String(backend.api ?? '').toLowerCase();
    return /^(gpt-image|chatgpt-image)/i.test(mdl) || preset === 'openai' || /api\.openai\.com/.test(host);
  },

  refsAllowedBackend(backend: { api?: string; model?: string; protocol?: string }): boolean {
    const proto = String(backend.protocol ?? '');
    if (/^qwen/i.test(proto) || /^gemini/i.test(proto)) return true;
    if (photoMethods.arkBackend.call(this, backend)) return true;
    return photoMethods.openaiImageBackend.call(this, backend);
  },

  /**
   * 这个后端**本来就不会在图上盖水印** —— 那就别裁。
   * OpenAI GPT / Gemini 图像模型同样不加平台水印，仅保留明确支持关水印的分支不裁。
   */
  noWatermarkBackend(backend: { api?: string; model?: string; protocol?: string }): boolean {
    const proto = String(backend.protocol ?? '');
    if (/^qwen/i.test(proto) || /^gemini/i.test(proto)) return true;
    if (photoMethods.arkBackend.call(this, backend)) return true;
    return photoMethods.openaiImageBackend.call(this, backend);
  },

  /**
   * 这个后端是不是方舟系。
   *
   * 同一个判据现在有两处要用：**参考图只发方舟**（它认 `image` 数组），
   * 和**水印不用裁**（它认 `watermark: false`，官方文档写明 false 就是不加水印）。
   * 两件事本来就是一个事实的两面 —— 谁认这套参数，谁就是那一支。
   */
  arkBackend(backend: { api?: string; model?: string }): boolean {
    if (String(this.cfg.imagePreset ?? '').trim() === 'doubao') return true;
    const host = String(backend.api ?? '').toLowerCase();
    const model = String(backend.model ?? '').toLowerCase();
    return /volces\.com|ark\.cn-beijing/.test(host) || /doubao-seedream/.test(model);
  },

  /** 按文件名在库内及手填路径里找回参考图（重拍沿用旧名单用）。找不到就返回空，交给调用方回退。 */
  findLibraryRefsByName(names: readonly string[]): { paths: string[]; hasPersonRef: boolean } {
    if (!names.length) return { paths: [], hasPersonRef: false };
    const out: string[] = [];
    let hasPersonRef = false;
    const pack = this.libraryPack();
    if (pack) {
      for (const cat of ['characters', 'outfits', 'scenes', 'props']) {
        const dir = join(pack.root, cat);
        if (!existsSync(dir)) continue;
        for (const sub of readdirSync(dir).sort()) {
          for (const nm of names) {
            if (!nm || nm.includes('/') || nm.includes('\\')) continue;
            const fp = join(dir, sub, nm);
            if (existsSync(fp) && !out.includes(fp)) {
              out.push(fp);
              if (cat === 'characters' || cat === 'outfits') hasPersonRef = true;
            }
          }
        }
      }
    }
    // 兜底匹配手填参考图里的文件名，避免非图鉴用户重拍时每次都回退重建。
    const manualLines = String(this.cfg.imageRefs ?? '').split(/\r?\n/);
    for (const nm of names) {
      if (!nm || nm.includes('/') || nm.includes('\\')) continue;
      for (const line of manualLines) {
        const marked = line.trim();
        if (!marked) continue;
        const always = marked.startsWith('*');
        const raw = always ? marked.slice(1).trim() : marked;
        if (!raw) continue;
        const fp = raw.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(raw) ? raw : resolve(this.opts.dataDir, raw);
        const base = fp.split(/[\\/]/).pop();
        if (base === nm && existsSync(fp) && !out.includes(fp)) {
          out.push(fp);
          if (!always) hasPersonRef = true;
        }
      }
    }
    return { paths: out, hasPersonRef };
  },

  photoDoingNow(city: { id: string; tz: string }, hour: number): string {
    const plan = this.plan;
    if (!plan) {
      if (this.st.phase === 'home') {
        const lifeAct = this.readLifeActivityNow();
        if (lifeAct) {
          if (lifeAct.visualPrompt) return lifeAct.visualPrompt;
          return [
            lifeAct.scene ? `在${lifeAct.scene}` : '',
            lifeAct.label,
            lifeAct.outfitHint ? `穿着${lifeAct.outfitHint}` : '',
            lifeAct.props ? `手边有${lifeAct.props}` : '',
          ].filter(Boolean).join('，');
        }
      }
      return '';
    }
    if (plan.cityId !== city.id) return '';
    if (plan.dateKey !== localMoment(this.worldNow(), city.tz).dateKey) return '';
    const done = plan.beats.filter((b) => b.at <= hour
      && (b.kind === 'activity' || b.kind === 'beat' || b.kind === 'night' || b.kind === 'hotel'));
    const last = done[done.length - 1];
    return last ? last.what : '';
  },


  /**
   * 他在对话里要一张照片。**走的和界面那个「补一张」是同一条路。**
   *
   * 三件事必须和按钮一致，否则「她拍的」和「他点出来的」会是两种东西：
   * 拍哪儿（`photoSceneNow`）、不受时段限制、不受「一天一张」判重限制。
   * 后两条是成本闸 —— 它们管的是「她自己决定要拍」，管不到「人明确要的那一张」。
   */
  async takePhotoForUser(
    view: 'ground' | 'sky' = 'ground',
    subject: PhotoSubject = 'ground',
    focus = '',
    describe = '',
    signal?: AbortSignal,
    prompt = '',
    title = '',
    outfit = '',
  ): Promise<{ text: string }> {
    const cfgProblem = this.photoConfigProblem();
    if (cfgProblem) {
      return {
        text: `拍不了：${cfgProblem}。别答应「一会儿再拍」，也别描述一张你没有的照片 —— 跟他说清缺的是什么，让他去设置里补上；相册页那个「补一张」用的是同一份配置。`,
      };
    }
    const scene = this.photoSceneNow();
    if (!scene.ok) return { text: `拍不了：${scene.reason}。让他过一会儿再问。` };

    const pendingBackfill = this.pendingBackfillPhoto;
    const useBackfill = Boolean(
      pendingBackfill
      && !scene.onRoad
      && view === 'ground'
      && subject === 'ground'
      && pendingBackfill.cityId === scene.city.id
      && pendingBackfill.dateKey === scene.dateKey
      && !this.photos.has(scene.dateKey, scene.city.id)
      && !focus.trim()
      && !describe.trim()
      && !prompt.trim()
      && (scene.hour >= 20 || scene.hour < 7 || Boolean(title.trim())),
    );
    const shootHour = useBackfill && pendingBackfill ? pendingBackfill.hour : scene.hour;
    const shootSpot = useBackfill && pendingBackfill && pendingBackfill.spot ? pendingBackfill.spot : scene.spot;

    const res = await this.maybePhoto(
      scene.city, shootHour, scene.dateKey, shootSpot,
      this.weatherForCity(scene.city.id, scene.dateKey),
      true,
      scene.onRoad,
      scene.mode,
      view,
      subject,
      focus,
      describe,
      undefined,
      signal,
      prompt,
      undefined,
      title,
      outfit,
    );

    if (res.ok) {
      if (useBackfill) this.pendingBackfillPhoto = null;
      /* 单 33 回归：成功出图按日补一点娱乐/社交，每日最多两次，走账本幂等。 */
      for (let n = 1; n <= 2; n++) {
        if (queueLifeEffectOnce(this, `photo-fun:${scene.dateKey}|${scene.city.id}|${n}`, '旅途拍照', {
          vitalsDelta: { fun: 6, social: 4 },
        })) break;
      }
      const hour = Math.floor(shootHour);
      const seesImage = Boolean(this.host?.modelFacts?.accepts?.('image/png'));
      const noHallucinate = seesImage
        ? '别描述画面里没看清的细节（你只能按真正看到的画面说）'
        : '别描述画面（这张图没给过你，你手上只有标题）';
      if (view === 'sky') {
        return {
          text:
            `拍好了：${res.title ?? '一张'}，当地 ${hour} 点 —— 你把镜头抬起来了，拍的是头顶那片天。` +
            (res.sky?.stars
              ? '今晚天开，有星。'
              : `这会儿天上没有星（${res.sky?.told ?? '云把天盖住了'}）—— 跟他说实话：星要等天黑透、等天晴。`) +
            `${noHallucinate}，更别编有几颗、在哪一边。` +
            '这一张够了：同一次回答里别再调第二遍；他过会儿又开口要，那是新的一张，可以拍。',
        };
      }
      return {
        text: prompt.trim()
          ? `拍好了：${res.title ?? '一张'}（按你写的画面取景），当地 ${hour} 点。` +
            `他要的人和事它拍不出来，但别把这张当成脚边实景去描述。` +
            `不在里头就换个题材再拍一张：subject="food"（吃的）/ "street"（街）/ "detail"（一样东西）/ ` +
            `"festival"（时节），看天用 view="sky"。都没有，就照实说「这会儿 ${hour} 点，那个拍不到」。` +
            `${noHallucinate}，也别编「手举得低」「镜头钉在地上」这类理由。` +
            `这一张就够了：同一次回答里别再调第二遍；他过会儿又开口要，那是新的一张，可以拍。`
          : `拍好了：${res.title ?? '一张'}，当地 ${hour} 点。这是你脚边这一刻的实景 —— ` +
            `他想拍别处、要什么画面，写进 prompt 就行（会覆盖默认取景），别处拍不到的人事仍拍不出来。` +
            `不在里头就换个题材再拍一张：subject="food"（吃的）/ "street"（街）/ "detail"（一样东西）/ ` +
            `"festival"（时节），看天用 view="sky"。都没有，就照实说「这会儿 ${hour} 点，那个拍不到」。` +
            `${noHallucinate}，也别编「手举得低」「镜头钉在地上」这类理由。` +
            `这一张就够了：同一次回答里别再调第二遍；他过会儿又开口要，那是新的一张，可以拍。`,
      };
    }

    /*
     * 失败要能让她说出一句**他能动手的话**。原来的写法只有一句「没拍成：原因」，
     * 她照着念出来，用户拿到的是一串 HTTP 状态码。
     */
    const why = res.reason ?? '不知道什么原因';
    const hint = /HTTP\s*40[13]/.test(why)
      ? '多半是密钥或模型名不对，让他对一下设置里那两项'
      : /HTTP\s*\d{3}/.test(why)
        ? '那边服务出错了，把这句原样转给他'
        : /还没拍完/.test(why)
          ? '再等一下就成'
          : '让他看一眼设置里的生图配置';
    return { text: `没拍成：${why}。跟他说一声 —— ${hint}。别自己编一张照片出来。` };
  },

};
