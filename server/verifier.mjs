// 对局记录校验（06 §3.1 / §6.3）：上传的 JSONL 先过格式检查，再用同一个确定性内核严格回放，
// 最后用服务器重算的排名核对客户端声称的排名。
//   verified      规则合法，且结果确实由这串意图产生
//   mismatch      回放不一致（附第一处不一致的回合）；记录照存，不进任何统计
//   unverifiable  规则版本不是本服务器的内核版本；记录照存
// 证明不了「意图来自谁」（人手 / 外挂 / 某个模型），见 06 §6.3。

import { DEFAULT_CONFIG } from '../src/config/default.config.js';
import { knownConfigs } from '../src/config/known.js';
import { canonicalJSON } from '../src/core/hash.js';
import { rankActors } from '../src/core/scoring.js';
import { RECORD_VERSIONS } from '../src/record/recorder.js';
import { replay, ReplayMismatch } from '../src/record/replayer.js';
import { OUTCOME_TYPES } from '../src/ai/decision-protocol.js';
import { HttpError } from './http.mjs';

export const RULES_VERSION = DEFAULT_CONFIG.rulesVersion;
/**
 * 本服务器能校验的规则版本：当前版本 + 旧版本 SPEC-0.1（旧配置冻结在 src/config/legacy.js）。
 * SPEC-0.2（批次 6 – 2026-11-10，大模型决策 +2 回合生效）、SPEC-0.3（2026-11-10 – 11-11，宝箱随机分 / 体力、无 wait）、
 * SPEC-0.4（2026-11-11 – 12-24，maxTurns=600 与回合口径时间闸门）
 * 按用户裁定作废：不再认可，再次上传判为 unverifiable；已入库的行不删。
 */
export const SUPPORTED_RULES = Object.freeze([RULES_VERSION, 'SPEC-0.1']);
const SEATS = DEFAULT_CONFIG.spawns.length;

/**
 * 服务器认可的配置（configHash 覆盖整份配置）：
 *   当前版本（SPEC-0.5，2026-12-24 起）：玩家通道 × 地图规格，视野全公开，大模型决策零缓冲，宝箱固定 5 分，体力为唯一实质时钟（maxTurns=10000 仅兜底）
 *   SPEC-0.1：玩家通道 × 地图规格 × 当时的视野规则（radius 默认 / full · delayed · radar 实验），按冻结快照重建，逐字节一致
 */
const KNOWN = knownConfigs();
const MAX_TURNS = DEFAULT_CONFIG.rules.maxTurns; // SPEC-0.5 起仅防死循环兜底（10000）
// v3 起每个决策还有若干 outcome 行；字节数另有 1 MiB 上限（api/matches.mjs），这里只防行数爆炸。
// 独立的记录行数上限：正常对局最多 体力(400) + 等待累计(40) = 440 回合，600 留足余量，不随兜底 10000 放大。
const MAX_LINES = 600 * 12 + 8;
const OUTCOMES = new Set(OUTCOME_TYPES);

const HEX8 = /^[0-9a-f]{8}$/;
const INTENTS = new RegExp(`^[NESW.\\-]{${SEATS}}$`);
const SEAT_TAG = /^[a-z][a-z0-9:_./-]{0,63}$/i;
const SHORT = /^[\w.:/@-]{1,80}$/;
const AUTONOMIES = new Set(['free', 'blend', 'strict']);
const isInt = (v) => Number.isInteger(v);

const bad = (msg) => new HttpError(400, 'bad_record', `记录格式错误：${msg}`);

/** 座位标签 → 来源分类（seat_stats.source）。 */
export function seatSource(tag) {
  if (!tag) return 'unknown';
  if (tag === 'manual' || tag === 'script' || tag === 'heuristic') return tag;
  if (tag.startsWith('script:')) return 'script'; // 非玩家座位的脚本：script:<代码哈希>
  if (tag === 'prompt-mock' || tag.startsWith('mock:')) return 'mock';
  if (tag === 'prompt-proxy' || tag.startsWith('proxy:')) return 'proxy';
  if (tag === 'prompt-byok' || tag.startsWith('byok:')) return 'byok';
  return tag.split(':')[0];
}

const ORIGINS = new Set(['human', 'agent', 'builtin']);
const THINKING = new Set(['off', 'low', 'high']);

