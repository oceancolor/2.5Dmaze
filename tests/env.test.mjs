// 场外布景：实际图集尺寸、三倍尺度、前沿零遮挡，以及两条绘制路径的几何一致性。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildPlan, createEnvScene, lowEdgeY, CLIFF, BAKE_BELOW } from '../src/render/env.js';
import { HALF_W, HALF_H, tileCenter } from '../src/render/iso.js';

const SIZES = [16, 32, 64, 96, 128];
const SIZE = 128;
const SHOW = Math.round(CLIFF * 0.6);
const plant = (it) => /^ENV_(TREE|PINE|MAPLE|BUSH)/.test(it.name);
// 用真实帧的完整矩形（比 alpha 包围盒更保守），包含 @2x 归一后的锚点 / 宽高。
const atlasBox = (file) => {
  const atlas = JSON.parse(readFileSync(new URL(`../assets/atlas/${file}`, import.meta.url), 'utf8'));
  return (name) => {
    const f = atlas.frames[name];
    return f ? { l: -f.ax / atlas.scale, r: (f.w - f.ax) / atlas.scale, t: f.ay / atlas.scale, b: (f.h - f.ay) / atlas.scale } : null;
  };
};
const boxOf = atlasBox('env.json');
const boxHi = atlasBox('env@2x.json');
const plan = buildPlan(SIZE, boxOf);
const distance = (size, it) => it.wy - lowEdgeY(size, it.wx) - SHOW;
const average = (items, value) => items.reduce((sum, it) => sum + value(it), 0) / items.length;
const close = (a, b, message = '') => assert.ok(Math.abs(a - b) < 1e-7, `${message}: ${a} ≠ ${b}`);
const building = (it) => /^ENV_(TOWERE|CASTLE|HOUSE)/.test(it.name);
const overlaps = (a, b) => {
  const ab = boxOf(a.name), bb = boxOf(b.name);
  return a.wx + ab.l * a.scale < b.wx + bb.r * b.scale && a.wx + ab.r * a.scale > b.wx + bb.l * b.scale
    && a.wy - ab.t * a.scale < b.wy + bb.b * b.scale && a.wy + ab.b * a.scale > b.wy - bb.t * b.scale;
};

for (const size of SIZES) {
  test(`${size}：完整摆放表确定性，所有非土崖项显式含 scale，按真实 wy 排序`, () => {
    const p = buildPlan(size, boxOf);
    assert.deepEqual(p, buildPlan(size, boxOf));
    for (const list of [p.back, p.front]) {
      for (const [index, it] of list.entries()) {
        assert.ok(Number.isFinite(it.scale) && it.scale > 0);
        assert.equal(it.depth, it.wy);
        if (index) assert.ok(it.wy >= list[index - 1].wy);
        if (!plant(it)) assert.equal(it.scale, 3, `${it.name} 不应免于三倍放大`);
      }
    }
  });

  test(`${size}：真实 1× / @2x 图集完整缩放包围盒不越过前沿 + 土崖露出量`, () => {
    for (const box of [boxOf, boxHi]) {
      const p = buildPlan(size, box);
      assert.ok(p.front.length > 50);
      for (const it of p.front) {
        const b = box(it.name);
        const xm = Math.min(Math.max(0, it.wx + b.l * it.scale), it.wx + b.r * it.scale);
        assert.ok(it.wy - b.t * it.scale >= lowEdgeY(size, xm) + SHOW, `${size}: ${it.name} scale=${it.scale} 越线`);
        // 落地影也不能跨进地图；其宽度略大于树冠宽度。
        const rx = Math.max(2, (b.r - b.l) * 0.55) * it.scale;
        const sx = Math.min(Math.max(0, it.wx - rx), it.wx + rx);
        assert.ok(it.wy - 2 * it.scale - rx * 0.5 >= lowEdgeY(size, sx) + SHOW);
      }
    }
  });
}

