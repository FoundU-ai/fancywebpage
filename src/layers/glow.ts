import * as THREE from 'three';

// 炭火点：沿用旅程页的着色器——光晕（大而淡）+ 芯（小而实）两层，普通混合（纸底上 additive 会发白看不见）。
// 暗的星用饱和的带色（淡透明度叠在米色纸上会发灰，色要足）；点亮后芯泛暖白、边缘留带色。
export interface GlowState {
  core: number;
  halo: number;
}

const frag = /* glsl */ `
  uniform vec3 uC0;
  uniform vec3 uC1;
  uniform vec3 uHot;
  uniform float uSoft;
  uniform float uAmp;
  varying float vGlow;
  varying float vAlong;
  #ifndef POINTS
  varying vec2 vP;
  #endif
  void main() {
    // 点：用 gl_PointCoord（只在片元着色器里有）；四边形：用插值过来的 uv
    #ifdef POINTS
    vec2 p = gl_PointCoord;
    #else
    vec2 p = vP;
    #endif
    float d = length(p - 0.5) * 2.0;
    if (d > 1.0) discard;
    float fall = 1.0 - smoothstep(0.0, 1.0, d);
    float a = vGlow * mix(fall, fall * fall, uSoft) * uAmp;
    vec3 dim = mix(uC0, uC1, vAlong) * 0.85;
    float lit = 0.72 * smoothstep(0.08, 0.6, vGlow);
    vec3 col = mix(dim, uHot, lit * mix(fall * fall, 1.0, uSoft));
    gl_FragColor = vec4(col, a);
    #include <colorspace_fragment>
  }
`;

const pointVert = /* glsl */ `
  attribute float aSize;
  attribute float aAlong;
  attribute float aGlow;
  attribute float aSeed;
  uniform float uScale;
  uniform float uBase;
  uniform float uGrow;
  uniform float uMin;
  uniform float uTime;
  uniform float uTwinkle;
  varying float vGlow;
  varying float vAlong;
  void main() {
    vAlong = aAlong;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    // 世界尺寸换算成像素；没亮的点直接画成 0 大小
    float on = step(0.002, aGlow);
    float tw = 1.0 - uTwinkle * (0.5 + 0.5 * sin(uTime * 0.8 + aSeed * 6.2831));
    vGlow = aGlow * tw;
    float px = aSize * (uBase + uGrow * aGlow) * uScale / -mv.z;
    gl_PointSize = max(uMin, px) * on;
    gl_Position = projectionMatrix * mv;
  }
`;

const quadVert = /* glsl */ `
  uniform float uSize;
  uniform float uGlow;
  uniform float uAlong;
  varying float vGlow;
  varying float vAlong;
  varying vec2 vP;
  void main() {
    vGlow = uGlow;
    vAlong = uAlong;
    vP = uv;
    // 在视线空间里摊开：四边形永远正对镜头，尺寸按世界单位给
    vec4 center = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    gl_Position = projectionMatrix * (center + vec4(position.xy * uSize, 0.0, 0.0));
  }
`;

type Uniforms = Record<string, THREE.IUniform>;

const mkUniforms = (hot: string, amp: number, soft: number): Uniforms => ({
  uScale: { value: 1000 },
  uBase: { value: 1 },
  uGrow: { value: 0 },
  uMin: { value: 1.5 },
  uTime: { value: 0 },
  uTwinkle: { value: 0 },
  uSize: { value: 1 },
  uGlow: { value: 0 },
  uAlong: { value: 0.5 },
  uSoft: { value: soft },
  uC0: { value: new THREE.Color('#f46213') },
  uC1: { value: new THREE.Color('#ffe047') },
  uHot: { value: new THREE.Color(hot) },
  uAmp: { value: amp },
});

export interface EmberItem {
  x: number;
  y: number;
  z: number;
  size: number;
  along: number;
  seed: number;
}

