"""森林收回的旧机工文明：旧石基上的石木聚落与青铜巨像遗迹。

同一种砂灰石、深木梁、氧化青铜被反复修缮使用；居民在此居住、修理与储粮。
TOWERE 是远大于民居的平顶蓄水石堡；CASTLE 是同系的小堡门院。
模型保持原生尺寸，运行时负责统一缩放；镜头在 +x、-y，锚点 = 落地中心。
守林巨像和车辆保留原有几何轮廓，仅统一材质。
"""
import math

from mathutils import Matrix, Vector

import common as C
import models as M

U = M.U
V = M.V
ell = M.ell
_log = M._log
_blk = M._blk
_panel = M._panel
_extrude = M._extrude
_lathe = M._lathe
_frame = M._frame

X_AX, Y_AX, Z_AX = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
FRONT_N = Vector((0, -1, 0))  # -y 面（迎光）
SIDE_N = Vector((1, 0, 0))    # +x 面（背光）


# ---------- 材质 ----------

def _mats(key, pal):
    env = pal['env']
    t = env['town']
    return {
        'plaster': C.stone(f'{key}_plaster', t['plaster_e'], speck_amount=0.012, rough=0.82, bump=0.018),
        'plaster_w': C.stone(f'{key}_plaster_w', t['plaster_w'], speck_amount=0.012, rough=0.82, bump=0.018),
        'stone': C.stone(f'{key}_stone', t['stone_e'][1], speck_amount=0.02, rough=0.82, bump=0.025),
        'castle': C.stone(f'{key}_castle', t['castle'][0], speck_amount=0.018, rough=0.82, bump=0.025),
        'castle2': C.stone(f'{key}_castle2', t['castle'][1], speck_amount=0.018, rough=0.82, bump=0.025),
        'wood': C.principled(f'{key}_wood', t['wood_e'], rough=0.78, spec=0.25),
        'wood2': C.principled(f'{key}_wood2', t['wood_e2'], rough=0.78, spec=0.25),
        'trim': _patina(f'{key}_trim', t['trim'], t['patina'][1], t['rust'], scale=3.0),
        'sage': C.principled(f'{key}_sage', t['sage'], rough=0.8, spec=0.2),
        'dark': C.principled(f'{key}_dark', '#344740', rough=0.86, spec=0.15),
        'glass': C.principled(f'{key}_glass', t['glass'], rough=0.48, spec=0.3, coat=0.08),
        'leaf': C.felt(f'{key}_leaf', *env['canopy']['bush'], 14 * U, z_low=0.0, sheen=0.6, sheen_tint=env['sheen'], bump=0.14),
        'moss': C.felt(f'{key}_moss', *env['town']['moss'], 200 * U, z_low=0.0, sheen=0.5, sheen_tint=env['sheen'], bump=0.12),
        'skin': C.principled(f'{key}_skin', t['skin'], rough=0.6, spec=0.3),
        'hair': C.principled(f'{key}_hair', t['hair'], rough=0.7, spec=0.3),
        'straw': C.principled(f'{key}_straw', t['straw'], rough=0.8, spec=0.2),
        'water': C.principled(f'{key}_water', t['water'], rough=0.08, spec=0.8, coat=0.6, emit=0.25, emit_color=t['water']),
        'flower': C.principled(f'{key}_flower', env['flowers'][1], rough=0.5, spec=0.3),
    }


def _color(key, hexc, rough=0.76):
    return C.principled(f'{key}', hexc, rough=rough, spec=0.25)


def _patina(name, c_a, c_b, rust, scale=5.0):
    """铜绿：两档青绿 + 锈斑（物体坐标噪声），带一点金属感与凹凸。"""
    m = C.principled(name, c_a, rough=0.74, spec=0.3, metallic=0.08)
    nt = m.node_tree
    b = nt.nodes['Principled BSDF']
    tc = nt.nodes.new('ShaderNodeTexCoord')
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.36
    ramp.color_ramp.elements[0].color = C.rgb(c_a)
    ramp.color_ramp.elements[1].position = 0.6
    ramp.color_ramp.elements[1].color = C.rgb(c_b)
    e = ramp.color_ramp.elements.new(0.74)
    e.color = C.rgb(rust)
    nt.links.new(C._noise(nt, tc.outputs['Object'], scale, 4.0, 0.62), ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], b.inputs['Base Color'])
    bmp = nt.nodes.new('ShaderNodeBump')
    bmp.inputs['Strength'].default_value = 0.12
    bmp.inputs['Distance'].default_value = 0.006
    nt.links.new(C._noise(nt, tc.outputs['Object'], 30.0, 3.0, 0.6), bmp.inputs['Height'])
    nt.links.new(bmp.outputs['Normal'], b.inputs['Normal'])
    return m


def _onto(name, p, n, radii, mat, parent, seg=18, rings=9):
    """贴在表面上的扁椭球（苔藓 / 锈斑 / 铆钉）：薄轴沿法线 n。"""
    u, v, n = _frame(n)
    return ell(name, radii, tuple(p), mat, parent, quat=Matrix((u, v, n)).transposed().to_quaternion(), seg=seg, rings=rings)


# ---------- 旧石基、平顶住屋与蓄水堡 ----------

def _window(key, c, u, n, w, h, m, parent):
    """石过梁、深木窗框与灰绿旧玻璃，窗洞比饰边更重要。"""
    _panel(f'{key}_frame', c + n * 0.8, u, n, w + 3, h + 3, 2.4, m['wood'], parent, bevel=0.5)
    _panel(f'{key}_glass', c + n * 2.1, u, n, w, h, 0.8, m['glass'], parent, bevel=0.25)
    _panel(f'{key}_mullion', c + n * 2.7, u, n, 1.5, h, 0.8, m['wood'], parent, bevel=0.2)
    _panel(f'{key}_lintel', c + n * 1.2 + Z_AX * (h / 2 + 2.5), u, n, w + 6, 3.5, 4, m['castle2'], parent, bevel=0.6)
    _panel(f'{key}_sill', c + n * 1.5 - Z_AX * (h / 2 + 1.5), u, n, w + 5, 2.2, 4, m['stone'], parent, bevel=0.6)


def _door(key, x, y, z, w, h, m, parent):
    c = Vector((x, y, z + h / 2))
    _panel(f'{key}_frame', c, X_AX, FRONT_N, w + 5, h + 3, 3, m['castle2'], parent, bevel=0.8)
    _panel(f'{key}_leaf', c + FRONT_N * 1.7, X_AX, FRONT_N, w, h, 1.2, m['wood'], parent, bevel=0.4)
    for i in (-1, 1):
        _panel(f'{key}_strap{i}', c + FRONT_N * 2.5 + Z_AX * i * h * 0.3, X_AX, FRONT_N, w - 1, 1.5, 0.8, m['trim'], parent, bevel=0.2)
    _panel(f'{key}_handle', c + Vector((w * 0.27, -2.8, -1)), X_AX, FRONT_N, 1.3, 3, 1.1, m['trim'], parent, bevel=0.4)