/** meta.scripts（统一编程接口 v2）：脚本座位的说明，只做形状检查（名称 / 作者是自报的展示信息）。 */
function checkScripts(list) {
  if (!Array.isArray(list) || list.length > SEATS) throw bad('meta.scripts');
  const seen = new Set();
  for (const x of list) {
    if (!x || typeof x !== 'object' || !isInt(x.seat) || x.seat < 0 || x.seat >= SEATS || seen.has(x.seat)) throw bad('meta.scripts[].seat');
    seen.add(x.seat);
    for (const k of ['name', 'author']) if (typeof x[k] !== 'string' || Array.from(x[k]).length > 40) throw bad(`meta.scripts[].${k}`);
    if (!ORIGINS.has(x.origin)) throw bad('meta.scripts[].origin');
    if (!HEX8.test(x.codeHash)) throw bad('meta.scripts[].codeHash');
  }
}

/** meta.players（05 §9）：玩家 AI 的说明，只做形状检查。 */
function checkPlayers(p) {
  if (!Array.isArray(p) || p.length > SEATS) throw bad('meta.players');
  for (const x of p) {
    if (!x || typeof x !== 'object' || !isInt(x.seat) || x.seat < 0 || x.seat >= SEATS) throw bad('meta.players[].seat');
    for (const k of ['provider', 'model', 'strategyHash']) if (x[k] !== undefined && (typeof x[k] !== 'string' || !SHORT.test(x[k]))) throw bad(`meta.players[].${k}`);
    if (x.autonomy !== undefined && !AUTONOMIES.has(x.autonomy)) throw bad('meta.players[].autonomy');
    if (x.safetyGate !== undefined && typeof x.safetyGate !== 'boolean') throw bad('meta.players[].safetyGate');
    if (x.thinking !== undefined && !THINKING.has(x.thinking)) throw bad('meta.players[].thinking');
    if (x.memoryHash !== undefined && !HEX8.test(x.memoryHash)) throw bad('meta.players[].memoryHash');
  }
}

/** 计划行里不算「一次决策」的来源：目标队列推进、引擎安全覆盖、放弃条件触发（批次 6 harness）、等待结束（SPEC-0.4）。 */
const NON_DECISION = new Set(['queue', 'guard', 'abandon', 'wake']);

/** 计划行 → 每座位的决策统计（复盘 / 报告用；记录里自报，不影响校验结论）。 */
export function planStats(lines) {
  const per = new Map();
  for (const L of lines) {
    if (L.t !== 'plan' || NON_DECISION.has(L.src)) continue;
    let s = per.get(L.seat);
    if (!s) {
      s = { seat: L.seat, decisions: 0, applied: 0, yes: 0, partial: 0, override: 0, invalid: 0, stale: 0, failed: 0 };
      per.set(L.seat, s);
    }
    s.decisions++;
    if (L.src === 'llm' || L.src === 'llm-repair') {
      s.applied++;
      const f = L.plan && L.plan.follow;
      if (f === 'yes' || f === 'partial' || f === 'override') s[f]++;
    } else if (L.src === 'invalid') s.invalid++;
    else if (L.src === 'stale') s.stale++;
    else s.failed++;
  }
  return [...per.values()].sort((a, b) => a.seat - b.seat);
}

const rankingOf = (actors, cfg) => rankActors(actors, cfg).map((r) => ({
  seat: r.seat, place: r.place, champion: r.champion, status: r.status, score: r.score, stamina: r.stamina,
}));

function checkRanking(r) {
  if (!Array.isArray(r) || r.length !== SEATS) throw bad('end.ranking 应为每座位一项');
  for (const x of r) {
    if (!x || !isInt(x.seat) || !isInt(x.place) || !isInt(x.score) || typeof x.status !== 'string') throw bad('end.ranking 项缺字段');
  }
}

/**
 * 只做结构检查（不跑内核）：不合格直接 400，不入库。
 * @returns {{lines:object[], meta:object, end:object, turnCount:number}}
 */