test('土崖：仍为原格坐标的两条前沿 N−1 段 + 南角，不参与三倍放大', () => {
  assert.equal(plan.cliffs.length, 2 * (SIZE - 1) + 1);
  for (let i = 0; i < SIZE - 1; i++) {
    const pair = plan.cliffs.slice(i * 2, i * 2 + 2);
    assert.deepEqual(pair[0].at, tileCenter(i, SIZE - 1));
    assert.deepEqual(pair[1].at, tileCenter(SIZE - 1, i));
    for (const cliff of pair) assert.equal(cliff.scale ?? 1, 1);
  }
  assert.equal(plan.cliffs.at(-1).name, 'ENV_CLIFF_S_na_00');
  assert.deepEqual(plan.cliffs.at(-1).at, tileCenter(SIZE - 1, SIZE - 1));
});

test('林中聚落：建筑数量不减，六种居民各一位在门前，遗迹与住屋相邻而非单独展台', () => {
  for (const size of SIZES) {
    const p = buildPlan(size, boxOf), marks = p.back.filter((it) => it.scene);
    const buildings = marks.filter(building), people = marks.filter((it) => /ENV_FOLK/.test(it.name));
    assert.ok(buildings.length >= 13);
    assert.equal(people.length, 6);
    assert.equal(new Set(people.map((it) => it.name)).size, 6);
    for (const it of marks) {
      const inside = Math.abs(it.wx) / HALF_W + Math.abs(it.wy - size * HALF_H) / HALF_H <= size;
      assert.ok(!inside, `${size}: ${it.name} 落地点在地图内`);
      if (!plant(it)) assert.equal(it.scale, 3);
    }
    const work = marks.filter((it) => building(it) || /STALL/.test(it.name));
    for (const person of people) {
      assert.ok(work.some((it) => Math.hypot(it.wx - person.wx, it.wy - person.wy) < 190 && person.wy > it.wy), '居民应在门前/维修摊旁，而非散列空场');
    }
    for (const prefix of ['FOLK', 'CART', 'VAN', 'CAR', 'GIANT', 'HOUSE', 'TOWERE', 'CASTLE']) {
      assert.ok(marks.some((it) => it.name.startsWith(`ENV_${prefix}`) && it.scale === 3), prefix);
    }
    const head = p.glows[0], tower = buildings.find((it) => /TOWERE/.test(it.name));
    assert.ok(buildings.some((it) => Math.hypot(it.wx - head.wx, it.wy - head.wy) < 550));
    assert.ok(Math.hypot(tower.wx - head.wx, tower.wy - head.wy) < 1150, '巨像沿石堡林带连续分布');
    for (const focal of [tower, buildings.find((it) => /CASTLE/.test(it.name))]) {
      const frameX = (focal === tower ? -1 : 1) * size * HALF_W / 2;
      assert.ok(Math.hypot(focal.wx - frameX, focal.wy - size * HALF_H / 2) < 1000, '聚落不能被避让算法远迁出镜头');
      assert.ok(buildings.some((it) => it !== focal && Math.hypot(it.wx - focal.wx, it.wy - focal.wy) < 650), '主楼身边仍有住屋');
    }
    // 按落地足迹而非整张 sprite 判撞；允许前后屋顶投影重合，车不占墙体。
    for (const ruin of [...buildings, ...marks.filter((it) => /ENV_(VAN|CAR01|CART|GIANT)/.test(it.name))]) for (const house of buildings) {
      if (ruin === house) continue;
      const r = boxOf(ruin.name), b = boxOf(house.name);
      const dx = ((r.r - r.l) * ruin.scale + (b.r - b.l) * house.scale) * 0.27;
      const dy = (r.b * ruin.scale + b.b * house.scale) * 0.65;
      assert.ok(Math.abs(ruin.wx - house.wx) >= dx || Math.abs(ruin.wy - house.wy) >= dy, `${size}: ${ruin.name} 与 ${house.name} 落地足迹相撞`);
    }
    assert.ok(p.clearings.length >= 5);
    assert.ok(p.clearings.every((cl) => cl[4] === 'path' && cl[2] <= 110 && cl[3] <= 65), '只有零碎村道路色，不铺大广场');
    assert.deepEqual(p.glows, [head]);
  }
});