def _masonry(key, c, u, n, width, height, m, root):
    """少量大块错缝石，局部保留灰浆面，避免贴满小砖噪点。"""
    for row in range(max(1, int(height / 9))):
        for col in range(max(1, int(width / 14))):
            x = -width / 2 + 7 + col * 14 + (5 if row % 2 else 0)
            if x + 6 > width / 2 or (row + col) % 3 == 1:
                continue
            p = Vector(c) + u * x + Z_AX * (4 + row * 9) + n * 0.6
            _panel(f'{key}_{row}_{col}', p, u, n, 12, 7, 1.2, m['castle2'] if (row + col) % 3 else m['plaster_w'], root, bevel=0.6)


def _coping(key, x, y, hx, hy, z, m, root):
    """低女儿墙、厚石压顶、修补的屋面石板；不是彩色装饰边。"""
    _blk(f'{key}_deck', (2 * hx + 3, 2 * hy + 3, 3.5), (x, y, z), m['stone'], root, bevel=0.7)
    for s in (-1, 1):
        _blk(f'{key}_parapetx{s}', (3.5, 2 * hy - 3.5, 5), (x + s * hx, y, z + 3), m['plaster_w'], root, bevel=0.5)
        _blk(f'{key}_parapety{s}', (2 * hx + 3, 3.5, 5), (x, y + s * hy, z + 3), m['plaster_w'], root, bevel=0.5)
        _blk(f'{key}_capx{s}', (5, 2 * hy - 5, 2), (x + s * hx, y, z + 6), m['castle2'], root, bevel=0.6)
        _blk(f'{key}_capy{s}', (2 * hx + 5, 5, 2), (x, y + s * hy, z + 6), m['castle2'], root, bevel=0.6)
    for i, (dx, dy) in enumerate(((-0.5, -0.45), (0.22, 0.32), (0.44, -0.35))):
        _blk(f'{key}_repair{i}', (hx * 0.6, hy * 0.56, 0.7), (x + dx * hx, y + dy * hy, z + 2.2), m['plaster_w'], root, bevel=0.2)


def _vine(key, x, y, z, m, root):
    for i in range(4):
        _onto(f'{key}_{i}', Vector((x + math.sin(i * 1.9) * 2, y, z - i * 4)), FRONT_N,
              (3.8 - i * 0.45, 3.5, 1.0), m['moss'], root, seg=12, rings=6)


def _trough(key, x, y, z, w, d, h, m, root):
    """水面低于厚石壁的真实敞口槽，不把蓝色面板贴在实心盒顶。"""
    _blk(f'{key}_bottom', (w, d, 2), (x, y, z + 1), m['stone'], root, bevel=0.6)
    for s in (-1, 1):
        _blk(f'{key}_sidex{s}', (2.5, d - 5, h - 2), (x + s * (w / 2 - 1.25), y, z + (h + 2) / 2), m['stone'], root, bevel=0.5)
        _blk(f'{key}_sidey{s}', (w, 2.5, h - 2), (x, y + s * (d / 2 - 1.25), z + (h + 2) / 2), m['stone'], root, bevel=0.5)
    _blk(f'{key}_water', (w - 5, d - 5, 0.5), (x, y, z + h - 2), m['water'], root, bevel=0.2)


def _raincatcher(key, hx, hy, z, m, root):
    """青铜落水管通向旧石储水槽，屋顶设施属于同一修缮文化。"""
    _log(f'{key}_gutter', (hx + 2, -hy, z), (hx + 2, hy - 3, z), 1.5, m['trim'], root, seg=10)
    _log(f'{key}_downpipe', (hx + 3, hy - 4, z), (hx + 3, hy - 4, 10), 1.3, m['trim'], root, seg=10)
    _trough(f'{key}_cistern', hx + 4, hy - 4, 2.5, 13, 13, 9, m, root)


def _battlements(key, x, y, hx, hy, z, m, parent):
    """厚石檐口与方形垛口，檐下暗缝使塔墙读成真实厚度。"""
    _coping(key, x, y, hx, hy, z, m, parent)
    for sx in (-1, 1):
        for sy in (-1, 1):
            _blk(f'{key}_merlon{sx}{sy}', (7, 7, 6), (x + sx * (hx - 2), y + sy * (hy - 2), z + 8), m['castle'], parent, bevel=0.8)