export function parseRecord(text) {
  if (typeof text !== 'string' || !text.length) throw bad('record 为空');
  const raw = text.split('\n').filter((l) => l.trim());
  if (raw.length > MAX_LINES) throw bad(`行数 ${raw.length} 超过上限 ${MAX_LINES}`);
  const lines = raw.map((l, k) => {
    try {
      const v = JSON.parse(l);
      if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error();
      return v;
    } catch {
      throw bad(`第 ${k + 1} 行不是 JSON 对象`);
    }
  });
  const meta = lines[0];
  if (meta.t !== 'meta') throw bad('第 1 行应为 meta');
  if (!RECORD_VERSIONS.includes(meta.v)) throw bad(`不支持的记录版本 ${meta.v}`);
  if (typeof meta.rulesVersion !== 'string' || meta.rulesVersion.length > 32) throw bad('meta.rulesVersion');
  if (!isInt(meta.seed) || meta.seed < 0 || meta.seed > 0xffffffff) throw bad('meta.seed');
  if (!HEX8.test(meta.configHash) || !HEX8.test(meta.mapHash)) throw bad('meta.configHash / mapHash');
  if (meta.seats !== undefined && (!Array.isArray(meta.seats) || meta.seats.length !== SEATS || !meta.seats.every((s) => typeof s === 'string' && SEAT_TAG.test(s)))) {
    throw bad('meta.seats');
  }
  if (meta.players !== undefined) checkPlayers(meta.players);
  if (meta.scripts !== undefined) checkScripts(meta.scripts);
  let end = null;
  let turnCount = 0;
  for (let k = 1; k < lines.length; k++) {
    const L = lines[k];
    if (end) throw bad('end 行之后还有内容');
    if (L.t === 'turn') {
      if (!isInt(L.n) || L.n < 1 || L.n > MAX_TURNS || typeof L.i !== 'string' || !INTENTS.test(L.i) || !HEX8.test(L.h)) throw bad(`第 ${k + 1} 行 turn 字段不合法`);
      turnCount++;
    } else if (L.t === 'plan') {
      if (!isInt(L.n) || !isInt(L.seat) || L.seat < 0 || L.seat >= SEATS) throw bad(`第 ${k + 1} 行 plan 字段不合法`);
      if ((L.dp !== undefined && !isInt(L.dp)) || (L.rev !== undefined && !isInt(L.rev))) throw bad(`第 ${k + 1} 行 plan.dp / rev 不合法`);
    } else if (L.t === 'outcome') {
      // v3 决策结果事件（§14 C9）：自报的复盘信息，不影响校验结论；只做形状检查
      if (meta.v < 3) throw bad(`第 ${k + 1} 行：v${meta.v} 记录不该有 outcome 行`);
      if (!isInt(L.seat) || L.seat < 0 || L.seat >= SEATS || !isInt(L.dp) || L.dp < 1 || !isInt(L.k) || L.k < 0 || L.k > MAX_TURNS || !OUTCOMES.has(L.type)) {
        throw bad(`第 ${k + 1} 行 outcome 字段不合法`);
      }
    } else if (L.t === 'end') {
      if (!isInt(L.n)) throw bad('end.n');
      checkRanking(L.ranking);
      end = L;
    } else {
      throw bad(`第 ${k + 1} 行类型未知：${String(L.t).slice(0, 16)}`);
    }
  }
  if (!end) throw new HttpError(422, 'record_incomplete', '记录没有 end 行：只接受已结束的对局');
  return { lines, meta, end, turnCount };
}

/**
 * 结构检查 + 严格回放 + 排名核对。
 * @returns {{verify:'verified'|'mismatch'|'unverifiable', verifyTurn:number|null, verifyNote:string|null,
 *            meta:object, ranking:object[], turns:number, playerMode:string|null, plans:number, seatPlans:object[]}}
 */
export function verifyRecord(text) {
  const { lines, meta, end } = parseRecord(text);
  const plans = lines.filter((l) => l.t === 'plan').length;
  const base = { meta, ranking: end.ranking, turns: end.n, plans, seatPlans: planStats(lines), playerMode: null, mapSize: null, vision: null };

  if (!SUPPORTED_RULES.includes(meta.rulesVersion)) {
    return { ...base, verify: 'unverifiable', verifyTurn: null, verifyNote: `规则版本 ${meta.rulesVersion} 不是本服务器能校验的版本（${SUPPORTED_RULES.join(' / ')}）` };
  }
  const known = KNOWN.get(meta.configHash);
  if (!known || known.cfg.rulesVersion !== meta.rulesVersion) {
    return { ...base, verify: 'mismatch', verifyTurn: 0, verifyNote: 'configHash 不是服务器认可的配置' };
  }
  base.playerMode = known.mode;
  base.mapSize = known.mapSize;
  base.vision = known.vision;
  let r;
  try {
    r = replay(lines.map((l) => JSON.stringify(l)), known.cfg);
  } catch (e) {
    if (e instanceof ReplayMismatch) return { ...base, verify: 'mismatch', verifyTurn: e.turn ?? null, verifyNote: e.message };
    return { ...base, verify: 'mismatch', verifyTurn: null, verifyNote: `回放出错：${e.message}` };
  }
  if (!r.complete || !r.state.ended) {
    return { ...base, verify: 'mismatch', verifyTurn: r.state.turn, verifyNote: '回放结束时对局未结束' };
  }
  const ranking = rankingOf(r.state.actors, known.cfg);
  if (canonicalJSON(ranking) !== canonicalJSON(end.ranking)) {
    return { ...base, verify: 'mismatch', verifyTurn: end.n, verifyNote: '结算排名与回放结果不一致' };
  }
  return { ...base, ranking, turns: r.state.endTurn, verify: 'verified', verifyTurn: null, verifyNote: null };
}
