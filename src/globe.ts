import * as THREE from 'three';
import type { Rect } from './handoff/geom';

// 小纸球的「球面」。
// 参考站（DOROT）的小地球没有光影：一张等距圆柱投影的世界地图贴在球上、只有环境光，球心与页面同色，
// 靠陆地包到球边的透视缩短、以及自转看出是个球。这里用同一套机制：地图的俯视渲染先画进离屏纹理，
// 再按正交球面重新采样——中国与邻国的陆地贴到球边，纸球就有了轮廓。
// 球面量从 1（球）回到 0（平面）时映射退化成恒等，与直接渲染分毫不差，所以拖开时「球摊平成地图」
// 是一步连续的形变，不需要淡入淡出；球面量归零后就回到原来的直接渲染。

const VERT = /* glsl */ `
  void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const FRAG = /* glsl */ `
  uniform sampler2D tMap;
  uniform vec4 uRect;    // 盒子在画布上的位置（设备像素）：x、y（自下而上）、宽、高
  uniform vec2 uSize;    // 离屏纹理尺寸（纹素）；盒子的内容画在它的左下角
  uniform float uYaw;    // 绕竖轴转过的角度
  uniform float uTilt;   // 从上方俯看的角度
  uniform float uSphere; // 1 = 球面，0 = 平面
  uniform float uShade;  // 球面的哑光明暗（0 = 没有）
  void main() {
    vec2 local = (gl_FragCoord.xy - uRect.xy) / uRect.zw; // 盒子内 0..1
    vec2 p = (local - 0.5) * 2.0;                        // 圆内 -1..1
    float r2 = dot(p, p);
    // 屏幕上的点 → 球面上的点（正交投影，也是该点的法线）；盒子不是正方形时圆外的点落到球边上
    vec3 N = r2 < 1.0 ? vec3(p, sqrt(max(0.0, 1.0 - r2))) : normalize(vec3(p, 0.0));
    // 把球转回去，看这个位置对应贴图上的哪一点：先俯仰、再绕竖轴
    vec3 P = N;
    float ct = cos(uTilt), st = sin(uTilt);
    P = vec3(P.x, ct * P.y - st * P.z, st * P.y + ct * P.z);
    float cy = cos(uYaw), sy = sin(uYaw);
    P = vec3(cy * P.x - sy * P.z, P.y, sy * P.x + cy * P.z);
    vec2 uv = mix(local, P.xy * 0.5 + 0.5, uSphere);
    // 离屏纹理里存的已经是编码后的颜色（见 makeRT），原样写回画布
    vec4 c = texture2D(tMap, uv * uRect.zw / uSize);
    // 哑光纸球：四边都略暗（球的轮廓才出来，页面与球一样白，光面那一侧靠这个定形），背离光的右下再暗一截。
    // 暗下去不是压黑，而是向纸的阴影色（温润的沙色）靠——暗面仍是纸；连底下的纸一起算（补上的 alpha 是盖一层沙色），
    // 海与陆地明暗一致
    float lambert = dot(N, normalize(vec3(-0.45, 0.55, 0.7)));
    float dark = 0.22 * (1.0 - N.z) + 0.3 * (0.5 - 0.5 * lambert);
    float shade = 1.0 - uShade * uSphere * dark;
    vec3 tint = vec3(0.78, 0.72, 0.6);
    gl_FragColor = vec4(c.rgb * shade + tint * (1.0 - shade) * (1.0 - c.a), c.a + (1.0 - shade) * (1.0 - c.a));
  }