def _courtyard(spec, pal, root, rnd):
    """贯通拱门、厚墙方塔与旧石铺地；巨堡有高主堡，小堡只是门院。"""
    key = f'env_{spec["key"]}'
    m = _mats(key, pal)
    hx, hy, wall, tower = (spec[k] for k in ('hx', 'hy', 'wall', 'tower'))
    a = spec['turret']
    z0, gate_r, spring = 4, spec['gate'], spec['spring']
    _blk(f'{key}_plinth', (2 * hx + 2 * a + 8, 2 * hy + 2 * a + 8, 5), (0, 0, 2.5), m['castle2'], root, bevel=3)
    _blk(f'{key}_court', (2 * hx - 10, 2 * hy - 10, 1.5), (0, 0, 5.6), m['plaster_w'], root, bevel=2)
    # 正面墙沿拱弧拉伸：不是贴上去的黑色圆片，能看到门洞内的地面。
    prof = [(-hx, wall), (hx, wall), (hx, 0), (gate_r, 0)]
    prof += [(gate_r * math.cos(i * math.pi / 12), spring + gate_r * math.sin(i * math.pi / 12)) for i in range(13)]
    prof += [(-gate_r, 0), (-hx, 0)]
    gate = _extrude(f'{key}_gatewall', prof, -4, 4, m['castle'], root, loc=(0, -hy, z0))
    gate.rotation_euler.z = math.pi / 2
    for s in (-1, 1):
        _blk(f'{key}_side{s}', (8, 2 * hy, wall), (s * hx, 0, z0 + wall / 2), m['castle'], root, bevel=1.6)
    _blk(f'{key}_back', (2 * hx, 8, wall), (0, hy, z0 + wall / 2), m['castle'], root, bevel=1.6)
    # 低矮拱门压边，用少量大块石，不刻密集砖纹。
    for i in range(9):
        th = (i + 0.5) * math.pi / 9
        r = gate_r + 2
        _blk(f'{key}_arch{i}', (4.2, 3.4, r * math.pi / 9 + 0.5),
             (r * math.cos(th), -hy - 4.5, z0 + spring + r * math.sin(th)), m['castle2'], root, bevel=0.65,
             euler=(0, -math.degrees(th), 0))
    for s in (-1, 1):
        _blk(f'{key}_jamb{s}', (4, 3.4, spring), (s * (gate_r + 2), -hy - 4.5, z0 + spring / 2), m['castle2'], root, bevel=0.8)
    for s in (-1, 1):
        _blk(f'{key}_rimf{s}', (2 * hx, 10, 3), (0, s * hy, z0 + wall), m['castle2'], root, bevel=1)
        _blk(f'{key}_rims{s}', (10, 2 * hy, 3), (s * hx, 0, z0 + wall), m['castle2'], root, bevel=1)
        for i in range(5):
            x = -hx * 0.72 + i * hx * 0.36
            _blk(f'{key}_merlon{s}_{i}', (8, 6, 4.5), (x, s * hy, z0 + wall + 3), m['castle'], root, bevel=1)
    for sx in (-1, 1):
        for sy in (-1, 1):
            x, y = sx * hx, sy * hy
            h = tower + (3 if sy > 0 else 0)
            _blk(f'{key}_tower{sx}{sy}', (2 * a, 2 * a, h), (x, y, z0 + h / 2), m['castle'], root, bevel=2.4)
            _battlements(f'{key}_top{sx}{sy}', x, y, a, a, z0 + h, m, root)
            if sy < 0:
                _window(f'{key}_wf{sx}', Vector((x, y - a, z0 + h * 0.52)), X_AX, FRONT_N, 6, 11, m, root)
            if sx > 0:
                _window(f'{key}_ws{sy}', Vector((x + a, y, z0 + h * 0.52)), Y_AX, SIDE_N, 6, 11, m, root)
    # 墙基局部错缝石、风化墩与垂藤，而不是盆栽装点的空院。
    for sx in (-1, 1):
        for sy in (-1, 1):
            _masonry(f'{key}_quoin{sx}{sy}', (sx * hx, sy * hy - a - 0.2, z0), X_AX, FRONT_N, a * 2 - 2, tower - 5, m, root)
    _masonry(f'{key}_sideblocks', (hx + 4.2, 0, z0), Y_AX, SIDE_N, hy * 1.5, wall - 8, m, root)
    for i in range(3):
        _blk(f'{key}_step{i}', (gate_r * 2 + 7, 9, 1.8), (0, -hy - a - 1 + i * 7, 1.8 + i), m['stone'], root, bevel=0.7)
    for i, x in enumerate((-hx * 0.65, hx * 0.58)):
        _vine(f'{key}_vine{i}', x, -hy - 4.8, wall + z0, m, root)
    _trough(f'{key}_oldtrough', -hx * 0.45, -hy * 0.1, 6, 24, 16, 8, m, root)
    for i in range(3):
        ell(f'{key}_courtmoss{i}', (8, 5, 1.2), (hx * 0.28 + i * 5, hy * 0.1 + i * 3, 7), m['moss'], root, seg=14, rings=6)
    if spec.get('keep'):
        kh = spec['keep']
        kx, ky = 7, hy * 0.35
        kw, kd = hx * 0.4, hy * 0.47
        _blk(f'{key}_keep', (kw * 2, kd * 2, kh), (kx, ky, z0 + kh / 2), m['castle'], root, bevel=1.8)
        _coping(f'{key}_keeptop', kx, ky, kw, kd, kh + z0, m, root)
        _masonry(f'{key}_keepstone', (kx, ky - kd - 0.2, z0), X_AX, FRONT_N, kw * 2 - 4, kh - 5, m, root)
        for x in (-kw * 0.48, kw * 0.48):
            _window(f'{key}_keepwindow{x}', Vector((kx + x, ky - kd - 1, kh * 0.75)), X_AX, FRONT_N, 8, 20, m, root)
        _window(f'{key}_keepside', Vector((kx + kw, ky, kh * 0.78)), Y_AX, SIDE_N, 9, 22, m, root)
        # 蓄水堡顶的大石池及旧铜输水管，不做尖塔或屋顶机箱。
        _trough(f'{key}_reservoir', kx, ky, kh + 5.5, kw * 1.3, kd * 1.2, 9, m, root)
        _log(f'{key}_watermain', (kx + kw + 2, ky, kh + 4), (kx + kw + 2, ky, 18), 2.8, m['trim'], root, seg=12)
        _vine(f'{key}_keepvine', kx + kw - 4, ky - kd - 1.7, kh + 6, m, root)
        # 厚墙外侧的支墩，让大型堡垒在地面上有重量。
        for y in (-hy * 0.43, hy * 0.43):
            _blk(f'{key}_buttress{y}', (12, 12, wall * 0.72), (hx + 5, y, z0 + wall * 0.36), m['castle2'], root, bevel=1.0)
    else:
        # 小堡的后墙有木修缮廊，与巨堡的高主堡轮廓区别开。
        _blk(f'{key}_gallery', (hx * 1.18, 15, 3), (0, hy - 5, wall - 2), m['wood'], root, bevel=0.6)
        for x in (-hx * 0.46, hx * 0.46):
            _blk(f'{key}_gallerypost{x}', (3, 3, wall - 9), (x, hy - 10, (wall - 9) / 2 + 6), m['wood'], root, bevel=0.4)


def _tower_e(spec, pal, root, rnd):
    _courtyard(spec, pal, root, rnd)


