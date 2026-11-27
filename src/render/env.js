// 场外布景（docs/03 §15）：地图 = 一块抬高的台地，菱形外按同一套等距格继续铺林子 / 土崖 / 地标。
// 与对局无关、只依赖地图尺寸与格坐标 hash，所以是确定性的；摆放表算一次，之后按档位两路绘制：
//   近景（zoom 大）：每帧按视口裁剪逐件画，件数受视口限制；
//   全图档：整圈烤成两张位图（后方 / 前方），每帧各一次 drawImage —— 否则 7000 件会掉帧。
//
// 层次（renderer 调用顺序）：drawBack 在地图之前（后方树冠、林间空地、后沿暗晕）；
//                          drawFront 在地图与角色之后（土崖、崖脚、前方林、暗角、玉石辉光）。
// 约束（03 §15）：前方任何一件的剪影顶都不越过菱形下边线（+CLIFF 的 60%），不压地图一格。

import { HALF_W, HALF_H, tileCenter } from './iso.js';
import { tileHash } from './variants.js';

const pad2 = (n) => String(n).padStart(2, '0');
const envName = (k) => `ENV_${k}_na_00`;

/** 台地土崖高度（= tools/art/blender/models.py CLIFF_PX）。 */
export const CLIFF = 28;
/** 前方布景最多盖住土崖的下 40%：上面（草皮卷边 + 两层地层）始终露出来。 */
const CLIFF_SHOW = Math.round(CLIFF * 0.6);
/** 景物三倍；土崖仍是逐格对齐的地图地形。密林向外延续，冠层交叠而非逐株陈列。 */
const SCENE_SCALE = 3;
const RING = 32;
/** 低于这个缩放比就整圈烘焙（近景逐件画太贵）。 */
export const BAKE_BELOW = 0.45;
/** 两层共不超过约 32 MiB RGBA，且相邻低缩放档复用同一分辨率。 */
const BAKE_SCALE = BAKE_BELOW;
const BAKE_PIXELS = 4 * 1024 * 1024;
const BAKE_SIDE = 4096;
const isPlant = (name) => /^ENV_(TREE|PINE|MAPLE|BUSH)/.test(name);
const smooth = (t) => { const x = Math.max(0, Math.min(1, t)); return x * x * (3 - 2 * x); };
const random = (x, y) => (tileHash(x, y) >>> 0) / 4294967296;

// 林相按大片分簇：阔叶林 / 塔松林 / 林间空地（树稀、灌木石块多、露出深色林地）
const ZONES = [
  [50, [['TREE01', 30], ['TREE04', 28], ['TREE02', 26], ['TREE03', 8], ['PINE01', 4], [null, 4]]],
  [28, [['PINE01', 52], ['TREE02', 16], ['TREE03', 16], ['TREE04', 8], [null, 8]]],
  [22, [['TREE03', 22], ['TREE02', 14], ['BUSH01', 18], ['BUSH02', 12], ['ROCK01', 10], [null, 24]]],
];
const NEAR = [['BUSH01', 34], ['BUSH02', 24], ['ROCK01', 6], ['TREE03', 25], [null, 11]];
const FOOT = [['BUSH01', 50], ['BUSH02', 35], ['ROCK01', 15]];

/**
 * 林中聚落（模型见 tools/art/blender/town.py），都在地图后方：
 *   east：大石堡、石木民居与修缮摊位；west：林间机工作坊与住屋。
 *   giant：石堡聚落上游的半埋巨像、巨手与旧车，不再独悬于全部屋顶之外。
 * 坐标：[名, u, v]：u 沿边向顶角、v 往林内；giant 相对石堡邻里原点，u 向右、v 向上。
 * 坐标与非植物景物均乘三；植物在三倍上下错落，六位居民只在门口和作坊附近活动。
 */