`;

// 离屏纹理按这个步长分配：收展途中盒子每帧都在长，按需只增不减，长过步长才重建一次
const STEP = 256;

function makeRT(w: number, h: number) {
  const rt = new THREE.WebGLRenderTarget(w, h, {
    samples: 4, depthBuffer: true, stencilBuffer: false,
    format: THREE.RGBAFormat, type: THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false,
  });
  // 与直接渲染走同一套编码：默认的离屏渲染是「线性空间混合、输出不编码」，而画布上是材质着色器里先做
  // sRGB 编码再混合——橙黄光点在两种混合下差一截，从球面切回直接渲染那帧会跳。借用 XR 渲染目标的那条路径
  // 让 three 像输出到屏幕一样编码，但纹理格式钉死为 RGBA8（读回来不再解码），这一遍写出的就是画布本该有的像素
  Object.assign(rt, { isXRRenderTarget: true }); // three 的内部标记，类型里没有
  rt.texture.internalFormat = 'RGBA8';
  rt.texture.colorSpace = THREE.SRGBColorSpace;
  return rt;
}

export class Globe {
  /** 球面量：1 = 纸球，0 = 平面（映射恒等） */
  sphere = 0;
  /** 球转过的角度：绕竖轴、从上方俯看 */
  yaw = 0;
  tilt = 0;
  /** 球面的哑光明暗强度（0 = 关） */
  shade = 0.7;
  /** 盒子超过缓冲的这个比例就不再走球面（离屏纹理不必为接近整屏的盒子而巨大）：球面只出现在收展的前半程，用不到 */
  budget = 0.75;
  private rt: THREE.WebGLRenderTarget | null = null;
  private mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      tMap: { value: null }, uRect: { value: new THREE.Vector4() }, uSize: { value: new THREE.Vector2() },
      uYaw: { value: 0 }, uTilt: { value: 0 }, uSphere: { value: 0 }, uShade: { value: 0 },
    },
    transparent: true, depthTest: false, depthWrite: false,
    // 离屏纹理里是预乘过的颜色（与画布一样），按预乘混合写回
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

  /** 盒子在设备像素里占哪一块（与 renderer.setViewport 乘像素比后取整的结果一致） */
  private deviceRect(r: Rect) {
    const pr = this.renderer.getPixelRatio();
    return {
      x: Math.round(r.left * pr), y: Math.round((innerHeight - r.top - r.height) * pr),
      w: Math.round(r.width * pr), h: Math.round(r.height * pr),
    };
  }

  /** 这个盒子走球面划算吗：离屏纹理只需装下盒子本身（盒子画在纹理左下角），所以只看大小、不看它在屏幕的哪个角落 */
  private fits(d: { w: number; h: number }) {
    const pr = this.renderer.getPixelRatio();
    return d.w > 0 && d.h > 0 && d.w <= Math.ceil(innerWidth * pr * this.budget) && d.h <= Math.ceil(innerHeight * pr * this.budget);
  }

  /** 先把场景画进离屏纹理（只画盒子里那一块），再按球面重新采样画回画布上的同一块 */
  render(scene: THREE.Scene, camera: THREE.Camera, rect: Rect, viewport: () => void) {
    const d = this.deviceRect(rect);
    if (!this.rt || this.rt.width < d.w || this.rt.height < d.h) {
      // 视口与相机都按盒子算：纹理里装的就是直接渲染时落在盒子里的那幅画，逐像素对齐
      this.rt?.dispose();
      this.rt = makeRT(Math.ceil(d.w / STEP) * STEP, Math.ceil(d.h / STEP) * STEP);
    }
    const r = this.renderer;
    // 视口写在渲染目标上、而不是 setRenderTarget 之后调 setViewport：渲染途中阴影贴图那一遍会切走再切回渲染目标，
    // 切回时用的是渲染目标自己的 viewport（默认整张），后设的会被冲掉。离屏视口按纹素计（three 不乘像素比）
    this.rt.viewport.set(0, 0, d.w, d.h);
    this.rt.scissor.set(0, 0, d.w, d.h);
    this.rt.scissorTest = false;
    r.setRenderTarget(this.rt);
    r.render(scene, camera);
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
    r.render(this.quad, this.cam);
  }

  /** 画一帧：能走球面就先离屏再重采样，否则直接渲染（调用方已把球面量归零，两种画法一模一样） */
  draw(scene: THREE.Scene, camera: THREE.Camera, rect: Rect | null, viewport: () => void) {
    if (rect && this.sphere > 0.002 && this.fits(this.deviceRect(rect))) this.render(scene, camera, rect, viewport);
    else { this.renderer.setRenderTarget(null); this.renderer.render(scene, camera); }
  }
}