def _studio(spec, pal, root, rnd):
    """旧石基上继续生活的住屋、小铺、机工坊、温室和储粮屋。"""
    key = f'env_{spec["key"]}'
    m = _mats(key, pal)
    hx, hy, h = spec['hx'], spec['hy'], spec['wall']
    role = spec['role']
    z0 = 7
    _blk(f'{key}_foundation', (2 * hx + 8, 2 * hy + 10, 8), (0, -1, 4), m['stone'], root, bevel=1.4)
    _masonry(f'{key}_baseblocks', (0, -hy - 6, 0), X_AX, FRONT_N, hx * 2 + 4, 8, m, root)
    _blk(f'{key}_body', (2 * hx, 2 * hy, h), (0, 0, z0 + h / 2), m['plaster_w'] if role == 'warehouse' else m['plaster'], root, bevel=1.2)
    # 厚石压頂与低女儿墙，古机铜材只用于真正的管件和五金。
    _coping(f'{key}_roof', 0, 0, hx + 1, hy + 1, z0 + h, m, root)
    _masonry(f'{key}_frontstone', (0, -hy - 0.1, z0), X_AX, FRONT_N, hx * 2 - 2, h - 3, m, root)
    _masonry(f'{key}_sidestone', (hx + 0.1, 0, z0), Y_AX, SIDE_N, hy * 2 - 2, h - 3, m, root)
    for s in (-1, 1):
        _blk(f'{key}_cornerbeam{s}', (3.3, 3.3, h - 1), (s * (hx - 2), -hy - 1.3, z0 + h / 2), m['wood'], root, bevel=0.4)
    _blk(f'{key}_lintelbeam', (hx * 2 - 3, 3.5, 3.5), (0, -hy - 1.4, z0 + h - 3), m['wood'], root, bevel=0.4)
    _door(f'{key}_door', -hx * 0.5, -hy - 1.0, z0, 11, min(23, h - 6), m, root)
    if role == 'warehouse':
        _door(f'{key}_loading', hx * 0.3, -hy - 1.5, z0, 20, h * 0.7, m, root)
        for i in range(2):
            ell(f'{key}_sack{i}', (4.5, 3.6, 6), (hx - 5 + i * 7, -hy - 8, z0 + 4.5), m['straw'], root, seg=12, rings=7)
            _log(f'{key}_sacktie{i}', (hx - 5 + i * 7, -hy - 8, z0 + 9), (hx - 5 + i * 7, -hy - 8, z0 + 11), 1.5, m['wood'], root, seg=8)
        _window(f'{key}_highvent', Vector((hx + 1, 0, z0 + h * 0.76)), Y_AX, SIDE_N, hy * 0.75, 5, m, root)
    else:
        _window(f'{key}_front', Vector((hx * 0.36, -hy - 1, z0 + h * 0.56)), X_AX, FRONT_N, hx * 0.64, h * 0.34, m, root)
        _window(f'{key}_side', Vector((hx + 1, 0, z0 + h * 0.55)), Y_AX, SIDE_N, hy * 0.85, h * 0.36, m, root)
    # 檐廊只有石板与旧木梁，居住文化一致而非整栋配色换皮。
    porch_h = min(h - 2, 26)
    _blk(f'{key}_porchslab', (hx * 1.8, 13, 2.7), (0, -hy - 6, z0 + porch_h), m['stone'], root, bevel=0.6)
    _blk(f'{key}_porchbeam', (hx * 1.8, 3, 3), (0, -hy - 11, z0 + porch_h - 2), m['wood'], root, bevel=0.4)
    for s in (-1, 1):
        _blk(f'{key}_post{s}', (3.3, 3.3, porch_h - 2), (s * hx * 0.78, -hy - 10, z0 + (porch_h - 2) / 2), m['wood'], root, bevel=0.5)
    if role == 'greenhouse':
        # 弧高仅八像素的桶形旧玻璃天棚，铜肋横跨屋面，不是现代机箱。
        radius, arch_z = hx * 0.76, z0 + h + 5
        profile = []
        for i in range(13):
            th = i * math.pi / 12
            profile.append((radius * math.cos(th), arch_z + 9 * math.sin(th)))
        roof = _extrude(f'{key}_curvedglass', profile, -hy * 0.73, hy * 0.73, m['glass'], root)
        roof.rotation_euler.z = math.pi / 2
        for j, y in enumerate((-hy * 0.73, 0, hy * 0.73)):
            for i in range(12):
                a0, a1 = i * math.pi / 12, (i + 1) * math.pi / 12
                _log(f'{key}_copperrib{j}_{i}', (radius * math.cos(a0), y, arch_z + 9 * math.sin(a0) + 0.5),
                     (radius * math.cos(a1), y, arch_z + 9 * math.sin(a1) + 0.5), 0.9, m['trim'], root, seg=8, bev=0)
        _log(f'{key}_ridge', (0, -hy * 0.77, arch_z + 9.6), (0, hy * 0.77, arch_z + 9.6), 1, m['trim'], root, seg=8)
    elif role == 'workshop':
        # 一枚回收齿轮和一件待修的青铜轴承，避免堆成碎零件。
        gx, gy, gz = hx * 0.35, -hy - 13, z0 + 10
        _log(f'{key}_gear', (gx, gy + 1, gz), (gx, gy - 1, gz), 7.5, m['trim'], root, seg=16, bev=0.4)
        _log(f'{key}_gearhub', (gx, gy - 1.1, gz), (gx, gy - 1.7, gz), 3.4, m['dark'], root, seg=12, bev=0)
        for i in range(10):
            th = i * math.tau / 10
            _blk(f'{key}_tooth{i}', (3, 3.5, 3), (gx + 7.6 * math.cos(th), gy, gz + 7.6 * math.sin(th)), m['trim'], root, bevel=0.3, euler=(0, -math.degrees(th), 0))
        _blk(f'{key}_bench', (19, 8, 2.5), (-5, -hy - 7, z0 + 10), m['wood2'], root, bevel=0.5)
        _log(f'{key}_bearing', (-8, -hy - 7, z0 + 14), (-2, -hy - 7, z0 + 14), 3.3, m['trim'], root, seg=12)
    elif role == 'dwelling':
        # 真正可居住的第二层，不再用屋顶机组伪装上层。
        ux, uy, uh = hx * 0.82, hy * 0.88, 25
        uz = z0 + h + 2
        _blk(f'{key}_upperfloor', (ux * 2, uy * 2, uh), (-2, 1, uz + uh / 2), m['plaster'], root, bevel=1.2)
        _coping(f'{key}_upperroof', -2, 1, ux + 1, uy + 1, uz + uh, m, root)
        _masonry(f'{key}_upperstone', (-2, 1 - uy - 0.1, uz), X_AX, FRONT_N, ux * 2 - 2, uh - 1, m, root)
        for i, x in enumerate((-ux * 0.55 - 2, ux * 0.55 - 2)):
            _window(f'{key}_upperwindow{i}', Vector((x, 1 - uy - 1, uz + uh * 0.56)), X_AX, FRONT_N, 10, 11, m, root)
        _window(f'{key}_upperside', Vector((ux - 1, 1, uz + uh * 0.54)), Y_AX, SIDE_N, 12, 12, m, root)
        _blk(f'{key}_upperbeam', (ux * 2 + 1, 3, 3), (-2, -uy - 0.4, uz + 1), m['wood'], root, bevel=0.4)
        _vine(f'{key}_uppervine', -ux + 4, -uy - 1.5, uz + uh + 2, m, root)
    elif role == 'shop':
        _blk(f'{key}_counter', (hx * 0.8, 8, 9), (hx * 0.3, -hy - 6, z0 + 4.5), m['wood2'], root, bevel=0.6)
        for i in range(2):
            _blk(f'{key}_crate{i}', (8, 6, 4), (hx * 0.13 + i * 9, -hy - 6, z0 + 11), m['wood'], root, bevel=0.4)
            for j in range(3):
                ell(f'{key}_goods{i}_{j}', (1.8, 1.5, 1.6), (hx * 0.13 + i * 9 - 2 + j * 2, -hy - 6, z0 + 13), m['straw'], root, seg=10, rings=5)
    _raincatcher(key, hx, hy, z0 + h + 3, m, root)
    _vine(f'{key}_ivy', -hx + 4, -hy - 2, z0 + h + 3, m, root)
    for i in range(2):
        _onto(f'{key}_roofmoss{i}', Vector((hx * (0.4 - i), hy * 0.7, z0 + h + 2.3)), Z_AX, (7, 3.5, 0.8), m['moss'], root, seg=12, rings=6)


def _house_e(spec, pal, root, rnd):
    _studio(spec, pal, root, rnd)


def _stall(spec, pal, root, rnd):
    """修补布篷的木货摊，石脚沿用聚落旧基座，无白条阳伞或售货亭饰边。"""
    key = f'env_{spec["key"]}'
    m = _mats(key, pal)
    cloth = _color(f'{key}_cloth', pal['env']['town']['cloth'][spec['cloth']], rough=0.95)
    _blk(f'{key}_foot', (28, 21, 2.8), (0, 0, 1.4), m['stone'], root, bevel=0.8)
    for i in range(4):
        _blk(f'{key}_board{i}', (5.2, 12, 10), (-8.3 + i * 5.5, -1, 7), m['wood2'], root, bevel=0.35)
    _blk(f'{key}_counter', (26, 16, 2), (0, -1, 13), m['wood'], root, bevel=0.6)
    _panel(f'{key}_brace', Vector((0, -7.5, 7.5)), X_AX, FRONT_N, 23, 2, 1, m['wood'], root, bevel=0.3)
    for s in (-1, 1):
        _blk(f'{key}_post{s}', (2.6, 2.6, 26), (s * 10.2, 6.8, 14.5), m['wood'], root, bevel=0.5)
        _log(f'{key}_stay{s}', (s * 10.2, 6.8, 27), (s * 10.2, -10, 23), 1, m['wood'], root, seg=8)
    _blk(f'{key}_canopy', (30, 23, 1.3), (0, -1, 26), cloth, root, bevel=0.4, euler=(10, 0, 0))
    _blk(f'{key}_patch', (6, 5, 0.35), (7, -4, 26.2), m['straw'], root, bevel=0.1, euler=(10, 0, 0))
    if spec['cloth'] == 0:
        for i in range(3):
            _blk(f'{key}_crate{i}', (6, 6, 4), (-7 + 7 * i, -1, 16), m['wood2'], root, bevel=0.4)
            ell(f'{key}_grain{i}', (2.5, 2, 1.5), (-7 + 7 * i, -1, 18), m['straw'], root, seg=12, rings=5)
    elif spec['cloth'] == 1:
        for i in range(3):
            _blk(f'{key}_herbtray{i}', (6, 7, 1.5), (-7 + 7 * i, -1, 15), m['wood2'], root, bevel=0.3)
            ell(f'{key}_herbs{i}', (2.6, 3, 1.6), (-7 + 7 * i, -1, 16.5), m['sage'], root, seg=12, rings=5)
        _log(f'{key}_bundle', (7, 5, 17), (7, 5, 21), 2.2, m['sage'], root, seg=10)
    else:
        _blk(f'{key}_supplychest', (9, 7, 6), (5, 0, 17), m['wood2'], root, bevel=0.6)
        for s in (-1, 1):
            _blk(f'{key}_chestband{s}', (1.2, 7.3, 6.3), (5 + s * 2.5, 0, 17), m['trim'], root, bevel=0.2)
        _log(f'{key}_jar', (-6, -2, 14), (-6, -2, 19), 2.3, m['stone'], root, seg=12, bev=0.5)