export interface EmberSet {
  halo: THREE.Points;
  core: THREE.Points;
  setState(glows: GlowState[]): void;
  setScale(px: number): void;
  setTime(t: number): void;
}

// 一组点共用位置：halo 柔光大而淡、core 芯小而实。
// halo 用浅金、芯用淡黄——米色纸上近白看不出在发光；光晕密集处会叠成团，所以压低上限，让芯成为主角
export function buildEmbers(items: EmberItem[], twinkle: number): EmberSet {
  const n = items.length;
  const pos = new Float32Array(n * 3);
  const along = new Float32Array(n);
  const size = new Float32Array(n);
  const seed = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    pos[i * 3] = items[i].x;
    pos[i * 3 + 1] = items[i].y;
    pos[i * 3 + 2] = items[i].z;
    along[i] = items[i].along;
    size[i] = items[i].size;
    seed[i] = items[i].seed;
  }
  const mk = (soft: number, base: number, grow: number, order: number, hot: string, amp: number) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aAlong', new THREE.BufferAttribute(along, 1));
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const glow = new THREE.BufferAttribute(new Float32Array(n), 1);
    glow.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aGlow', glow);
    const mat = new THREE.ShaderMaterial({
      vertexShader: pointVert,
      fragmentShader: frag,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      uniforms: mkUniforms(hot, amp, soft),
      defines: { POINTS: 1 },
    });
    mat.uniforms.uBase.value = base;
    mat.uniforms.uGrow.value = grow;
    mat.uniforms.uTwinkle.value = twinkle;
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = order;
    return pts;
  };
  const halo = mk(1, 1.3, 1.6, 2, '#ffcd6e', 0.55);
  const core = mk(0, 0.36, 0.5, 3, '#fff6d0', 1);
  const haloAttr = halo.geometry.getAttribute('aGlow') as THREE.BufferAttribute;
  const coreAttr = core.geometry.getAttribute('aGlow') as THREE.BufferAttribute;
  return {
    halo,
    core,
    setState(glows) {
      for (let i = 0; i < n; i++) {
        haloAttr.array[i] = glows[i]?.halo ?? 0;
        coreAttr.array[i] = glows[i]?.core ?? 0;
      }
      haloAttr.needsUpdate = true;
      coreAttr.needsUpdate = true;
    },
    setScale(px) {
      halo.material.uniforms.uScale.value = px;
      core.material.uniforms.uScale.value = px;
    },
    setTime(t) {
      halo.material.uniforms.uTime.value = t;
      core.material.uniforms.uTime.value = t;
    },
  };
}

// 主角：一颗点，但用正对镜头的四边形画——gl_PointSize 有上限，近景时光晕会被裁掉
export interface HeroGlow {
  halo: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  core: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  group: THREE.Group;
  setState(g: GlowState, size: number): void;
}

export function buildHero(): HeroGlow {
  const plane = new THREE.PlaneGeometry(1, 1);
  const mk = (soft: number, hot: string, amp: number, order: number) => {
    const mat = new THREE.ShaderMaterial({
      vertexShader: quadVert,
      fragmentShader: frag,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      uniforms: mkUniforms(hot, amp, soft),
    });
    const mesh = new THREE.Mesh(plane, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    return mesh;
  };
  const halo = mk(1, '#ffcd6e', 0.55, 2);
  const core = mk(0, '#fff6d0', 1, 3);
  const group = new THREE.Group();
  group.add(halo, core);
  return {
    halo,
    core,
    group,
    setState(g, size) {
      const hs = halo.material.uniforms;
      const cs = core.material.uniforms;
      hs.uGlow.value = g.halo;
      cs.uGlow.value = g.core;
      // 光晕大而淡、芯小而实；亮起来时个头再长一点
      hs.uSize.value = size * (1.3 + 1.6 * g.halo);
      cs.uSize.value = size * (0.36 + 0.5 * g.core);
    },
  };
}
