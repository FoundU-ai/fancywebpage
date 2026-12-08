import * as THREE from 'three';
import { ATLAS_H, ATLAS_ITEMS, ATLAS_W, type AtlasItem } from './brands';
import { TILE_H, TILE_W, logoCells, mulberry32 } from './layout';
import { ORBIT_Y, narrowOf, type LogoState } from './story';

// 客户 logo 墙：一块图集、一个 InstancedBufferGeometry，92 个四边形两次 draw call。
// 两个状态之间插值：
//   地面态——贴地平放，像地砖；按离楼脚的距离先后浮现（涟漪）
//   环绕态——沿一条略前倾的椭圆轨道公转，永远正对镜头；前面的低、后面的高，右边再抬高一点（ExplorNeo 的做法），
//            近大远小交给透视、后排再缩小一截；背面的淡一些；标题落在环中心的洞里
// 混合用正片叠底（源 × 目标）：图集是白底，白 = 不改底色，省掉透明通道

// 环绕态的轨道（对照 ExplorNeo 的合作伙伴环）：所有 logo 共用同一条大而扁的椭圆，横向半径 22——
// 1440 宽下侧面离画面边缘约 20px，带子横跨整个画面（半径再大，窗口一压窄 logo 就整块被吞）。
// 镜头停在环中心正前方 50 处（见 story.ts 的 cameraAt），
// 横屏 1440×900 时环心的 1 个单位 ≈ 34px，前排（离镜头最近处）≈ 38px。
// 不分圈：92 家按位次轮排上四股（STRANDS），四股共用这条轨道、只整体上下错开（STRAND_PITCH），
// 每股再在轨道上转开一点（STRAND_PHASE）——参考站就是四条错开的环；混着排，带子才读成一片而不是几个圈。
// 股距 2.3 ≈ 77px（横屏前排），比最高的 logo（MAX_H 1.6 ≈ 62px）高一点，同一方位的两股不叠；
// 参考站的墙态环距换算过来也是 ±3.33/±1.11 世界单位（112/37px），和这一档正好重合——环态、墙态共用一套错开量
// 前倾 TILT、右边抬高 ROLL：前排落在地球下沿附近，后排低的躲在球后、高的从球顶上露头；后排缩到 0.7、淡一些。
// 入场（GATHER，时间驱动）：到品牌段那一刻整条环更大更宽更散——半径 1.32 倍（两侧出画）、纵深 1.75 倍（近大远小更冲）、
// 四股上下岔开 2.6 倍、每块还带着一份随机偏移；约 2.8 秒里边公转边收成定稿的带，logo 按各自 seed 错峰淡入
// （对照 ExplorNeo 合作品牌页的入场录屏：散布在前景中景背景的一团，旋转着聚成一条整齐的带，不断有新的加入）
// 上墙（WALL，时间驱动——scene.ts 起表走 5s）：聚拢的贴球小环像龙卷风一样从中心卷开成「墙」——
// 横向半径放到屏幕宽的 0.72 倍（参考站的值，投影横跨 1.44 倍屏宽、两侧大量出画，logo 扫过整个视口，
// 看似铺满其实还在转）。整圈不一起长：每块按自己的错峰（随机 + 股序）先甩出去，波浪沿股序传开，
// 读成从风暴眼里一圈圈卷出去的螺旋臂；风暴中段每块还带着一份乱流甩动（aKick 复用），到位后归零
const GATHER_R = 1.32; // 入场横向半径的倍数
const GATHER_Z = 1.75; // 入场纵深的倍数：前后景深拉开，聚拢时往后排压回去
const GATHER_OFF = 2.6; // 入场三股上下岔开的倍数
const GATHER_KICK = 3.2; // 入场每块的随机散乱偏移幅度（世界单位）
const GATHER_TWIST = 0.5; // 入场每块在轨道上的相位抖动（弧度）
const GATHER_BIG = 1.22; // 入场 logo 个头的倍数
const ORBIT_RX = 22; // 轨道的横向半径：1440 宽下侧面离画面边缘约 20px、logo 少被裁（窗口压窄时也不至于整块吞掉）
const ORBIT_RZ = 6.42; // 轨道的纵深半径（透视由此来：前排大、后排小），与横向半径同比例（6.42/22 = 7/24）
const ORBIT_TILT = 6.8; // 前排比环心低、后排比环心高多少
const ORBIT_ROLL = 0.16; // 右边抬高：抬高量 = 横向坐标 × 这个系数
const STRANDS = 4; // 共用这条轨道的股数（参考站四条错开的环）
const STRAND_PITCH = 2.3; // 每股整体上下错开多少（横屏前排 ≈ 77px）
const STRAND_PHASE = 0.24; // 每股在轨道上转开多少弧度，不对齐成一根柱子
const LOGO_MAX_W = 4.0; // 环上每块 logo 最多多宽（≈ 134px）
const LOGO_MAX_H = 1.6; // 最多多高（前排 ≈ 62px，ExplorNeo 是 60px）：按原始比例塞进这个框
const LOGO_VAR = 0.12; // 每块再按 seed 缩一点点，免得一排方块一样大
const BACK_SCALE = 0.7; // 后排缩到多少（前排 1）
const RING_OFF = [-1.5, -0.5, 0.5, 1.5].map((u) => u * STRAND_PITCH); // 每股整体上下错开（横屏）：四行贴着球
const RING_OFF_NARROW = [-4.5, -2.7, -0.9, 0.9]; // 竖屏：球下方有余、球上方只有一点地方，前排四行落在球下方
// 墙态（uWall=1）的横向半径：屏幕宽的 0.72 倍（参考站的值）。世界单位 = 0.72×vw ÷ 每单位像素数，
// 每单位像素数 = vh ÷ (2·tan(fov/2)·depth)——fov 30 与 depth 50 与 scene.ts/story.ts 的相机保持一致
const WALL_FOV = 30;
const WALL_DEPTH = 50;
const WALL_SCREEN = 0.72;