const TOWN = {
  east: [
    ['TOWERE', -40, 175], ['HOUSEE1', 110, 128], ['HOUSEE2', -185, 112], ['MAPLE01', 205, 190], ['MAPLE02', -280, 160], ['MAPLE01', 25, 250],
    ['STALL01', -70, 78], ['STALL02', 8, 86], ['STALL03', -135, 62], ['CART01', 62, 58],
    ['FOLK01', -185, 72], ['FOLK03', 110, 90], ['FOLK05', -62, 54],
    // 后排再起两三栋，读作「一座镇子」而不是一个广场
    ['HOUSEE2', -265, 235], ['HOUSEE1', 150, 250], ['HOUSEE2', 300, 215], ['MAPLE02', -150, 250],
  ],
  west: [
    ['CASTLE', 30, 215], ['HOUSEW1', -120, 120], ['HOUSEW2', 160, 116], ['HOUSEW3', -15, 100], ['MAPLE02', -230, 170], ['TREE01', 250, 180],
    ['CART01', 82, 58], ['FOLK02', -120, 85], ['FOLK04', 40, 160], ['FOLK06', -10, 65],
    ['HOUSEW2', -235, 225], ['HOUSEW1', 215, 245], ['HOUSEW3', 300, 170],
  ],
  giant: [
    ['GIANTHEAD', 0, 0], ['GIANTHAND', 105, -48], ['VAN01', -110, -80], ['CAR01', 55, -95],
  ],
};
/** 门前与屋间的零碎土路色斑；不以整块椭圆砍空树林，也不铺大广场。 */
const TOWN_CLEARINGS = {
  east: [[-185, 76, 24, 10, 'path'], [110, 92, 28, 11, 'path'], [-60, 58, 35, 9, 'path'], [-30, 130, 30, 12, 'path']],
  west: [[-120, 86, 25, 9, 'path'], [32, 162, 32, 12, 'path'], [145, 82, 27, 10, 'path']],
  giant: [[-90, -68, 27, 10, 'path'], [45, -87, 23, 9, 'path']],
};
const GROUND = { plaza: [205, 196, 176], path: [176, 148, 104], meadow: [96, 140, 74], forest: [74, 104, 60] };
/** 发光：[名, 光色, 高度系数（0 = 落地点、1 = 剪影顶）, 半径系数]。巨像的琥珀眼在暗角之上透出来。 */
const GLOWS = { GIANTHEAD: [[255, 196, 90], 0.42, 0.6] };

/** 三簇的局部坐标系：原点、沿边方向 e、往外方向 o（世界 px，单位向量）。 */
function frames(size) {
  const s5 = Math.sqrt(5);
  return {
    east: { o: [-size * HALF_W / 2, size * HALF_H / 2], e: [2 / s5, -1 / s5], n: [-1 / s5, -2 / s5] },
    west: { o: [size * HALF_W / 2, size * HALF_H / 2], e: [-2 / s5, -1 / s5], n: [1 / s5, -2 / s5] },
    giant: { o: [0, 0], e: [1, 0], n: [0, -1] },
  };
}

function pickWeighted(table, u) {
  const total = table.reduce((s, [, w]) => s + w, 0);
  let r = u * total;
  for (const [k, w] of table) {
    if (r < w) return k;
    r -= w;
  }
  return table[table.length - 1][0];
}

/** 完整绘制包围盒：sprite 与同倍率落地影都计入裁剪 / 烘焙边界。 */
function scaledBox(b, scale, shadow = true) {
  const rx = shadow ? Math.max(2, (b.r - b.l) * 0.55) : 0;
  return {
    l: Math.min(b.l, -rx) * scale, r: Math.max(b.r, rx) * scale,
    t: Math.max(b.t, shadow ? 2 + rx * 0.5 : 0) * scale,
    b: Math.max(b.b, shadow ? rx * 0.5 - 2 : 0) * scale,
  };
}

/** 菱形下边线（世界）在横坐标 x 处的 y：地图在屏幕上的最低处。 */
export const lowEdgeY = (size, wx) => size * 2 * HALF_H - Math.abs(wx) / HALF_W * HALF_H;

/**
 * 生成摆放表（纯函数，只依赖 size 与图集包围盒）。boxOf(name) → {l,r,t,b}（1×，相对锚点）。
 * @returns {{back:object[], front:object[], cliffs:object[], glows:object[], clearings:number[][]}}
 */
