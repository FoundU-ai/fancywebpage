import * as THREE from 'three';
import type { Rect } from '../handoff/geom';

// 一页里的地球：沿用地图页 globe.ts 的「球面重采样」（俯视图先画进离屏纹理，再按正交球面重新采样），
// 球面量从 1 回到 0 时映射退化成恒等，所以「球摊平成地图」是一步连续的形变。与地图页的三处不同：
//   1. 球是实心的：没画东西的地方（海）当纸色写出去——环里的地球要挡住后面的 logo，纸底不能透
//   2. 只画圆内：环里的地球没有纸片裁它，圆外的点丢掉
//   3. 可以按指定的深度值画：环里按环中心的深度写进深度缓冲，前排 logo（深度更小）压得住它、后排被它挡住

const VERT = /* glsl */ `
  uniform float uDepth;
  void main() { gl_Position = vec4(position.xy, uDepth * 2.0 - 1.0, 1.0); }
`;

const FRAG = /* glsl */ `
  uniform sampler2D tMap;
  uniform vec4 uRect;    // 盒子在画布上的位置（设备像素）：x、y（自下而上）、宽、高
  uniform vec2 uSize;    // 离屏纹理尺寸（纹素）；盒子的内容画在它的左下角
  uniform float uYaw;    // 绕竖轴转过的角度
  uniform float uTilt;   // 从上方俯看的角度
  uniform float uSphere; // 1 = 球面，0 = 平面
  uniform float uShade;  // 球面的哑光明暗（0 = 没有）
  uniform float uAlpha;  // 整颗球的透明度（从环中心的暖光里凝出来）
  uniform float uShadow; // 球投在纸上的柔影强度（0 = 没有）
  uniform float uPass;   // 0 = 只画球（圆外丢弃），1 = 只画影（球那一遍之前单独画，不碰深度）
  uniform vec3 uPaper;   // 纸色（sRGB 编码后的值，直接写回画布）
  void main() {
    vec2 local = (gl_FragCoord.xy - uRect.xy) / uRect.zw; // 盒子内 0..1
    vec2 p = (local - 0.5) * 2.0;                        // 圆内 -1..1
    float r2 = dot(p, p);
    if (uPass > 0.5) {
      // 球投在纸上的柔影，对齐纸球 #ball 的 drop-shadow（0 18px 44px 的 rgba(31,27,22,.16)）：
      // 偏正下方一小截、暖墨色、软边渐隐——两颗球是同一种「浮在纸上」。影这一遍不测不写深度，
      // 所以影盘可以放开画（后排贴球的 logo 已按球的深度让开了）。摊平成纸后没有影
      float sh = uShadow * uSphere * uAlpha;
      if (sh <= 0.001) discard;
      vec2 q = p - vec2(0.02, -0.05);
      float a = (1.0 - smoothstep(0.82, 1.2, length(q))) * 0.17 * sh;
      gl_FragColor = vec4(vec3(0.12, 0.106, 0.086) * a, a);
      return;
    }
    // 留下的范围：球面时是正圆；越摊平越方，四个角长出来变成一张纸（对角线长 √2）
    float keep = mix(1.4143, 1.0, uSphere);
    if (r2 > keep * keep) discard;
    vec3 N = normalize(vec3(p, sqrt(max(0.0, 1.0 - r2))));
    vec3 P = N;
    float ct = cos(uTilt), st = sin(uTilt);
    P = vec3(P.x, ct * P.y - st * P.z, st * P.y + ct * P.z);
    float cy = cos(uYaw), sy = sin(uYaw);
    P = vec3(cy * P.x - sy * P.z, P.y, sy * P.x + cy * P.z);
    vec2 uv = mix(local, P.xy * 0.5 + 0.5, uSphere);
    vec4 c = texture2D(tMap, uv * uRect.zw / uSize);
    // 离屏纹理里是预乘过的颜色；没画东西的地方 alpha 为 0，当纸色——球是实心的
    vec3 flatCol = mix(uPaper, c.rgb / max(c.a, 1e-3), c.a);
    float lambert = dot(N, normalize(vec3(-0.45, 0.55, 0.7)));
    // 边缘压暗 + 背光一侧压暗：陆地与海都是纸色系，球体感全靠这一层明暗
    float dark = 0.22 * (1.0 - N.z) + 0.42 * (0.5 - 0.5 * lambert);
    float shade = 1.0 - uShade * uSphere * dark;
    vec3 tint = vec3(0.78, 0.72, 0.6);
    vec3 rgb = flatCol * shade + tint * (1.0 - shade);
    gl_FragColor = vec4(rgb * uAlpha, uAlpha);
  }
`;