const vert = /* glsl */ `
  attribute vec3 aFloor;
  attribute vec2 aSizeF;
  attribute vec4 aRect;
  attribute vec4 aMeta;
  attribute vec2 aOff;    // 这块所在的那股整体上下错开多少：x 横屏、y 竖屏
  attribute vec4 aKick;   // 入场散乱：xy 随机偏移（世界单位）、z 轨道上的相位抖动、w 淡入错峰
  uniform vec3 uCamRight;
  uniform vec3 uCamUp;
  uniform float uMode;
  uniform float uSpin;
  uniform float uAppear;
  uniform float uHole;
  uniform float uHoleR;  // 洞的半径（CSS px）：环里那颗地球的半径
  uniform vec2 uView;    // 画面尺寸（CSS px）
  uniform float uFade;
  uniform float uNarrow; // 竖屏的程度：0 横屏 – 1 竖屏
  uniform vec3 uOrbit;   // 竖屏下轨道的倍数：横向半径、纵深、前倾
  uniform float uGather; // 入场聚拢：0 = 刚出现（散开）→ 1 = 定稿；页面时间驱动（缓动已在 JS 侧算好）
  uniform float uWall;       // 上墙进度：0 = 贴球的小环 → 1 = 铺满视口的大环（时间驱动，见 scene.ts 的 WALL_DUR）
  uniform float uWallScale;  // 墙态横向半径的倍数（按画面宽高算好，见 setSize/setWall）
  varying vec2 vUv;
  varying float vFade;
  void main() {
    float seed = aMeta.x;
    // 入场聚拢：每块在自己的窗口里完成（后 45% 区间内按 aKick.w 错峰）——先来的已坐稳、后来的还在淡入
    float eg = smoothstep(0.0, 1.0, clamp(uGather * 1.45 - aKick.w * 0.45, 0.0, 1.0));
    float spread = 1.0 - eg;
    float th = aMeta.y + uSpin * aMeta.z + aKick.z * spread;
    float ring = aMeta.w;
    // 风暴散开的错峰：uWall 是全局进度，每块在自己的窗口里完成（滞后 = 随机 0.45 + 股序 0.16）——
    // 系数 2.6 保证 uWall=1 时滞后最大的块也饱和（终点是满墙）、uWall=0 时谁都没动（还是贴球小环）
    float wk = smoothstep(0.0, 1.0, clamp(uWall * 2.6 - (aKick.w * 0.45 + ring * 0.16), 0.0, 1.0));
    vec2 c = position.xy;
    // 涟漪：离楼脚越远越晚浮现
    float dist = length(aFloor.xz) / 60.0;
    float ap = smoothstep(dist * 0.62, dist * 0.62 + 0.3, uAppear);
    // 升起：接着涟漪从里往外一波一波带走（离楼脚近的先起飞），每块再按 seed 错开一点；
    // 同一时刻只有一小段在路上，不会半空挤成一团
    float m = smoothstep(0.0, 1.0, clamp(uMode * 5.0 - dist * 3.0 - seed * 0.75, 0.0, 1.0));
    // 地面帧：贴地平放，字头朝 −z（镜头从 +z 俯视时是正的）
    vec3 fPos = aFloor + vec3(c.x * aSizeF.x, 0.0, -c.y * aSizeF.y) + vec3(0.0, 0.1, 0.0);
    // 环绕帧：所有股共用同一条大而扁的椭圆（不分圈），每股只整体上下错开；
    // 竖屏下镜头退远、画面窄：横向、纵深、前倾按 uOrbit 换一套。
    // 上墙：横向半径按各自的 wk 乘到墙态（整圈不一起长，波浪沿股序传开 = 螺旋臂；纵深、前倾同比走 rx，
    // 前后排的透视差随半径一起变大，正是墙的近大远小）
    // 入场：环更大更宽更散（半径、纵深、前倾、股距都按 spread 拉开），每块还带着一份随机偏移，随聚拢归位
    float rx = ${ORBIT_RX.toFixed(2)} * uOrbit.x * mix(${GATHER_R.toFixed(2)}, 1.0, eg) * mix(1.0, uWallScale, wk);
    float rz = rx * ${(ORBIT_RZ / ORBIT_RX).toFixed(3)} * uOrbit.y * mix(${GATHER_Z.toFixed(2)}, 1.0, eg);
    float off = mix(aOff.x, aOff.y, uNarrow) * mix(${GATHER_OFF.toFixed(2)}, 1.0, eg);
    vec3 rPos = vec3(sin(th) * rx, ${ORBIT_Y.toFixed(2)} - cos(th) * ${ORBIT_TILT.toFixed(2)} * uOrbit.z * mix(${GATHER_Z.toFixed(2)}, 1.0, eg) + sin(th) * rx * ${ORBIT_ROLL.toFixed(2)} + off, cos(th) * rz);
    rPos += uCamRight * (aKick.x * spread) + vec3(0.0, aKick.y * spread, 0.0);
    // 风暴中段的乱流：卷开途中每块沿自己的随机方向甩一下（包络 sin(π·uWall) 起步收尾都归零，
    // × 各自的 wk = 谁在路上谁甩），到位后归零——墙是整齐的
    float wob = sin(3.14159 * uWall) * wk;
    rPos += uCamRight * (aKick.x * wob * 0.35) + vec3(0.0, aKick.y * wob * 0.28, 0.0);
    // 环上的个头：按原始比例塞进 MAX_W × MAX_H 的框（方块前排最高 ≈ 62px、扁字标 134px 宽），每块按 seed 缩一点点；
    // 后排缩到 BACK_SCALE（ExplorNeo 0.66–1）；竖屏画面窄，整体再缩到 0.9，三股前排才不挤；入场时整体大一号
    float front = 0.5 + 0.5 * cos(th);
    float asp = aSizeF.x / aSizeF.y;
    float ow = min(${LOGO_MAX_W.toFixed(2)}, ${LOGO_MAX_H.toFixed(2)} * asp) * (1.0 - ${LOGO_VAR.toFixed(2)} * fract(seed * 13.73)) * mix(${BACK_SCALE.toFixed(2)}, 1.0, front) * mix(1.0, 0.9, uNarrow) * mix(${GATHER_BIG.toFixed(2)}, 1.0, eg);
    vec3 oPos = rPos + uCamRight * (c.x * ow) + uCamUp * (c.y * ow / asp);
    // 飞行中沿弧线抬高，越过还留在地上的
    vec3 pos = mix(fPos, oPos, m);
    pos.y += sin(m * 3.14159) * 6.0;
    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;
    vUv = mix(aRect.xy, aRect.zw, uv);
    // 背面的淡；地面态远处的淡入纸里；中心洞里淡出；环上按各自的 eg 错峰淡入（不断有新的加入）——地面态不受它管
    float back = mix(1.0, 0.35, m * (1.0 - front));
    float distFade = mix(smoothstep(170.0, 80.0, -mv.z), 1.0, m);
    vec2 ndc = gl_Position.xy / max(gl_Position.w, 1e-4);
    // 中心洞里淡出：洞是球心（屏幕中心）周围、球半径那么大的一个圆——不按写死的 NDC 椭圆算，
    // 不然环一收拢、地球一放大，两侧的 logo 会跟着掉进洞里
    float holeFade = uHole <= 0.0 ? 1.0 : smoothstep(1.0, 1.2, length(ndc * 0.5 * uView) / max(uHoleR, 1.0));
    vFade = ap * back * distFade * holeFade * uFade * mix(1.0, eg, m);
  }
`;