def _house_w(spec, pal, root, rnd):
    _studio(spec, pal, root, rnd)


def _castle(spec, pal, root, rnd):
    _courtyard(spec, pal, root, rnd)


# ---------- 人物 / 车辆 ----------

def _folk(spec, pal, root, rnd):
    """聚落居民 / 修理匠：粗布上衣、旧皮靴、皮包和软工帽。"""
    key = f'env_{spec["key"]}'
    m = _mats(key, pal)
    t = pal['env']['town']
    shirt = _color(f'{key}_shirt', t['folk'][spec['color']])
    pants = _color(f'{key}_pants', t['wood_e'])
    accent = _color(f'{key}_leather', t['wood_e2'], rough=0.9)
    for s in (-1, 1):
        _blk(f'{key}_boot{s}', (2.6, 4, 2.6), (s * 1.65, -0.8 + s * 0.3, 1.4), m['wood'], root, bevel=0.6)
        _log(f'{key}_leg{s}', (s * 1.65, s * 0.3, 2), (s * 1.45, 0, 7.5), 1.25, pants, root, seg=10, bev=0.55)
    _blk(f'{key}_hips', (5.6, 4, 3), (0, 0, 7), pants, root, bevel=1)
    _blk(f'{key}_shirt', (6.2, 4.8, 7), (0, 0, 11), shirt, root, bevel=1.8)
    _log(f'{key}_neck', (0, 0, 13), (0, 0, 15.5), 1.1, m['skin'], root, seg=12, bev=0.4)
    for s in (-1, 1):
        shoulder = Vector((s * 3.0, 0, 12.8))
        elbow = Vector((s * 3.7, -0.3, 10.7))
        hand = Vector((s * 4.0, -1.2, 8.9))
        _log(f'{key}_sleeve{s}', shoulder, elbow, 1.45, shirt, root, seg=10, bev=0.6)
        _log(f'{key}_arm{s}', elbow, hand, 0.95, m['skin'], root, seg=10, bev=0.4)
        ell(f'{key}_hand{s}', (1, 1, 1.15), tuple(hand), m['skin'], root, seg=10, rings=5)
    ell(f'{key}_head', (3.15, 2.8, 3.35), (0, -0.05, 17.2), m['skin'], root, seg=16, rings=8)
    ell(f'{key}_hair', (3.2, 2.85, 1.85), (0, 0.55, 19), m['hair'], root, seg=14, rings=7)
    if spec['hat'] in ('cap', 'workcap'):
        hat = m['straw'] if spec['hat'] == 'workcap' else shirt
        ell(f'{key}_clothcap', (3.4, 3.0, 1.3), (0, 0.1, 19.6), hat, root, seg=14, rings=7)
        _blk(f'{key}_shortbrim', (4.7, 2.0, 0.7), (0, -2, 19.1), hat, root, bevel=0.3)
    _blk(f'{key}_belt', (6.3, 4.9, 0.8), (0, 0, 8.9), accent, root, bevel=0.3)
    # 克制面部细节；低饱和衣料和随身修理物件区分人物。
    for s in (-1, 1):
        ell(f'{key}_eye{s}', (0.35, 0.3, 0.45), (s * 1.05, -2.67, 17.4), m['dark'], root, seg=8, rings=4)
    ell(f'{key}_nose', (0.6, 0.6, 0.6), (0, -2.9, 16.8), m['skin'], root, seg=10, rings=5)
    if spec.get('item') == 'satchel':
        _blk(f'{key}_satchel', (3.4, 3, 4), (3.2, 0.3, 8), accent, root, bevel=0.8)
        _log(f'{key}_shoulderstrap', (-2.5, -2.6, 13.3), (2.8, -2.6, 8.5), 0.45, accent, root, seg=8, bev=0)
    elif spec.get('item') == 'backpack':
        _blk(f'{key}_backpack', (5.4, 3, 5.7), (0, 3.05, 10.5), accent, root, bevel=1.0)
        for s in (-1, 1):
            _blk(f'{key}_strap{s}', (0.9, 0.8, 5), (s * 1.9, -2.3, 11.5), accent, root, bevel=0.3)
    elif spec.get('item') == 'toolbox':
        _blk(f'{key}_toolbox', (4.8, 3.6, 4), (4.8, -1.4, 6.1), accent, root, bevel=1)
        _blk(f'{key}_handle', (2.8, 1.5, 1), (4.8, -1.4, 8.6), m['trim'], root, bevel=0.4)
    if spec.get('worker'):
        _panel(f'{key}_apron', Vector((0, -2.5, 10)), X_AX, FRONT_N, 4.3, 6.3, 0.6, accent, root, bevel=0.3)
        _panel(f'{key}_pocket', Vector((0, -2.9, 10)), X_AX, FRONT_N, 2.5, 1.8, 0.4, m['wood'], root, bevel=0.2)


def _cart(spec, pal, root, rnd):
    """手推车：木车斗 + 两个大轮 + 车把，斗里堆着货（果蔬 / 木箱）。"""
    key = f'env_{spec["key"]}'
    m = _mats(key, pal)
    t = pal['env']['town']
    _blk(f'{key}_bed', (26, 15, 1.6), (0, 0, 9), m['wood2'], root, bevel=0.4)
    for s in (-1, 1):
        _blk(f'{key}_sd{s}', (26, 1.4, 4.5), (0, s * 7.2, 12), m['wood'], root, bevel=0.3)
        _blk(f'{key}_ed{s}', (1.4, 15, 4.5), (s * 12.6, 0, 12), m['wood'], root, bevel=0.3)
        _log(f'{key}_wh{s}', (2, s * 8.6, 7), (2, s * 10.4, 7), 7.0, m['wood'], root, seg=24, bev=0.5)
        _log(f'{key}_hub{s}', (2, s * 10.2, 7), (2, s * 11.2, 7), 1.6, m['dark'], root, seg=12, bev=0)
        _log(f'{key}_hd{s}', (-13, s * 5.5, 10), (-24, s * 5.5, 5), 0.9, m['wood'], root, seg=6, bev=0)
    prod = [C.principled(f'{key}_pr{i}', c, rough=0.45, spec=0.4) for i, c in enumerate(t['produce'])]
    for i in range(14):
        x = rnd.uniform(-10, 10)
        y = rnd.uniform(-5, 5)
        ell(f'{key}_ld{i}', (2.2, 2.2, 2.0), (x, y, 12 + rnd.uniform(0, 3)), prod[i % len(prod)], root, seg=10, rings=5)
    _blk(f'{key}_box', (8, 7, 6), (6, -1, 15), m['wood2'], root, bevel=0.5)