test('建筑与巨像被连续密林前后掩映，仅留眼睛识别核心而非整张剪影空洞', () => {
  for (const size of SIZES) {
    const p = buildPlan(size, boxOf), plants = p.back.filter(plant);
    for (const mark of p.back.filter((it) => building(it) || /GIANTHEAD/.test(it.name))) {
      const nearby = plants.filter((it) => Math.hypot(it.wx - mark.wx, it.wy - mark.wy) < 400);
      assert.ok(nearby.length >= 20, `${size}: ${mark.name} 周围不能清成展台`);
      const layered = plants.filter((it) => overlaps(it, mark));
      assert.ok(layered.some((it) => it.wy < mark.wy), `${size}: ${mark.name} 后面要有树`);
      assert.ok(layered.some((it) => it.wy > mark.wy), `${size}: ${mark.name} 底部/边侧要有前景冠层`);
    }
    const head = p.glows[0], b = boxOf(head.name), width = (b.r - b.l) * head.scale;
    const left = head.wx - width * 0.18, right = head.wx + width * 0.18;
    const top = head.wy - b.t * head.scale * 0.54, bottom = head.wy - b.t * head.scale * 0.36;
    for (const it of plants.filter((it) => it.wy > head.wy)) {
      const a = boxOf(it.name);
      assert.ok(it.wx + a.r * it.scale <= left || it.wx + a.l * it.scale >= right || it.wy - a.t * it.scale >= bottom || it.wy + a.b * it.scale <= top, '巨像眼部不能被前景植物完全盖住');
    }
    const frontBase = plants.filter((it) => it.wy > head.wy && Math.hypot(it.wx - head.wx, it.wy - head.wy) < 400);
    assert.ok(frontBase.length >= 15, '巨像侧边和基部仍须扎在真实森林里');
  }
});

test('前沿低矮而远处渐大，植物尺度 / 高度错落且远林以三倍为中心变化', () => {
  for (const size of SIZES) {
    const p = buildPlan(size, boxOf);
    const plants = p.front.filter(plant);
    const near = plants.filter((it) => distance(size, it) < 100);
    const middle = plants.filter((it) => distance(size, it) >= 140 && distance(size, it) < 300);
    const far = plants.filter((it) => distance(size, it) >= 400);
    assert.ok(near.length >= 5 && middle.length >= 5 && far.length >= 50, `${size}: 需有连续三档植被`);
    assert.ok(average(near, (it) => it.scale) < 1.2);
    assert.ok(average(middle, (it) => it.scale) > average(near, (it) => it.scale) + 0.35);
    assert.ok(average(far, (it) => it.scale) > average(middle, (it) => it.scale) + 0.5);
    for (const group of [near, middle, far]) {
      const heights = group.map((it) => boxOf(it.name).t * it.scale);
      assert.ok(Math.max(...heights) - Math.min(...heights) > 10, `${size}: 高度不能齐平`);
      assert.ok(new Set(group.map((it) => it.scale.toFixed(2))).size >= 5);
    }
    const distant = [...far, ...p.back.filter(plant)];
    assert.ok(distant.every((it) => it.scale >= 2.3 && it.scale <= 3.6));
    assert.ok(Math.abs(average(distant, (it) => it.scale) - 3) < 0.12);
  }
});

test('32 格林带恢复茂密冠层：XS 至少 1800 株、XL 数千，密度有上下界并保留自然抖动', () => {
  for (const size of SIZES) {
    const p = buildPlan(size, boxOf), woodland = [...p.back, ...p.front].filter((it) => !it.scene);
    const plants = woodland.filter(plant), cells = (size + 64) ** 2 - size ** 2;
    assert.ok(plants.length >= cells * 0.30 && plants.length <= cells * 0.48, `${size}: ${plants.length} 株不能过稀或堆满每格`);
    if (size === 16) assert.ok(plants.length >= 1800 && plants.length <= 2800);
    if (size === 128) assert.ok(plants.length >= 6000 && plants.length <= 9000);
    assert.ok(p.front.filter((it) => /BUSH/.test(it.name) && distance(size, it) < 125).length >= size, '前沿加密低灌木接住远林');
    const lim = (size + 64) * HALF_W + 64;
    assert.ok(woodland.some((it) => Math.abs(it.wx) > (size + 40) * HALF_W));
    for (const it of woodland) assert.ok(Math.abs(it.wx) <= lim && Math.abs(it.wy) <= lim);
    assert.ok(woodland.filter((it) => Math.abs(it.wx / HALF_W - Math.round(it.wx / HALF_W)) > 0.25).length > woodland.length * 0.35);
    assert.ok(woodland.filter((it) => Math.abs(it.wy / (2 * HALF_H) - Math.round(it.wy / (2 * HALF_H))) > 0.2).length > woodland.length * 0.45);
    const sample = p.back.filter((it) => plant(it) && !it.scene).filter((_, index) => index % 29 === 0);
    const overlapping = sample.filter((it) => plants.some((other) => other !== it && overlaps(it, other)));
    assert.ok(overlapping.length >= sample.length * 0.9, '树冠应自然相接，不能变成逐棵展陈');
  }
});