const frag = /* glsl */ `
  uniform sampler2D uTex;
  varying vec2 vUv;
  varying float vFade;
  void main() {
    vec3 tex = texture2D(uTex, vUv).rgb;
    // 淡入淡出 = 往白混（白在正片叠底里等于透明）
    gl_FragColor = vec4(mix(vec3(1.0), tex, vFade), 1.0);
    #include <colorspace_fragment>
  }
`;

export interface LogoSet {
  mesh: THREE.Mesh;
  count: number;
  /**
   * fade：整圈再乘一个淡出（合成一页时环给地球让位），0 = 全白 = 看不见；holeR：环里那颗地球此刻的半径（洞按它留）；
   * gather：入场聚拢进度 0–1（页面时间驱动，见 scene.ts）——0 是刚出现的散态，1 是定稿的带
   */
  setState(s: LogoState, spin: number, fade?: number, holeR?: number, gather?: number): void;
  setCamera(camera: THREE.Camera): void;
  /** 画幅变了（CSS px）：logo 个头与轨道按竖屏的程度调，中心洞按屏幕像素算 */
  setSize(w: number, h: number): void;
  /** 上墙进度 0–1（合成一页的 ring 段用）：0 = 贴球的小环，1 = 铺满视口的大环；半径倍数在 setSize 里随画面尺寸重算 */
  setWall(progress: number): void;
}