def _auto(spec, pal, root, rnd):
    """废弃车辆（参考图 3 的面包车 / 小轿车）：圆角车身 + 车窗 + 半陷进土里的轮子，车顶长满苔藓、锈斑点点。"""
    key = f'env_{spec["key"]}'
    m = _mats(key, pal)
    t = pal['env']['town']
    body = _color(f'{key}_body', t[spec['color']])
    rust = C.principled(f'{key}_rust', t['rust'], rough=0.8, spec=0.2)
    L, W = spec['l'], spec['w']
    van = spec['type'] == 'van'
    yaw = math.radians(spec.get('yaw', 18))
    car = C.empty(f'{key}_car', parent=root)
    car.rotation_euler = (math.radians(spec.get('tilt', 4)), 0, yaw)
    for sx in (-1, 1):
        for sy in (-1, 1):
            _log(f'{key}_wh{sx}{sy}', (sx * L * 0.62, sy * (W + 0.2), 3.4), (sx * L * 0.62, sy * (W - 2.6), 3.4), 4.6, m['dark'], car, seg=20, bev=0.6)
    if van:
        C.rbox(f'{key}_b', L * U, W * U, 2.5 * U, 26 * U, 4.0 * U, 3.0 * U, body, car, n=8, nz=4, k=3)
        _panel(f'{key}_ws', Vector((L + 0.1, 0, 19)), Y_AX, SIDE_N, 2 * W - 4, 8, 0.6, m['glass'], car, bevel=0.3)
        for i, x in enumerate((-L * 0.55, L * 0.05, L * 0.6)):
            _panel(f'{key}_sw{i}', Vector((x, -W - 0.1, 19)), X_AX, FRONT_N, L * 0.42, 7.5, 0.6, m['glass'], car, bevel=0.3)
        top = 26
    else:
        C.rbox(f'{key}_b', L * U, W * U, 2.5 * U, 11 * U, 4.0 * U, 2.5 * U, body, car, n=8, nz=3, k=3)
        C.rbox(f'{key}_cab', (L * 0.55) * U, (W - 1.2) * U, 10 * U, 18.5 * U, 4.0 * U, 3.0 * U, body, car, loc=V(-L * 0.12, 0, 0), n=8, nz=3, k=3)
        _panel(f'{key}_ws', Vector((L * 0.43 + 0.3, 0, 14.5)), Y_AX, SIDE_N, 2 * W - 6, 5.5, 0.6, m['glass'], car, bevel=0.3)
        for i, x in enumerate((-L * 0.35, L * 0.12)):
            _panel(f'{key}_sw{i}', Vector((x - L * 0.12, -W + 1.1, 14.8)), X_AX, FRONT_N, L * 0.36, 5.0, 0.6, m['glass'], car, bevel=0.3)
        top = 18.5
    for i in range(6):
        p = Vector((rnd.uniform(-L * 0.7, L * 0.7), -W - 0.2, rnd.uniform(5, top - 6)))
        _onto(f'{key}_rs{i}', p, FRONT_N, (rnd.uniform(2, 4), rnd.uniform(1.5, 3), 0.5), rust, car, seg=12, rings=6)
    for i in range(spec.get('moss', 7)):
        p = Vector((rnd.uniform(-L * 0.75, L * 0.75), rnd.uniform(-W * 0.7, W * 0.7), top + 0.8))
        _onto(f'{key}_ms{i}', p, Z_AX, (rnd.uniform(4, 7), rnd.uniform(3, 6), 2.2), m['moss'], car)
    for i in range(3):  # 车边垂下来的藤蔓（苔藓团往下挂）
        p = Vector((rnd.uniform(-L * 0.6, L * 0.6), -W - 0.6, top - rnd.uniform(2, 8)))
        _onto(f'{key}_vn{i}', p, FRONT_N, (2.4, 5.5, 1.4), m['moss'], car)
    M._shrub(f'{key}_s0', -L - 3, -W - 2, 4.0, {'leaf': m['leaf'], 'flower': m['flower']}, root, rnd)
    M._shrub(f'{key}_s1', L * 0.5, -W - 5, 3.2, {'leaf': m['leaf'], 'flower': m['flower']}, root, rnd, flowers=1)


# ---------- 巨像遗迹（参考图 3，原创「守林巨像」） ----------