// 离屏纹理按这个步长分配：一次分到展开途中会用到的最大尺寸（见 reserve），之后不再动
const STEP = 256;

function makeRT(w: number, h: number) {
  const rt = new THREE.WebGLRenderTarget(w, h, {
    samples: matchMedia('(pointer: coarse)').matches ? 0 : 4, depthBuffer: true, stencilBuffer: false,
    // 球面重采样只读颜色：多重采样的深度不必解析回纹理（省一遍整张的拷贝）
    resolveDepthBuffer: false, storeMultisampledDepthBuffer: false,
    format: THREE.RGBAFormat, type: THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false,
  });
  // 与直接渲染走同一套编码（见地图页 globe.ts 的说明）：借用 XR 渲染目标的那条路径让 three 像输出到屏幕一样编码
  Object.assign(rt, { isXRRenderTarget: true });
  rt.texture.internalFormat = 'RGBA8';
  rt.texture.colorSpace = THREE.SRGBColorSpace;
  return rt;
}

export class Globe {
  /** 球面量：1 = 球，0 = 平面（映射恒等） */
  sphere = 0;
  /** 球转过的角度：绕竖轴、从上方俯看 */
  yaw = 0;
  tilt = 0;
  /** 球面的哑光明暗强度（0 = 关） */
  shade = 0.9;
  /** 整颗球的透明度 */
  alpha = 1;
  /** 球投在纸上的柔影强度（0 = 关） */
  shadow = 1;
  /** 盒子超过缓冲的这个比例就不再走球面（离屏纹理不必为接近整屏的盒子而巨大） */
  budget = 0.75;
  private rt: THREE.WebGLRenderTarget | null = null;
  private reserveW = 0;
  private reserveH = 0;
  private mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      tMap: { value: null }, uRect: { value: new THREE.Vector4() }, uSize: { value: new THREE.Vector2() },
      uYaw: { value: 0 }, uTilt: { value: 0 }, uSphere: { value: 0 }, uShade: { value: 0 }, uAlpha: { value: 1 }, uShadow: { value: 0 }, uPass: { value: 0 },
      uDepth: { value: 1 },
      uPaper: { value: new THREE.Vector3(0.9804, 0.9647, 0.9373) },
    },
    transparent: true, depthTest: false, depthWrite: false,
    // 离屏纹理里是预乘过的颜色，按预乘混合写回
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
  private quad = new THREE.Scene().add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat));
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  constructor(private renderer: THREE.WebGLRenderer) {}

  /** 缓冲尺寸变了：离屏纹理下次用到时按新尺寸重建 */
  reset() {
    this.rt?.dispose();
    this.rt = null;
  }

  /**
   * 离屏纹理一次分到展开途中会用到的最大尺寸，之后不再重新分配——不然盒子每长过一步就要重新分配一次（每次几十 MB），每回都掉一帧。
   * 最大尺寸 = 盒子从环里那么大（rest）长向整幅画面的路上、刚好超出 budget 改走直画的那一刻
   */
  reserve(rest: Rect) {
    const pr = this.renderer.getPixelRatio();
    const r0 = this.deviceRect(rest);
    const full = { w: innerWidth * pr, h: innerHeight * pr };
    const cap = { w: innerWidth * pr * this.budget, h: innerHeight * pr * this.budget };
    // 盒子按进度 k 从 rest 线性长到 full；宽、高各算长到哪一步先触顶，取早的那个
    const kOf = (a0: number, a1: number, lim: number) => (a1 > a0 ? (lim - a0) / (a1 - a0) : 1);
    const k = Math.max(0, Math.min(1, Math.min(kOf(r0.w, full.w, cap.w), kOf(r0.h, full.h, cap.h))));
    this.reserveW = Math.ceil(r0.w + (full.w - r0.w) * k);
    this.reserveH = Math.ceil(r0.h + (full.h - r0.h) * k);
    if (this.rt && (this.rt.width < this.reserveW || this.rt.height < this.reserveH)) this.reset();
  }

  /** 盒子在设备像素里占哪一块（与 renderer.setViewport 乘像素比后取整的结果一致） */
  deviceRect(r: Rect) {
    const pr = this.renderer.getPixelRatio();
    return {
      x: Math.round(r.left * pr), y: Math.round((innerHeight - r.top - r.height) * pr),
      w: Math.round(r.width * pr), h: Math.round(r.height * pr),
    };
  }

  /** 这个盒子走球面划算吗：离屏纹理只需装下盒子本身 */
  fits(d: { w: number; h: number }) {
    const pr = this.renderer.getPixelRatio();
    return d.w > 0 && d.h > 0 && d.w <= Math.ceil(innerWidth * pr * this.budget) && d.h <= Math.ceil(innerHeight * pr * this.budget);
  }

  /** 先把场景画进离屏纹理（只画盒子里那一块）。视口写在渲染目标上：阴影贴图那一遍会切走再切回，后设的视口会被冲掉 */
  prepare(scene: THREE.Scene, camera: THREE.Camera, rect: Rect, viewport: () => void) {
    const d = this.deviceRect(rect);
    const w = Math.max(d.w, this.reserveW), h = Math.max(d.h, this.reserveH);
    if (!this.rt || this.rt.width < w || this.rt.height < h) {
      this.rt?.dispose();
      this.rt = makeRT(Math.ceil(w / STEP) * STEP, Math.ceil(h / STEP) * STEP);
    }
    const r = this.renderer;
    this.rt.viewport.set(0, 0, d.w, d.h);
    // 剪裁也开到盒子上：纹理比分里的盒子大，清屏只清盒子这一块（剪裁与视口一样写在渲染目标上，阴影贴图那一遍切回来时照旧恢复）
    this.rt.scissor.set(0, 0, d.w, d.h);
    this.rt.scissorTest = true;
    // 离屏那一遍要清空（清屏色透明：球是实心的，圆外与没画东西的地方由片元着色器补纸色）
    const auto = r.autoClear;
    r.autoClear = true;
    r.setRenderTarget(this.rt);
    r.render(scene, camera);
    r.autoClear = auto;
    r.setRenderTarget(null);
    viewport();
    const u = this.mat.uniforms;
    u.tMap.value = this.rt!.texture;
    (u.uRect.value as THREE.Vector4).set(d.x, d.y, d.w, d.h);
    (u.uSize.value as THREE.Vector2).set(this.rt!.width, this.rt!.height);
    u.uYaw.value = this.yaw;
    u.uTilt.value = this.tilt;
    u.uSphere.value = this.sphere;
    u.uShade.value = this.shade;
    u.uAlpha.value = this.alpha;
    u.uShadow.value = this.shadow;
  }

  /**
   * 把球画回画布上的同一块。depth 给 null 时不测深度、不写深度（盖在一切上面）；
   * 给一个深度值（0..1）时按它参与深度测试并写进深度缓冲——环里按环中心的深度画、夹在「环前面的东西」与
   * 「logo 环」两遍之间：前排 logo（深度更小）压得住它，后排 logo 被它挡住。
   * 球之前先单独画一遍影：不测不写深度，只把纸压暗（影盘大也不会切掉要按深度画的 logo）
   */
  blit(depth: number | null) {
    const r = this.renderer;
    const m = this.mat;
    const auto = r.autoClear;
    r.autoClear = false;
    if (this.shadow > 0.001 && this.alpha > 0.001) {
      m.depthTest = false;
      m.depthWrite = false;
      m.uniforms.uDepth.value = 1;
      m.uniforms.uPass.value = 1;
      r.render(this.quad, this.cam);
    }
    m.depthTest = depth !== null;
    m.depthWrite = depth !== null;
    m.depthFunc = THREE.LessEqualDepth;
    m.uniforms.uDepth.value = depth === null ? 1 : depth;
    m.uniforms.uPass.value = 0;
    r.render(this.quad, this.cam);
    r.autoClear = auto;
  }
}