export function buildLogos(url: string, items: AtlasItem[], maxAniso: number, seed = 7): LogoSet {
  const cells = logoCells(items.length);
  const rnd = mulberry32(seed);
  // 哪个 logo 放哪格：可复现的洗牌，大小混着放
  const order = items.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const n = cells.length;
  // 环上的位置按地面上的方位角排：每块 logo 从哪儿起飞，就落在环上离它最近的位置，飞行中不互相穿越
  const byAz = cells.map((c, i) => ({ i, th: Math.atan2(c.x / ORBIT_RX, c.z / ORBIT_RZ) }));
  byAz.sort((a, b) => a.th - b.th);
  const slot = new Array<number>(n);
  byAz.forEach((a, rank) => {
    slot[a.i] = rank;
  });
  // 上哪股按位次轮排（slot % STRANDS，大小混着排，带子才读成一片而不是几个圈）；股里的方位角按
  // 地面方位的次序均分，每股再转开 STRAND_PHASE，同一方位的三股不在一根柱子上。先定股号和方位角，再写进属性
  const ringOf = new Array<number>(n);
  const azOf = new Array<number>(n);
  for (let k = 0; k < n; k++) {
    const r = slot[k] % STRANDS;
    const j = Math.floor(slot[k] / STRANDS);
    const cnt = Math.ceil((n - r) / STRANDS);
    ringOf[k] = r;
    azOf[k] = -Math.PI + ((j + 0.5) / cnt) * Math.PI * 2 + r * STRAND_PHASE;
  }
  const aFloor = new Float32Array(n * 3);
  const aSizeF = new Float32Array(n * 2);
  const aRect = new Float32Array(n * 4);
  const aMeta = new Float32Array(n * 4);
  const aOff = new Float32Array(n * 2);
  const aKick = new Float32Array(n * 4);
  for (let k = 0; k < n; k++) {
    const it = items[order[k]];
    const cell = cells[k];
    aFloor[k * 3] = cell.x;
    aFloor[k * 3 + 1] = 0;
    aFloor[k * 3 + 2] = cell.z;
    // 按原始比例塞进格子
    const s = Math.min(TILE_W / it.w, TILE_H / it.h);
    aSizeF[k * 2] = it.w * s;
    aSizeF[k * 2 + 1] = it.h * s;
    // 图集像素 → uv（贴图默认 flipY，v 从下往上数）
    aRect[k * 4] = it.x / ATLAS_W;
    aRect[k * 4 + 1] = 1 - (it.y + it.h) / ATLAS_H;
    aRect[k * 4 + 2] = (it.x + it.w) / ATLAS_W;
    aRect[k * 4 + 3] = 1 - it.y / ATLAS_H;
    aMeta[k * 4] = rnd();
    aMeta[k * 4 + 1] = azOf[k];
    // 转速几乎一致：各块转速差一点的话会越转越散，同股相邻的转着转着就叠到一起了
    aMeta[k * 4 + 2] = 0.998 + 0.004 * rnd();
    aMeta[k * 4 + 3] = ringOf[k];
    aOff[k * 2] = RING_OFF[ringOf[k]];
    aOff[k * 2 + 1] = RING_OFF_NARROW[ringOf[k]];
    // 入场散乱：每块带一份随机偏移（横 ±3.2、纵 ±2.4）、轨道上的相位抖动 ±0.5rad、淡入错峰——聚拢时一起归位
    aKick[k * 4] = (rnd() * 2 - 1) * GATHER_KICK;
    aKick[k * 4 + 1] = (rnd() * 2 - 1) * GATHER_KICK * 0.75;
    aKick[k * 4 + 2] = (rnd() * 2 - 1) * GATHER_TWIST;
    aKick[k * 4 + 3] = rnd();
  }
  const base = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = base.index;
  geo.setAttribute('position', base.getAttribute('position'));
  geo.setAttribute('uv', base.getAttribute('uv'));
  geo.setAttribute('aFloor', new THREE.InstancedBufferAttribute(aFloor, 3));
  geo.setAttribute('aSizeF', new THREE.InstancedBufferAttribute(aSizeF, 2));
  geo.setAttribute('aRect', new THREE.InstancedBufferAttribute(aRect, 4));
  geo.setAttribute('aMeta', new THREE.InstancedBufferAttribute(aMeta, 4));
  geo.setAttribute('aOff', new THREE.InstancedBufferAttribute(aOff, 2));
  geo.setAttribute('aKick', new THREE.InstancedBufferAttribute(aKick, 4));
  geo.instanceCount = n;

  const tex = new THREE.TextureLoader().load(url);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;

  const mat = new THREE.ShaderMaterial({
    vertexShader: vert,
    fragmentShader: frag,
    uniforms: {
      uTex: { value: tex },
      uCamRight: { value: new THREE.Vector3(1, 0, 0) },
      uCamUp: { value: new THREE.Vector3(0, 1, 0) },
      uMode: { value: 0 },
      uSpin: { value: 0 },
      uAppear: { value: 0 },
      uHole: { value: 0 },
      uHoleR: { value: 0 },
      uView: { value: new THREE.Vector2(1, 1) },
      uFade: { value: 1 },
      uNarrow: { value: 0 },
      uOrbit: { value: new THREE.Vector3(1, 1, 1) },
      uGather: { value: 1 },
      uWall: { value: 0 },
      uWallScale: { value: 1 },
    },
    transparent: true,
    depthWrite: true,
    depthTest: true,
    // 正片叠底：源 × 目标，不加回目标
    blending: THREE.CustomBlending,
    blendSrc: THREE.DstColorFactor,
    blendDst: THREE.ZeroFactor,
    blendEquation: THREE.AddEquation,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 0;
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  return {
    mesh,
    count: n,
    setState(s, spin, fade = 1, holeR = 0, gather = 1) {
      mat.uniforms.uMode.value = s.mode;
      mat.uniforms.uSpin.value = spin;
      mat.uniforms.uAppear.value = s.appear;
      mat.uniforms.uHole.value = s.hole;
      mat.uniforms.uHoleR.value = holeR;
      mat.uniforms.uFade.value = fade;
      mat.uniforms.uGather.value = gather;
      mesh.visible = s.appear > 0.001 && fade > 0.001;
    },
    setCamera(camera) {
      right.set(1, 0, 0).applyQuaternion(camera.quaternion);
      up.set(0, 1, 0).applyQuaternion(camera.quaternion);
      (mat.uniforms.uCamRight.value as THREE.Vector3).copy(right);
      (mat.uniforms.uCamUp.value as THREE.Vector3).copy(up);
    },
    // 竖屏：镜头已经退远（见 cameraAt 的 pull），画面又窄——横向半径收到八成（环 ±171px 左右、两侧出画）；
    // 纵深加码、前倾略加——前排几行落在球下方，后排从球顶上露头
    setSize(w, h) {
      const k = narrowOf(w / Math.max(1, h));
      (mat.uniforms.uView.value as THREE.Vector2).set(w, h);
      mat.uniforms.uNarrow.value = k;
      (mat.uniforms.uOrbit.value as THREE.Vector3).set(1 - 0.2 * k, 1 + 0.6 * k, 1 + 0.15 * k);
      // 墙态的横向半径：屏幕宽的 0.72 倍换算成世界单位（1 单位 = h / 2·tan(fov/2)·depth px）；
      // 窄屏按参考站的手机倍率放宽（横向 ×1.65）：环带横穿小屏、两侧大量出画，看起来才是铺满的
      mat.uniforms.uWallScale.value =
        ((WALL_SCREEN * w * 2 * Math.tan(THREE.MathUtils.degToRad(WALL_FOV) / 2) * WALL_DEPTH) / Math.max(1, h)) /
        ORBIT_RX *
        (1 + 0.65 * k);
    },
    setWall(progress) {
      mat.uniforms.uWall.value = progress;
    },
  };
}