test('旧图集缺少某些景物时只跳过缺件，图集缺失或传错时安全退回', () => {
  const partial = buildPlan(32, (name) => /GIANT|CASTLE/.test(name) ? null : boxOf(name));
  assert.ok(!partial.back.some((it) => /GIANT|CASTLE/.test(it.name)));
  const sparse = buildPlan(16, (name) => /BUSH|TREE0[234]/.test(name) ? null : boxOf(name));
  assert.ok([...sparse.back, ...sparse.front].every((it) => !/BUSH|TREE0[234]/.test(it.name)));
  const none = createEnvScene({ atlas: null, size: SIZE });
  assert.equal(none.ready, false);
  assert.equal(none.drawBack({}, 1, 0, 0, 100, 100), 0);
  assert.equal(none.drawFront({}, 1, 0, 0, 100, 100), 0);
  const wrong = createEnvScene({ atlas: { has: () => false }, size: SIZE });
  assert.equal(wrong.drawBack({}, 1, 0, 0, 100, 100), 0);
});

// 只记录 Canvas 几何调用，不需要 DOM / 原生 canvas；atlas.draw 的输入就是实际渲染契约。
function context() {
  return {
    images: [], sprites: [], gradients: [],
    save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
    rect() {}, clip() {}, translate() {}, scale() {}, stroke() {}, fillRect() {},
    drawImage(...args) { this.images.push(args); },
    createRadialGradient(...args) { this.gradients.push(args); return { addColorStop() {} }; },
  };
}
function sceneAt(size) {
  const canvases = [];
  const atlas = {
    has: (name) => Boolean(boxOf(name)), box: boxOf,
    draw(ctx, name, scale, dx, dy) { ctx.sprites.push({ name, scale, dx, dy }); },
  };
  const makeCanvas = (width, height) => {
    const ctx = context();
    const canvas = { width, height, getContext: () => ctx, ctx };
    canvases.push(canvas);
    return canvas;
  };
  return { scene: createEnvScene({ atlas, size, makeCanvas }), atlas, canvases };
}

test('逐件绘制：sprite / 落地影均乘 item.scale，土崖保持 1×，辉光中心与半径跟随巨像', () => {
  const size = 16, s = 0.8, ox = 6000, oy = 6000;
  const p = buildPlan(size, boxOf), { scene } = sceneAt(size);
  const back = context(), front = context();
  scene.drawBack(back, s, ox, oy, 16000, 16000);
  scene.drawFront(front, s, ox, oy, 16000, 16000);
  const verify = (ctx, items) => {
    assert.equal(ctx.sprites.length, items.length);
    items.forEach((it, i) => {
      const draw = ctx.sprites[i];
      assert.equal(draw.name, it.name);
      close(draw.scale, s * (it.scale ?? 1));
      close(draw.dx, (it.wx ?? it.at[0]) * s + ox);
      close(draw.dy, (it.wy ?? it.at[1]) * s + oy);
    });
  };
  verify(back, p.back);
  verify(front, [...p.cliffs, ...p.front]);
  for (const [ctx, items] of [[back, p.back], [front, p.front]]) {
    assert.equal(ctx.images.length, items.length);
    items.forEach((it, index) => {
      const b = boxOf(it.name), rx = Math.max(2, (b.r - b.l) * 0.55) * it.scale * s;
      const [, x, y, w, h] = ctx.images[index];
      close(x, it.wx * s + ox - rx);
      close(y, it.wy * s + oy - 2 * it.scale * s - rx * 0.5);
      close(w, rx * 2); close(h, rx);
    });
  }
  const head = p.glows[0], b = boxOf(head.name);
  const cx = head.wx * s + ox, cy = head.wy * s + oy - b.t * head.glow[1] * head.scale * s;
  const glow = front.gradients.find((args) => args[0] === cx && args[1] === cy);
  assert.ok(glow);
  close(glow[5], b.t * head.glow[2] * head.scale * s);
});