def _giant_head(spec, pal, root, rnd):
    """守林巨像的头：蛋形铜绿穹顶（侧倒、半埋）+ 一圈眼带（一排小圆感应灯 + 两只大六角眼，眼里暖琥珀光）+ 竖向通气口 +
    两侧耳筒 + 天线残桩 + 基部一扇小门；苔藓盖顶，一道细瀑布从裂缝流进脚下小水潭；旁边躺着一截断颈。"""
    key = f'env_{spec["key"]}'
    m = _mats(key, pal)
    t = pal['env']['town']
    pat = _patina(f'{key}_pat', t['patina'][0], t['patina'][1], t['rust'])
    pat2 = _patina(f'{key}_pat2', t['bronze'], t['patina'][0], t['rust'], scale=8.0)
    eye = C.principled(f'{key}_eye', t['eye'], rough=0.3, emit=3.0, emit_color=t['eye'])
    eye_dim = C.principled(f'{key}_eyed', C.mix_hex(t['eye'], '#3A2A10', 0.45), rough=0.35, emit=0.9, emit_color=t['eye'])
    a, b, c = spec['r']
    zc = c * spec.get('sink', 0.55)
    h = C.empty(f'{key}_h', parent=root)
    h.location = V(0, 0, zc)
    h.rotation_euler = (0, math.radians(-10), math.radians(spec.get('yaw', 22)))
    R = (a, b, c)
    ell(f'{key}_dome', R, (0, 0, 0), pat, h, seg=64, rings=32)
    zb = c * 0.18
    ell(f'{key}_band', (a * 1.04, b * 1.04, c * 0.16), (0, 0, zb), pat2, h, seg=64, rings=20)
    ell(f'{key}_brow', (a * 1.02, b * 1.02, c * 0.05), (0, 0, zb + c * 0.17), pat2, h, seg=64, rings=12)
    # 眼带：一排小感应灯（隔几个亮一个）+ 两只大六角眼
    big = (-a * 0.42, a * 0.42)
    k = 0
    for x in [a * f for f in (-0.86, -0.74, -0.2, -0.08, 0.04, 0.16, 0.28, 0.74, 0.86)]:
        p, n = M.on_surface((a * 1.04, b * 1.04, c * 0.16 * 3.2), x, 0)
        p = p + Vector((0, 0, zb))
        _log(f'{key}_led{k}', p - n * 1.0, p + n * 2.4, 3.4, pat2, h, seg=16, bev=0.4)
        _log(f'{key}_ledg{k}', p + n * 2.3, p + n * 2.8, 2.3, eye_dim if k % 3 else m['dark'], h, seg=16, bev=0)
        k += 1
    for i, x in enumerate(big):
        p, n = M.on_surface(R, x, zb)
        _log(f'{key}_eye{i}', p - n * 3.0, p + n * 6.5, 15.5, pat2, h, seg=6, bev=1.2)
        _log(f'{key}_eyei{i}', p + n * 6.0, p + n * 7.0, 11.5, m['dark'], h, seg=6, bev=0)
        _log(f'{key}_eyeg{i}', p + n * 6.8, p + n * 7.6, 8.8, eye, h, seg=24, bev=0)
    # 通气口（竖槽）+ 腮板接缝 + 铆钉
    p, n = M.on_surface(R, a * 0.05, -c * 0.22)
    u, _, _ = _frame(n)
    _panel(f'{key}_ventf', p + n * 1.0, u, n, 12, 24, 3.0, pat2, h, bevel=1.0)
    _panel(f'{key}_vent', p + n * 2.6, u, n, 7, 18, 1.0, m['dark'], h, bevel=0)
    for i in range(18):
        x = -a * 0.9 + i * a * 1.8 / 17
        for j, dz in enumerate((zb + c * 0.13, zb - c * 0.13)):
            p, n = M.on_surface(R, x, dz)
            ell(f'{key}_rv{i}_{j}', (1.4, 1.4, 1.4), tuple(p + n * 0.6), pat2, h, seg=8, rings=4)
    # 耳筒（右侧那只朝镜头）
    for s in (-1, 1):
        e0 = Vector((s * a * 0.88, 0, -c * 0.02))
        e1 = Vector((s * a * 1.16, 0, -c * 0.02))
        _log(f'{key}_ear{s}', e0, e1, 28, pat2, h, seg=40, bev=2.0)
        _log(f'{key}_earr{s}', e1 - Vector((s * 2, 0, 0)), e1 + Vector((s * 1.2, 0, 0)), 30, pat, h, seg=40, bev=1.0)
        _log(f'{key}_earh{s}', e1, e1 + Vector((s * 1.4, 0, 0)), 18, m['dark'], h, seg=32, bev=0)
    # 天线残桩
    top = Vector((a * 0.2, b * 0.1, c * 0.97))
    _log(f'{key}_ant', top, top + Vector((6, -3, 22)), 2.0, pat2, h, seg=10, bev=0.4)
    ell(f'{key}_antb', (3.4, 3.4, 3.4), tuple(top + Vector((6.6, -3.3, 24))), pat2, h, seg=14, rings=7)
    # 基部检修小门（保留原始遗迹几何，可供居民进入修缮）
    p, n = M.on_surface(R, a * 0.38, -c * 0.43)
    u, _, _ = _frame(n)
    _panel(f'{key}_doorf', p + n * 1.0, u, n, 16, 24, 2.6, pat2, h, bevel=0.8)
    _panel(f'{key}_door', p + n * 2.4, u, n, 11, 20, 1.0, m['dark'], h, bevel=0)
    # 苔藓盖顶 + 眼带上挂下来的几团
    for i in range(26):  # 苔藓：一簇簇鼓起来的小团（不是贴纸），顶上密、往下稀
        th_ = math.radians(rnd.uniform(0, 360))
        ph = math.radians(rnd.uniform(0, 30) if i < 14 else rnd.uniform(25, 60))
        d = Vector((math.cos(th_) * math.sin(ph), math.sin(th_) * math.sin(ph), math.cos(ph)))
        p = Vector((d.x * a, d.y * b, d.z * c))
        n = Vector((d.x / a, d.y / b, d.z / c)).normalized()
        r = rnd.uniform(5, 10) if i < 14 else rnd.uniform(3.5, 6)
        mo = _onto(f'{key}_moss{i}', p + n * (r * 0.25), n, (r, r * rnd.uniform(0.7, 0.95), r * 0.55), m['moss'], h, seg=20, rings=10)
        C.puff(mo, cell=0.05, strength=0.02, offset=(i * 0.7, 0.3, 0))
    for i in range(6):
        x = rnd.uniform(-a * 0.8, a * 0.8)
        p, n = M.on_surface(R, x, zb + c * 0.22)
        _onto(f'{key}_mh{i}', p + n * 1.2, n, (rnd.uniform(4, 7), 3.0, 2.0), m['moss'], h)
        p2, n2 = M.on_surface(R, x + 2, zb + c * 0.06)
        _onto(f'{key}_vine{i}', p2 + n2 * 2.4, n2, (2.0, 2.0, 6.5), m['moss'], h)
    # 细瀑布：从左眼下方的裂缝落进水潭
    p, n = M.on_surface(R, -a * 0.62, -c * 0.12)
    import bpy  # 世界坐标里竖直下落：父物体旋转后再换算
    bpy.context.view_layer.update()
    pw = (h.matrix_world @ V(*(p + n * 3.0)))
    base = Vector((pw.x / U, pw.y / U, 0.6))
    top_z = pw.z / U
    _panel(f'{key}_fall', Vector((base.x, base.y, (top_z + 0.6) / 2)), Vector((0.7, 0.7, 0)).normalized(), Vector((0.7, -0.7, 0)).normalized(),
           3.4, top_z - 0.6, 0.8, m['water'], root, bevel=0.3)
    ell(f'{key}_pond', (26, 17, 1.0), (base.x - 6, base.y - 12, 0.3), m['water'], root, seg=40, rings=10)
    for i in range(9):
        a_ = i * math.tau / 9
        M._boulder(f'{key}_pb{i}', 3.2, (base.x - 6 + math.cos(a_) * 27, base.y - 12 + math.sin(a_) * 18, -0.6), m['stone'], root, rnd)
    # 断颈：几节圆筒横躺在右后方
    for i in range(3):
        p0 = Vector((a * 0.95 + i * 15, b * 0.55 + i * 9, 18 - i * 2))
        _log(f'{key}_neck{i}', p0, p0 + Vector((13, 8, -1)), 22 - i * 2, pat if i % 2 == 0 else pat2, root, seg=36, bev=1.5)
    M._shrub(f'{key}_s0', -a * 0.7, -b * 0.95, 8.0, {'leaf': m['leaf'], 'flower': m['flower']}, root, rnd, flowers=3)
    M._shrub(f'{key}_s1', a * 0.6, -b * 1.05, 6.0, {'leaf': m['leaf'], 'flower': m['flower']}, root, rnd, flowers=2)
    M._shrub(f'{key}_s2', a * 1.1, -b * 0.3, 7.0, {'leaf': m['leaf'], 'flower': m['flower']}, root, rnd)