export function buildPlan(size, boxOf) {
  const N = size;
  const at = (x, y) => tileCenter(x, y);
  const boxes = new Map();
  const box = (name) => {
    if (!boxes.has(name)) {
      try { boxes.set(name, boxOf(name) || null); } catch { boxes.set(name, null); }
    }
    return boxes.get(name);
  };
  const fits = (name, wx, wy, scale) => {
    if (!box(name)) return false;
    const b = scaledBox(box(name), scale);
    const xm = Math.min(Math.max(0, wx + b.l), wx + b.r); // 整个缩放宽度内，下边线最低的一点
    return wy - b.t >= lowEdgeY(N, xm) + CLIFF_SHOW;
  };
  const shorter = ['TREE01', 'TREE04', 'PINE01', 'TREE02', 'TREE03', 'BUSH01', 'BUSH02']
    .map(envName).filter((name) => box(name)).sort((p, q) => box(q).t - box(p).t);
  const vegetationScale = (wx, wy, isFront, variation) => {
    const far = 2.3 + variation * 1.3;
    const distance = wy - lowEdgeY(N, wx) - CLIFF_SHOW;
    const near = 0.5 + variation * 0.55;
    return isFront ? near + (far - near) * smooth((distance - 24) / 360) : far;
  };
  // 不把每棵树挤到同一高度线：保留随机尺度，放不下就换矮植物，仍放不下则留出空隙。
  const planting = (name, wx, wy, isFront, variation) => {
    const plantScale = vegetationScale(wx, wy, isFront, variation);
    const scale = isPlant(name) ? plantScale : SCENE_SCALE;
    if (box(name) && (!isFront || fits(name, wx, wy, scale))) return { name, scale };
    if (!isFront) return null;
    const height = box(name)?.t ?? Infinity;
    const fallback = shorter.find((n) => box(n).t <= height && fits(n, wx, wy, plantScale));
    return fallback ? { name: fallback, scale: plantScale } : null;
  };

  const back = [];
  const front = [];
  const cliffs = [];

  // 朝镜头的两条边（SW = x 方向，SE = y 方向）每格一段土崖，按行序画（后一段压前一段的重叠端）
  for (let i = 0; i < N - 1; i++) {
    cliffs.push({ name: `ENV_CLIFF_SW${pad2((tileHash(i + 41, 83) % 3) + 1)}_na_00`, at: at(i, N - 1), depth: i + N - 1 });
    cliffs.push({ name: `ENV_CLIFF_SE${pad2((tileHash(97, i + 59) % 3) + 1)}_na_00`, at: at(N - 1, i), depth: i + N - 1 });
  }
  cliffs.push({ name: 'ENV_CLIFF_S_na_00', at: at(N - 1, N - 1), depth: 2 * N - 2 });
  cliffs.sort((p, q) => p.depth - q.depth);

  // 崖脚两层错位低灌木填接密林；每件仍通过完整剪影和落地影的前沿安全检查。
  for (let i = 0; i < N; i++) {
    for (const side of [0, 1]) for (const row of [0, 1]) {
      const [gx, gy] = side ? [N - 1, i] : [i, N - 1];
      const h = tileHash(gx * 5 + 11 + side * 97, gy * 3 + 29 + row * 193);
      if ((h & 255) / 256 > 0.88) continue;
      const [cx, cy] = at(gx, gy);
      const t = (((h >>> 8) & 255) / 255 - 0.5) * 1.5;
      const wx = side ? cx + 16 - 32 * t : cx - 16 + 32 * t;
      const wy = cy + 8 + 16 * t + CLIFF + 16 + row * 30 + random(gx + 149, gy + side * 137 + row * 83) * 24;
      const item = planting(envName(pickWeighted(FOOT, ((h >>> 16) & 0xffff) / 65536)), wx, wy, true, random(gx + 503, gy + 277 + row * 17));
      if (item) front.push({ ...item, wx, wy, depth: wy });
    }
  }

  // 格子只作为确定性采样种子：平滑簇密度 + 大幅二维抖动，三倍树冠不再形成等距棋盘。
  const cluster = (gx, gy) => {
    const x = gx / 7, y = gy / 7;
    const ix = Math.floor(x), iy = Math.floor(y);
    const u = smooth(x - ix), v = smooth(y - iy);
    const row = (dy) => random(ix + 611, iy + dy + 997) * (1 - u) + random(ix + 612, iy + dy + 997) * u;
    return row(0) * (1 - v) + row(1) * v;
  };
  for (let gy = -RING; gy < N + RING; gy++) {
    for (let gx = -RING; gx < N + RING; gx++) {
      if (gx >= 0 && gy >= 0 && gx < N && gy < N) continue;
      const isFront = gx >= N || gy >= N;
      const [cx, cy] = at(gx, gy);
      const wx = cx + (random(gx + 3001, gy + 7919) - 0.5) * 72;
      const wy = cy + CLIFF + (random(gx + 4051, gy + 2251) - 0.5) * 44;
      const distance = wy - lowEdgeY(N, wx) - CLIFF_SHOW;
      const near = isFront && distance < 125;
      const density = Math.min(0.88, (0.35 + 0.30 * cluster(gx, gy) ** 2) * (near ? 1.45 : 1));
      if (random(gx + 9011, gy + 1237) > density) continue;
      const zone = pickWeighted(ZONES.map(([w], i) => [i, w]), random(Math.floor(gx / 7) + 61, Math.floor(gy / 7) + 17));
      const k = pickWeighted(near ? NEAR : ZONES[zone][1], random(gx + 5333, gy + 8831));
      if (!k) continue;
      const item = planting(envName(k), wx, wy, isFront, random(gx + 7079, gy + 3253));
      if (item) (isFront ? front : back).push({ ...item, wx, wy, depth: wy });
    }
  }

  const order = (p, q) => p.depth - q.depth || p.wx - q.wx;
  const F = frames(N);
  const place = (f, u, v) => [f.o[0] + f.e[0] * u + f.n[0] * v, f.o[1] + f.e[1] * u + f.n[1] * v];
  // 遗迹沿石堡所在林带延续；随地图尺寸跟随邻里，而不是固定在遥远顶角。
  F.giant.o = place(F.east, 240 * SCENE_SCALE, 170 * SCENE_SCALE);
  const marks = [];
  for (const [cl, list] of Object.entries(TOWN)) {
    for (const [k, u, v] of list) {
      const [wx, wy] = place(F[cl], u * SCENE_SCALE, v * SCENE_SCALE);
      const name = envName(k);
      if (!box(name)) continue; // 图集里没有（旧图集 / 还没出图）就跳过
      const scale = isPlant(name) ? vegetationScale(wx, wy, false, random(u + 1901, v + 733)) : SCENE_SCALE;
      marks.push({ name, wx, wy, scale, depth: wy, glow: GLOWS[k] || null, scene: cl });
    }
  }
  // 只纠正真正相撞的落地足迹；允许屋顶与车/巨手的屏幕投影交叠，按 wy 自然遮挡。
  const buildings = marks.filter((it) => /^ENV_(TOWERE|CASTLE|HOUSE)/.test(it.name)).sort(order);
  const collides = (it, building) => {
    const b = box(it.name), bb = box(building.name);
    const halfWidth = ((bb.r - bb.l) * building.scale + (b.r - b.l) * it.scale) * 0.27;
    const halfDepth = (bb.b * building.scale + b.b * it.scale) * 0.65;
    return Math.abs(it.wx - building.wx) < halfWidth && Math.abs(it.wy - building.wy) < halfDepth;
  };
  const shifts = [];
  for (let dy = -480; dy <= 480; dy += 40) for (let dx = -480; dx <= 480; dx += 40) shifts.push([dx, dy]);
  shifts.sort((a, b) => a[0] ** 2 + a[1] ** 2 - b[0] ** 2 - b[1] ** 2 || a[1] - b[1] || a[0] - b[0]);
  const localShift = (item, obstacles, radius) => shifts.find(([dx, dy]) => {
    if (Math.hypot(dx, dy) > radius) return false;
    const candidate = { ...item, wx: item.wx + dx, wy: item.wy + dy };
    const outside = Math.abs(candidate.wx) / HALF_W + Math.abs(candidate.wy - N * HALF_H) / HALF_H > N;
    return outside && !obstacles.some((it) => collides(candidate, it));
  });
  // XS 两侧聚落有交汇：只挪动实际撞墙的民居几十像素，主堡不变，门口居民一起跟随。
  const homes = marks.filter((it) => /ENV_FOLK/.test(it.name)).map((person) => ({
    person,
    home: [...buildings].sort((a, b) => Math.hypot(person.wx - a.wx, person.wy - a.wy) - Math.hypot(person.wx - b.wx, person.wy - b.wy))[0],
  }));
  const settled = buildings.filter((it) => !/ENV_HOUSE/.test(it.name));
  for (const house of buildings.filter((it) => /ENV_HOUSE/.test(it.name))) {
    const shift = localShift(house, settled, 240);
    if (shift) {
      house.wx += shift[0]; house.wy += shift[1]; house.depth = house.wy;
      for (const { person, home } of homes) if (home === house) {
        person.wx += shift[0]; person.wy += shift[1]; person.depth = person.wy;
      }
    }
    settled.push(house);
  }
  const head = marks.find((it) => it.name === envName('GIANTHEAD'));
  if (head && buildings.some((it) => collides(head, it))) {
    // 小图两边邻里会靠近：在原林带内找最近落脚点，不按屋顶高度把遗迹向天外推。
    const shift = localShift(head, buildings, 480);
    if (shift) {
      F.giant.o[0] += shift[0]; F.giant.o[1] += shift[1];
      for (const it of marks.filter((item) => item.scene === 'giant')) {
        it.wx += shift[0]; it.wy += shift[1]; it.depth = it.wy;
      }
    }
  }
  for (const it of marks.filter((item) => /ENV_(VAN|CAR01|CART|GIANTHAND)/.test(item.name))) {
    const b = box(it.name);
    for (const building of buildings) {
      const bb = box(building.name);
      const halfDepth = (bb.b * building.scale + b.b * it.scale) * 0.65;
      if (collides(it, building)) {
        it.wy = building.wy + halfDepth + 8;
      }
    }
    it.depth = it.wy;
  }
  // 空地：沿边展开的椭圆 → 近似成世界轴向椭圆（rx 取沿边投影，ry 取等距压扁后的高度）
  const clearings = [];
  for (const [cl, list] of Object.entries(TOWN_CLEARINGS)) {
    const f = F[cl];
    for (const [u, v, ru, rv, tone] of list) {
      const [cx, cy] = place(f, u * SCENE_SCALE, v * SCENE_SCALE);
      const rx = Math.hypot(f.e[0] * ru, f.n[0] * rv) * SCENE_SCALE;
      const ry = Math.hypot(f.e[1] * ru, f.n[1] * rv) * SCENE_SCALE;
      clearings.push([cx, cy, rx, ry, tone, cl]);
    }
  }

  const solids = marks.filter((it) => !isPlant(it.name));
  const footprint = (it, mk) => {
    const b = box(mk.name), width = (b.r - b.l) * mk.scale;
    // 只去掉长在墙体/遗迹落地点内的树干，冠层仍可从两侧伸进院落。
    return ((it.wx - mk.wx) / (width * 0.29)) ** 2 + ((it.wy - mk.wy) / (Math.max(8, b.b) * mk.scale * 0.62)) ** 2 < 1;
  };
  const obscuresCore = (it, mk) => {
    if (it.wy <= mk.wy) return false; // 后排树会被景物遮挡，不必清走
    const a = box(it.name), b = box(mk.name);
    const giant = mk.name === envName('GIANTHEAD');
    const halfWidth = (b.r - b.l) * mk.scale * (giant ? 0.22 : 0.13);
    const top = mk.wy - b.t * mk.scale * (giant ? 0.62 : 0.68);
    const bottom = mk.wy - b.t * mk.scale * (giant ? 0.32 : 0.28);
    return it.wx + a.l * it.scale < mk.wx + halfWidth && it.wx + a.r * it.scale > mk.wx - halfWidth
      && it.wy - a.t * it.scale < bottom && it.wy + a.b * it.scale > top;
  };
  const inPath = (it) => clearings.some(([cx, cy, rx, ry]) => ((it.wx - cx) / (rx * 0.7)) ** 2 + ((it.wy - cy) / (ry * 0.45)) ** 2 < 1);
  const kept = back.flatMap((it) => {
    if (solids.some((mk) => footprint(it, mk))) return [];
    if (!inPath(it) && !solids.some((mk) => obscuresCore(it, mk))) return [it];
    // 窄路/识别核心前把高树降成灌木，而不是砍出与整张 sprite 一样大的洞。
    const name = envName(random(Math.round(it.wx) + 503, Math.round(it.wy) + 211) < 0.5 ? 'BUSH01' : 'BUSH02');
    if (!box(name)) return [];
    const low = { ...it, name };
    return solids.some((mk) => obscuresCore(low, mk)) ? [] : [low];
  });

  return {
    back: [...kept, ...marks].sort(order),
    front: front.sort(order),
    cliffs,
    glows: marks.filter((mk) => mk.glow),
    clearings,
  };
}