test('画外裁剪：锚点和 1× 框在视口外，但三倍剪影从任意边进入时仍绘制', () => {
  const { scene } = sceneAt(16), head = buildPlan(16, boxOf).glows[0], b = boxOf(head.name);
  const positions = [[-b.r * 1.5, 100], [200 - b.l * 1.5, 100], [100, -b.b * 1.5], [100, 200 + b.t * 1.5]];
  for (const [x, y] of positions) {
    const ctx = context();
    scene.drawBack(ctx, 1, x - head.wx, y - head.wy, 200, 200);
    assert.ok(ctx.sprites.some((it) => it.name === head.name), `进入视口 (${x}, ${y}) 时误裁`);
  }
  const outside = context();
  scene.drawBack(outside, 1, -100000, -100000, 200, 200);
  assert.equal(outside.sprites.length, 0);
});

test('低缩放烘焙：与逐件绘制使用同一几何，完整边界不截断，切档复用且限制内存', () => {
  for (const size of [16, 128, 512]) {
    const p = buildPlan(size, boxOf), { scene, canvases, atlas } = sceneAt(size);
    const s = BAKE_BELOW - 0.01, ox = 710, oy = 360;
    const back = context(), front = context();
    scene.drawBack(back, s, ox, oy, 1280, 720);
    scene.drawFront(front, s, ox, oy, 1280, 720);
    const layers = canvases.filter((c) => c.ctx.sprites.length);
    assert.equal(layers.length, 2);
    for (const [ctx, items] of [[back, p.back], [front, [...p.cliffs, ...p.front]]]) {
      const [canvas, x, y, w, h] = ctx.images[0];
      assert.ok(canvas.width <= 4096 && canvas.height <= 4096);
      assert.ok(canvas.width * canvas.height <= 4 * 1024 * 1024);
      const ratio = w / canvas.width;
      close(h / canvas.height, ratio);
      if (size === 16) assert.ok(ratio <= 1, '小图在逐件/烘焙临界档不能把低分辨率位图再放大而糊掉石墙与树冠');
      assert.equal(canvas.ctx.sprites.length, items.length);
      for (const [index, it] of items.entries()) {
        const draw = canvas.ctx.sprites[index], b = boxOf(it.name);
        close(draw.scale * ratio, (it.scale ?? 1) * s, it.name);
        close(x + draw.dx * ratio, (it.wx ?? it.at[0]) * s + ox);
        close(y + draw.dy * ratio, (it.wy ?? it.at[1]) * s + oy);
        assert.ok(draw.dx + b.l * draw.scale >= 0 && draw.dx + b.r * draw.scale <= canvas.width);
        assert.ok(draw.dy - b.t * draw.scale >= 0 && draw.dy + b.b * draw.scale <= canvas.height);
      }
      for (const [, sx, sy, sw, sh] of canvas.ctx.images) {
        assert.ok(sx >= 0 && sy >= 0 && sx + sw <= canvas.width && sy + sh <= canvas.height, '落地影不能在烘焙边界被裁掉');
      }
    }
    const count = canvases.length;
    const next = context();
    scene.drawBack(next, 0.12, 510, 230, 1280, 720);
    assert.equal(canvases.length, count, '连续缩放不应反复分配烘焙画布');
    assert.equal(next.images[0][0], back.images[0][0]);
    close(next.images[0][3] / back.images[0][3], 0.12 / s);
    if (size === 16) {
      scene.setAtlas(atlas);
      scene.drawBack(context(), 0.12, 0, 0, 1280, 720);
      assert.equal(canvases.length, count + 2, '图集更新后必须重建两层烘焙');
    }
  }
});