def _giant_hand(spec, pal, root, rnd):
    """守林巨像的手：掌心朝上半陷在草地里，四根管状长指（三节 + 关节球）微微蜷起 + 拇指；腕部一圈环箍与外露的活塞；掌心积了苔藓。"""
    key = f'env_{spec["key"]}'
    m = _mats(key, pal)
    t = pal['env']['town']
    pat = _patina(f'{key}_pat', t['patina'][0], t['patina'][1], t['rust'])
    pat2 = _patina(f'{key}_pat2', t['bronze'], t['patina'][0], t['rust'], scale=8.0)
    hd = C.empty(f'{key}_hand', parent=root)
    hd.rotation_euler = (0, 0, math.radians(spec.get('yaw', -28)))
    hd.location = V(0, 0, -2.0)
    PX, PY = 30, 25
    C.rbox(f'{key}_palm', PX * U, PY * U, 0.0, 15 * U, 7.0 * U, 4.0 * U, pat, hd, n=8, nz=3, k=3)
    for i in range(7):
        _onto(f'{key}_pm{i}', Vector((rnd.uniform(-PX * 0.6, PX * 0.5), rnd.uniform(-PY * 0.6, PY * 0.6), 15.6)), Z_AX,
              (rnd.uniform(6, 10), rnd.uniform(5, 8), 2.4), m['moss'], hd)
    for f in range(4):
        y = -PY * 0.72 + f * PY * 0.48
        p = Vector((PX - 2, y, 8))
        d = Vector((1, (f - 1.5) * 0.08, 0)).normalized()
        for s, ln in enumerate((22, 17, 13)):
            ell(f'{key}_j{f}_{s}', (7.6, 7.6, 7.6), tuple(p), pat2, hd, seg=20, rings=10)
            q = p + d * ln
            _log(f'{key}_f{f}_{s}', p, q, 6.4 - s * 0.6, pat, hd, seg=24, bev=1.6)
            _log(f'{key}_fr{f}_{s}', p + d * (ln * 0.5 - 1.2), p + d * (ln * 0.5 + 1.2), 7.0 - s * 0.6, pat2, hd, seg=24, bev=0.4)
            p = q
            d = (d + Vector((0, 0, 0.32))).normalized()
        ell(f'{key}_tip{f}', (6.0, 6.0, 6.0), tuple(p), pat, hd, seg=20, rings=10)
    tp = Vector((PX * 0.2, -PY - 2, 8))
    td = Vector((0.55, -1, 0.15)).normalized()
    for s, ln in enumerate((18, 13)):
        ell(f'{key}_tj{s}', (7.8, 7.8, 7.8), tuple(tp), pat2, hd, seg=20, rings=10)
        q = tp + td * ln
        _log(f'{key}_tf{s}', tp, q, 6.6, pat, hd, seg=24, bev=1.6)
        tp = q
        td = (td + Vector((0.3, 0, 0.3))).normalized()
    ell(f'{key}_ttip', (6.2, 6.2, 6.2), tuple(tp), pat, hd, seg=20, rings=10)
    w0 = Vector((-PX + 2, 0, 9))
    w1 = Vector((-PX - 30, 4, 7))
    _log(f'{key}_wrist', w0, w1, 20, pat2, hd, seg=40, bev=1.6)
    for i in range(3):
        c = w0 + (w1 - w0) * (0.18 + i * 0.3)
        _log(f'{key}_wr{i}', c - X_AX * 1.6, c + X_AX * 1.6, 21.5, pat, hd, seg=40, bev=0.6)
    _log(f'{key}_wend', w1 - X_AX * 0.4, w1 + X_AX * 0.6, 17, m['dark'], hd, seg=36, bev=0)
    for i, (dy, dz) in enumerate(((-7, 4), (6, 6), (0, -4))):
        _log(f'{key}_pist{i}', w1 + Vector((0.6, dy, dz)), w1 + Vector((-9, dy * 1.2, dz)), 2.6, pat2, hd, seg=12, bev=0.4)
    for i in range(4):
        _onto(f'{key}_wm{i}', w0 + (w1 - w0) * rnd.uniform(0.1, 0.9) + Vector((0, rnd.uniform(-8, 8), 19)), Z_AX, (rnd.uniform(5, 8), 4.0, 2.0), m['moss'], hd)
    M._shrub(f'{key}_s0', -PX - 6, -PY - 12, 5.0, {'leaf': m['leaf'], 'flower': m['flower']}, root, rnd, flowers=2)


BUILD = {
    'tower_e': _tower_e, 'house_e': _house_e, 'stall': _stall, 'house_w': _house_w, 'castle': _castle,
    'folk': _folk, 'cart': _cart, 'auto': _auto, 'giant_head': _giant_head, 'giant_hand': _giant_hand,
}

SPECS = [
    # 原生源图巨堡宽约270px，是平层屋的约2.7倍；运行时不再重复乘三。
    {'key': 'TOWERE', 'kind': 'tower_e', 'hx': 94, 'hy': 48, 'wall': 57, 'tower': 76, 'turret': 18, 'gate': 19, 'spring': 22, 'keep': 110},
    {'key': 'HOUSEE1', 'kind': 'house_e', 'hx': 35, 'hy': 23, 'wall': 30, 'role': 'dwelling'},
    {'key': 'HOUSEE2', 'kind': 'house_e', 'hx': 31, 'hy': 21, 'wall': 27, 'role': 'shop'},
    {'key': 'STALL01', 'kind': 'stall', 'cloth': 0},
    {'key': 'STALL02', 'kind': 'stall', 'cloth': 1},
    {'key': 'STALL03', 'kind': 'stall', 'cloth': 3},
    {'key': 'CASTLE', 'kind': 'castle', 'hx': 39, 'hy': 23, 'wall': 26, 'tower': 34, 'turret': 9, 'gate': 8, 'spring': 11},
    {'key': 'HOUSEW1', 'kind': 'house_w', 'hx': 30, 'hy': 22, 'wall': 30, 'role': 'workshop'},
    {'key': 'HOUSEW2', 'kind': 'house_w', 'hx': 28, 'hy': 21, 'wall': 27, 'role': 'greenhouse'},
    {'key': 'HOUSEW3', 'kind': 'house_w', 'hx': 30, 'hy': 22, 'wall': 28, 'role': 'warehouse'},
    # 长期居住的石木聚落居民；粗布皮包与旧工帽，无游客白帽、安全帽。
    {'key': 'FOLK01', 'kind': 'folk', 'color': 0, 'hat': 'cap', 'item': 'satchel'},
    {'key': 'FOLK02', 'kind': 'folk', 'color': 1, 'hat': 'workcap', 'item': 'toolbox', 'worker': True},
    {'key': 'FOLK03', 'kind': 'folk', 'color': 2, 'hat': 'none'},
    {'key': 'FOLK04', 'kind': 'folk', 'color': 3, 'hat': 'workcap', 'item': 'toolbox', 'worker': True},
    {'key': 'FOLK05', 'kind': 'folk', 'color': 4, 'hat': 'none', 'item': 'backpack'},
    {'key': 'FOLK06', 'kind': 'folk', 'color': 5, 'hat': 'cap'},
    {'key': 'CART01', 'kind': 'cart'},
    {'key': 'VAN01', 'kind': 'auto', 'type': 'van', 'l': 24, 'w': 11, 'color': 'van', 'yaw': 24, 'tilt': 5, 'moss': 8},
    {'key': 'CAR01', 'kind': 'auto', 'type': 'car', 'l': 19, 'w': 9, 'color': 'car', 'yaw': -16, 'tilt': -4, 'moss': 5},
    # 巨像遗迹
    {'key': 'GIANTHEAD', 'kind': 'giant_head', 'r': (86, 76, 98), 'sink': 0.5, 'yaw': 40},
    {'key': 'GIANTHAND', 'kind': 'giant_hand', 'yaw': -28},
]