/** 落地点暗斑：预渲染一张 64×64 的柔和椭圆，绘制时缩放到件宽 —— 每帧 createRadialGradient 太贵。 */
const SHADOW = { canvas: null };
function shadowSprite(makeCanvas) {
  if (SHADOW.canvas) return SHADOW.canvas;
  const c = makeCanvas(64, 64);
  const x = c.getContext('2d');
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(8,18,10,0.5)');
  g.addColorStop(0.55, 'rgba(8,18,10,0.22)');
  g.addColorStop(1, 'rgba(8,18,10,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 64);
  SHADOW.canvas = c;
  return c;
}

/** 一件布景：先在落地点垫一块柔和的暗斑（压暗身后那棵的下半截 → 一簇簇分得开），再贴 sprite。 */
function drawItem(ctx, atlas, it, s, ox, oy, b, makeCanvas) {
  const spriteScale = s * it.scale;
  const rx = Math.max(2, (b.r - b.l) * 0.55) * spriteScale;
  const dx = it.wx * s + ox;
  const dy = it.wy * s + oy;
  ctx.drawImage(shadowSprite(makeCanvas), dx - rx, dy - 2 * spriteScale - rx * 0.5, rx * 2, rx);
  atlas.draw(ctx, it.name, spriteScale, dx, dy, { mode: 'raw' });
}

/** 空地地面：广场铺石 / 村道土色 / 草甸，柔边椭圆。cl = [cx, cy, rx, ry, tone]。 */
function drawClearing(ctx, cl, s, ox, oy) {
  const [cx, cy, rx, ry, tone] = cl;
  const [r0, g0, b0] = GROUND[tone] || GROUND.forest;
  const a = tone === 'plaza' ? 0.62 : tone === 'path' ? 0.5 : 0.45;
  const r = rx * 1.15 * s;
  ctx.save();
  ctx.translate(cx * s + ox, cy * s + oy);
  ctx.scale(1, ry / rx);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
  g.addColorStop(0, `rgba(${r0},${g0},${b0},${a})`);
  g.addColorStop(0.62, `rgba(${r0},${g0},${b0},${a * 0.62})`);
  g.addColorStop(1, `rgba(${r0},${g0},${b0},0)`);
  ctx.fillStyle = g;
  ctx.fillRect(-r, -r, r * 2, r * 2);
  ctx.restore();
}

/** 沿菱形两条边画一道暗带（后沿暗晕 / 崖脚落地影）。 */
function drawBand(ctx, size, s, ox, oy, which, width, alpha, dy) {
  const top = [0, 0];
  const right = [size * HALF_W, size * HALF_H];
  const left = [-size * HALF_W, size * HALF_H];
  const pts = which === 'back' ? [left, top, right] : [left, [0, size * 2 * HALF_H], right];
  ctx.save();
  ctx.beginPath();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = `rgba(6,14,8,${alpha})`;
  ctx.lineWidth = width * s;
  ctx.moveTo(pts[0][0] * s + ox, (pts[0][1] + dy) * s + oy);
  for (const p of pts.slice(1)) ctx.lineTo(p[0] * s + ox, (p[1] + dy) * s + oy);
  ctx.stroke();
  ctx.restore();
}

/** 菱形的屏幕路径（暗角 / 辉光用来裁掉地图一格）。 */
function diamondPath(ctx, size, s, ox, oy) {
  ctx.beginPath();
  ctx.moveTo(0 * s + ox, 0 * s + oy);
  ctx.lineTo(size * HALF_W * s + ox, size * HALF_H * s + oy);
  ctx.lineTo(0 * s + ox, size * 2 * HALF_H * s + oy);
  ctx.lineTo(-size * HALF_W * s + ox, size * HALF_H * s + oy);
  ctx.closePath();
}

/**
 * @param {{atlas:object, size:number, makeCanvas?:(w:number,h:number)=>any}} o
 *   atlas：场外布景图集（非首屏，可后到，setAtlas 注入）；makeCanvas：烘焙位图用
 */
export function createEnvScene({ atlas, size, makeCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; } }) {
  let plan = null;
  let baked = null; // {s, back, front, minX, minY, w, h}

  function ensure() {
    if (plan || !atlas) return plan;
    if (!atlas.has('ENV_TREE01_na_00')) return null; // 图集不对 / 没加载
    plan = buildPlan(size, atlas.box);
    return plan;
  }

  const visible = (it, box, s, ox, oy, W, H) => {
    const b = scaledBox(box, it.scale);
    return it.wx * s + ox + b.r * s > 0 && it.wx * s + ox + b.l * s < W
      && it.wy * s + oy - b.t * s < H && it.wy * s + oy + b.b * s > 0;
  };

  function items(ctx, list, s, ox, oy, W, H) {
    let ops = 0;
    for (const it of list) {
      const b = atlas.box(it.name);
      if (!visible(it, b, s, ox, oy, W, H)) continue;
      drawItem(ctx, atlas, it, s, ox, oy, b, makeCanvas);
      ops++;
    }
    return ops;
  }

  /** 整圈的世界包围盒（含 sprite 探出的部分），烘焙用。 */
  function bounds(p) {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    const add = (name, wx, wy, scale, shadow) => {
      const b = scaledBox(atlas.box(name), scale, shadow);
      x0 = Math.min(x0, wx + b.l);
      x1 = Math.max(x1, wx + b.r);
      y0 = Math.min(y0, wy - b.t);
      y1 = Math.max(y1, wy + b.b);
    };
    for (const it of p.back) add(it.name, it.wx, it.wy, it.scale, true);
    for (const it of p.front) add(it.name, it.wx, it.wy, it.scale, true);
    for (const cl of p.cliffs) add(cl.name, cl.at[0], cl.at[1], 1, false);
    for (const [cx, cy, rx, ry] of p.clearings) {
      x0 = Math.min(x0, cx - rx * 1.15);
      x1 = Math.max(x1, cx + rx * 1.15);
      y0 = Math.min(y0, cy - ry * 1.15);
      y1 = Math.max(y1, cy + ry * 1.15);
    }
    // 两条暗带端点与描边的圆帽也不能被位图边界裁掉。
    x0 = Math.min(x0, -size * HALF_W - 8);
    x1 = Math.max(x1, size * HALF_W + 8);
    y0 = Math.min(y0, -10);
    y1 = Math.max(y1, size * 2 * HALF_H + CLIFF + 9);
    return { x0, y0, x1, y1 };
  }

  /** 全图档：整圈烤成后方 / 前方两张位图（每帧各一次 drawImage）。 */
  function bake(p) {
    if (baked) return baked;
    const bd = bounds(p);
    const pad = 8;
    const width = bd.x1 - bd.x0, height = bd.y1 - bd.y0;
    const side = BAKE_SIDE - pad * 2;
    const pixels = BAKE_PIXELS - 2 * BAKE_SIDE * (pad * 2 + 1); // 预留四周 padding 与 ceil 的面积
    // 固定世界采样分辨率并双重限额：缩放 / 滚轮不会不断分配大画布。
    const s = Math.min(BAKE_SCALE, side / width, side / height, Math.sqrt(pixels / (width * height)));
    const w = Math.ceil(width * s) + pad * 2;
    const h = Math.ceil(height * s) + pad * 2;
    const ox = pad - Math.round(bd.x0 * s);
    const oy = pad - Math.round(bd.y0 * s);
    const mk = (which) => {
      const c = makeCanvas(w, h);
      const x = c.getContext('2d');
      if (which === 'back') {
        for (const cl of p.clearings) drawClearing(x, cl, s, ox, oy);
        for (const it of p.back) drawItem(x, atlas, it, s, ox, oy, atlas.box(it.name), makeCanvas);
        drawBand(x, size, s, ox, oy, 'back', 16, 0.6, -2);
      } else {
        for (const cl of p.cliffs) atlas.draw(x, cl.name, s, cl.at[0] * s + ox, cl.at[1] * s + oy, { mode: 'raw' });
        drawBand(x, size, s, ox, oy, 'front', 12, 0.7, CLIFF + 3);
        for (const it of p.front) drawItem(x, atlas, it, s, ox, oy, atlas.box(it.name), makeCanvas);
      }
      return c;
    };
    baked = { s, back: mk('back'), front: mk('front'), minX: bd.x0, minY: bd.y0, w, h, ox, oy };
    return baked;
  }

  return {
    /** 图集到货（或 @2x 补加载）后注入；摆放表与烘焙位图作废。 */
    setAtlas(a) {
      atlas = a;
      plan = null;
      baked = null;
    },
    get ready() { return Boolean(ensure()); },

    /** 地图之前：林间空地 + 后方树林 + 后沿暗晕。 */
    drawBack(ctx, s, ox, oy, W, H) {
      const p = ensure();
      if (!p) return 0;
      if (s < BAKE_BELOW) {
        const b = bake(p);
        const ratio = s / b.s;
        ctx.drawImage(b.back, ox - b.ox * ratio, oy - b.oy * ratio, b.w * ratio, b.h * ratio);
        return 1;
      }
      let ops = 1;
      for (const cl of p.clearings) {
        drawClearing(ctx, cl, s, ox, oy);
        ops++;
      }
      ops += items(ctx, p.back, s, ox, oy, W, H);
      drawBand(ctx, size, s, ox, oy, 'back', 16, 0.6, -2); // 后两条边外一圈暗晕：外圈绿篱与后面的树冠分开
      return ops;
    },

    /** 地图之后：土崖 + 台地落地影 + 前方林 + 暗角 + 玉石辉光（裁掉菱形，只亮场外）。 */
    drawFront(ctx, s, ox, oy, W, H) {
      const p = ensure();
      if (!p) return 0;
      let ops = 0;
      if (s < BAKE_BELOW) {
        const b = bake(p);
        const ratio = s / b.s;
        ctx.drawImage(b.front, ox - b.ox * ratio, oy - b.oy * ratio, b.w * ratio, b.h * ratio);
        ops++;
      } else {
        for (const cl of p.cliffs) {
          atlas.draw(ctx, cl.name, s, cl.at[0] * s + ox, cl.at[1] * s + oy, { mode: 'raw' });
          ops++;
        }
        drawBand(ctx, size, s, ox, oy, 'front', 12, 0.7, CLIFF + 3); // 台地压在林地上的落地影
        ops += items(ctx, p.front, s, ox, oy, W, H) + 1;
      }

      // 暗角：只压场外（越往视口四角越暗 → 地图最亮、HUD 次之、林子垫底）。
      // 半径按视口归一（样张页按 1280×720 标定），任意窗口大小下「四角暗」的观感一致。
      const k = Math.min(W, H) / 720;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, W, H);
      diamondPath(ctx, size, s, ox, oy);
      ctx.clip('evenodd');
      ctx.translate(W / 2, H / 2);
      ctx.scale(1, 0.5);
      const g = ctx.createRadialGradient(0, 0, 520 * k, 0, 0, 980 * k);
      g.addColorStop(0, 'rgba(12,24,12,0)');
      g.addColorStop(1, 'rgba(12,24,12,0.62)');
      ctx.fillStyle = g;
      ctx.fillRect(-W, -H * 2, W * 2, H * 4);
      ctx.restore();

      // 玉石辉光：叠在暗角之上（screen），裁掉菱形 —— 只亮场外，地图一格不沾
      if (p.glows.length) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, W, H);
        diamondPath(ctx, size, s, ox, oy);
        ctx.clip('evenodd');
        ctx.globalCompositeOperation = 'screen';
        for (const it of p.glows) {
          const [rgb, hk, rk] = it.glow;
          const c = (a) => `rgba(${rgb.join(',')},${a})`;
          const b = atlas.box(it.name);
          const cx = it.wx * s + ox;
          const cy = it.wy * s + oy - b.t * hk * it.scale * s;
          const r = Math.max(4, b.t * rk * it.scale * s);
          if (cx + r < 0 || cx - r > W || Math.max(cy + r, it.wy * s + oy + r * 0.5) < 0 || cy - r > H) continue;
          const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
          g.addColorStop(0, c(0.26));
          g.addColorStop(0.4, c(0.1));
          g.addColorStop(1, c(0));
          ctx.fillStyle = g;
          ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
          ctx.save();
          ctx.translate(it.wx * s + ox, it.wy * s + oy);
          ctx.scale(1, 0.5);
          const g2 = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
          g2.addColorStop(0, c(0.3));
          g2.addColorStop(1, c(0));
          ctx.fillStyle = g2;
          ctx.fillRect(-r, -r, r * 2, r * 2);
          ctx.restore();
          ops += 2;
        }
        ctx.restore();
      }
      return ops;
    },
  };
}
