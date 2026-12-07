// Motor de render WebGL2 compartido por Foto y Video.
// Todo el procesamiento es en coma flotante y se cuantiza UNA sola vez al final.
// Con parámetros en cero el resultado es idéntico píxel a píxel a la entrada.

export const ADJ_KEYS = ['exposure', 'brightness', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'saturation', 'vibrance', 'temp', 'tint', 'fade', 'sharpen', 'clarity', 'grain', 'vignette', 'dehaze', 'glow', 'hue', 'denoise'];
export function defaultAdj() {
  const a = {};
  for (const k of ADJ_KEYS) a[k] = 0;
  a.hsl = Array.from({ length: 8 }, () => [0, 0, 0]);
  a.split = { sh: [0.5, 0.5, 0.5], hi: [0.5, 0.5, 0.5], amt: 0 };
  return a;
}
export function isAdjIdentity(a) {
  if (!a) return true;
  for (const k of ADJ_KEYS) if (a[k]) return false;
  if (a.hsl && a.hsl.some((x) => x[0] || x[1] || x[2])) return false;
  if (a.split && a.split.amt) return false;
  return true;
}
/** suma b*w a a (para mezclar filtro + ajustes del usuario) */
export function addAdj(a, b, w = 1) {
  const r = structuredClone(a);
  if (!b) return r;
  for (const k of ADJ_KEYS) r[k] += (b[k] || 0) * w;
  if (b.hsl) for (let i = 0; i < 8; i++) for (let j = 0; j < 3; j++) r.hsl[i][j] += (b.hsl[i]?.[j] || 0) * w;
  if (b.split && b.split.amt) { r.split = { sh: b.split.sh, hi: b.split.hi, amt: r.split.amt + b.split.amt * w }; }
  return r;
}

export const EFFECTS = [
  { id: 0, name: 'Ninguno' }, { id: 1, name: 'Desenfoque' }, { id: 2, name: 'RGB Split' }, { id: 3, name: 'Glitch' },
  { id: 4, name: 'Pixelado' }, { id: 5, name: 'VHS' }, { id: 6, name: 'Noir' }, { id: 7, name: 'Duotono' },
  { id: 8, name: 'Póster' }, { id: 9, name: 'Espejo' }, { id: 10, name: 'Temblor' }, { id: 11, name: 'Zoom pulso' },
  { id: 12, name: 'Flash' }, { id: 13, name: 'Invertir' }, { id: 14, name: 'Semitono' }, { id: 15, name: 'Luz cálida' },
  { id: 16, name: 'Brillo suave' }, { id: 17, name: 'Tilt-shift' }, { id: 18, name: 'Boceto' }, { id: 19, name: 'Ojo de pez' },
  { id: 20, name: 'Ondas' }, { id: 21, name: 'Neón' }, { id: 22, name: 'Prisma' }, { id: 23, name: 'Película' },
];
export const EFFECTS_NEED_MIPS = new Set([1, 5, 16, 17]);

const VS = `#version 300 es
in vec2 a_pos;
uniform mat3 u_pos; uniform mat3 u_uvm; uniform vec4 u_frame;
out vec2 v_uv; out vec2 v_loc; out vec2 v_g;
void main(){
  vec3 p = u_pos * vec3(a_pos,1.0);
  gl_Position = vec4(p.xy,0.0,1.0);
  v_uv = (u_uvm * vec3(a_pos,1.0)).xy;
  v_loc = a_pos;
  v_g = u_frame.xy + a_pos*u_frame.zw;
}`;

const FS = `#version 300 es
precision highp float;
in vec2 v_uv; in vec2 v_loc; in vec2 v_g;
uniform sampler2D u_tex; uniform sampler2D u_lut; uniform sampler2D u_disp; uniform sampler2D u_mask;
uniform vec2 u_texSize; uniform vec2 u_fullSize; uniform vec2 u_dispScale;
uniform int u_flags;
uniform float u_a[20];
uniform vec3 u_hsl[8];
uniform vec3 u_spl[2]; uniform float u_splAmt;
uniform int u_effect; uniform float u_eff; uniform float u_time; uniform vec3 u_effA; uniform vec3 u_effB;
uniform vec3 u_key; uniform vec3 u_keyP;
uniform int u_maskType; uniform vec4 u_maskR; uniform vec3 u_maskP;
uniform float u_opacity;
out vec4 o;

float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
float luma(vec3 c){ return dot(c, vec3(0.2126,0.7152,0.0722)); }
vec3 rgb2hsv(vec3 c){
  vec4 K = vec4(0.0,-1.0/3.0,2.0/3.0,-1.0);
  vec4 p = mix(vec4(c.bg,K.wz), vec4(c.gb,K.xy), step(c.b,c.g));
  vec4 q = mix(vec4(p.xyw,c.r), vec4(c.r,p.yzx), step(p.x,c.r));
  float d = q.x-min(q.w,q.y); float e = 1.0e-10;
  return vec3(abs(q.z+(q.w-q.y)/(6.0*d+e)), d/(q.x+e), q.x);
}
vec3 hsv2rgb(vec3 c){
  vec4 K = vec4(1.0,2.0/3.0,1.0/3.0,3.0);
  vec3 p = abs(fract(c.xxx+K.xyz)*6.0-K.www);
  return c.z*mix(K.xxx, clamp(p-K.xxx,0.0,1.0), c.y);
}
vec2 cbcr(vec3 c){ return vec2(dot(c,vec3(-0.1687,-0.3313,0.5)), dot(c,vec3(0.5,-0.4187,-0.0813))); }
float maxDim(){ return max(u_fullSize.x,u_fullSize.y); }
vec4 lodS(vec2 uv, float px){ return textureLod(u_tex, uv, log2(max(1.0, px * max(u_texSize.x,u_texSize.y)/maxDim()))); }

void main(){
  vec2 uv = v_uv;
  float E = u_eff; float t = u_time;
  if((u_flags & 1)!=0) uv += texture(u_disp, v_g).rg * u_dispScale;
  // ----- efectos de coordenadas
  if(u_effect==3){ float band=floor(v_g.y*28.0)+floor(t*9.0)*13.0; if(hash(vec2(band,floor(t*11.0)))>1.0-0.4*E) uv.x += (hash(vec2(band,7.0))-0.5)*0.14*E; }
  if(u_effect==4){ vec2 b = vec2(2.0+E*0.05*maxDim())/u_fullSize; vec2 c=(floor(v_g/b)+0.5)*b; uv = v_uv + (c - v_g); }
  if(u_effect==9){ if(uv.x>0.5) uv.x = 1.0-uv.x; }
  if(u_effect==10){ uv += vec2(sin(t*41.0)+sin(t*17.0), cos(t*37.0)+sin(t*23.0))*0.006*E; }
  if(u_effect==11){ float z = 1.0-0.1*E*(0.5+0.5*sin(t*9.42)); uv = 0.5+(uv-0.5)*z; }
  if(u_effect==19){ vec2 p=uv-0.5; float r=length(p); uv = 0.5 + p*mix(1.0, 0.6+r*1.2, E); }
  if(u_effect==20){ uv.x += sin(uv.y*30.0 + t*5.0)*0.012*E; }
  vec4 col = texture(u_tex, uv);
  if(u_effect==2 || u_effect==5 || u_effect==22){
    vec2 off = vec2((u_effect==5?0.004:0.01)*E, u_effect==22?0.006*E:0.0);
    col.r = texture(u_tex, uv+off).r; col.b = texture(u_tex, uv-off).b;
  }
  if(u_effect==1){ col = lodS(uv, 2.0+E*0.03*maxDim()); }
  if(u_effect==17){ float d = smoothstep(0.12,0.45,abs(v_g.y-0.5)); col = mix(col, lodS(uv, 1.0+E*0.02*maxDim()), d); }
  vec3 c = col.rgb;
  // ----- nitidez / reducción de ruido (muestreo local)
  if(u_a[12]!=0.0 || u_a[19]!=0.0){
    vec2 px = 1.0/u_texSize;
    vec3 n = texture(u_tex,uv+vec2(px.x,0)).rgb+texture(u_tex,uv-vec2(px.x,0)).rgb+texture(u_tex,uv+vec2(0,px.y)).rgb+texture(u_tex,uv-vec2(0,px.y)).rgb;
    vec3 n2 = texture(u_tex,uv+px).rgb+texture(u_tex,uv-px).rgb+texture(u_tex,uv+vec2(px.x,-px.y)).rgb+texture(u_tex,uv+vec2(-px.x,px.y)).rgb;
    vec3 blur = (c*4.0 + n*2.0 + n2)/16.0;
    if(u_a[19]!=0.0){ float diff = length(c-blur); c = mix(c, blur, u_a[19]*(1.0-smoothstep(0.02,0.18,diff))); }
    if(u_a[12]!=0.0) c = c + (c-blur)*u_a[12]*2.5;
  }
  // ----- exposición, balance de blancos
  if(u_a[0]!=0.0) c *= exp2(u_a[0]*2.0);
  if(u_a[9]!=0.0){ c *= vec3(1.0+0.16*u_a[9], 1.0+0.02*u_a[9], 1.0-0.16*u_a[9]); }
  if(u_a[10]!=0.0){ c *= vec3(1.0+0.07*u_a[10], 1.0-0.12*u_a[10], 1.0+0.07*u_a[10]); }
  if(u_a[16]!=0.0){ float k=0.12*u_a[16]; c = (c-k)/(1.0-k); float l=luma(c); c = mix(vec3(l), c, 1.0+0.25*u_a[16]); }
  // ----- luces / sombras / blancos / negros
  if(u_a[3]!=0.0 || u_a[4]!=0.0 || u_a[5]!=0.0 || u_a[6]!=0.0){
    float L = clamp(luma(c),0.0,1.0);
    float ws = 1.0-smoothstep(0.0,0.6,L), wh = smoothstep(0.4,1.0,L);
    float d = u_a[4]*0.32*ws*(1.0-0.5*ws) + u_a[3]*0.3*wh + u_a[5]*0.25*smoothstep(0.55,1.0,L) + u_a[6]*0.18*(1.0-smoothstep(0.0,0.35,L));
    c += d;
  }
  // ----- claridad (contraste local)
  if(u_a[13]!=0.0){ vec3 b = lodS(uv, 0.012*maxDim()).rgb; float L=luma(c); float m = 1.0-abs(L-0.5)*1.4; c += (c-b)*u_a[13]*1.2*max(m,0.0); }
  // ----- brillo y contraste
  if(u_a[1]!=0.0) c = pow(max(c,0.0), vec3(exp2(-u_a[1]*0.85)));
  if(u_a[2]!=0.0){ vec3 cc = clamp(c,0.0,1.0); if(u_a[2]>0.0) c = mix(c, cc*cc*(3.0-2.0*cc), u_a[2]); else c = mix(c, 0.5+(c-0.5)*0.45, -u_a[2]); }
  // ----- saturación / intensidad / tono
  if(u_a[7]!=0.0 || u_a[8]!=0.0){
    float L = luma(c);
    if(u_a[7]!=0.0) c = mix(vec3(L), c, 1.0+u_a[7]);
    if(u_a[8]!=0.0){ float s = max(c.r,max(c.g,c.b))-min(c.r,min(c.g,c.b)); c = mix(vec3(L), c, 1.0+u_a[8]*(1.0-s)*1.3); }
  }
  if(u_a[18]!=0.0){ vec3 hsv=rgb2hsv(clamp(c,0.0,1.0)); hsv.x=fract(hsv.x+u_a[18]*0.5); c=hsv2rgb(hsv); }
  // ----- HSL por color
  if((u_flags & 4)!=0){
    vec3 hsv = rgb2hsv(clamp(c,0.0,1.0));
    float hs=0.0, ss=0.0, ls=0.0;
    float centers[8] = float[8](0.0,0.0833,0.1667,0.3333,0.5,0.625,0.75,0.875);
    for(int i=0;i<8;i++){
      float dh = abs(hsv.x-centers[i]); dh = min(dh,1.0-dh);
      float w = clamp(1.0-dh/0.1,0.0,1.0);
      w = w*w*(3.0-2.0*w);
      hs += w*u_hsl[i].x; ss += w*u_hsl[i].y; ls += w*u_hsl[i].z;
    }
    float sw = smoothstep(0.02,0.2,hsv.y);
    hsv.x = fract(hsv.x + hs*0.08*sw + 1.0);
    hsv.y = clamp(hsv.y*(1.0+ss*sw),0.0,1.0);
    vec3 nc = hsv2rgb(hsv);
    nc = ls>0.0 ? mix(nc, vec3(1.0), ls*0.35*sw*hsv.y) : nc*(1.0+ls*0.45*sw*hsv.y);
    c = nc;
  }
  // ----- curvas
  if((u_flags & 2)!=0){
    vec3 cc = clamp(c,0.0,1.0)*(255.0/256.0)+0.5/256.0;
    c = vec3(texture(u_lut,vec2(cc.r,0.5)).r, texture(u_lut,vec2(cc.g,0.5)).g, texture(u_lut,vec2(cc.b,0.5)).b);
  }
  // ----- virado partido
  if(u_splAmt!=0.0){ float L=clamp(luma(c),0.0,1.0); c += u_splAmt*0.3*((u_spl[0]-0.5)*(1.0-L)*(1.0-L) + (u_spl[1]-0.5)*L*L); }
  // ----- desvanecer
  if(u_a[11]!=0.0){ c = u_a[11]>0.0 ? mix(c, c*0.8+0.11, u_a[11]) : mix(c, clamp((c-0.06)/0.88,0.0,1.0), -u_a[11]); }
  // ----- brillo difuso
  if(u_a[17]!=0.0){ vec3 b = lodS(uv, 0.02*maxDim()).rgb; c = 1.0-(1.0-c)*(1.0-b*b*u_a[17]*0.7); }
  // ----- efectos de color
  if(u_effect==5){ c += (hash(v_g*u_fullSize+t)-0.5)*0.12*E; c *= 0.92+0.08*sin(v_g.y*u_fullSize.y*1.6); c = mix(c, lodS(uv, 3.0).rgb, 0.4*E); }
  if(u_effect==6){ float L=luma(c); L = smoothstep(0.05,0.95,L); c = mix(c, vec3(L*L*(3.0-2.0*L)), E); }
  if(u_effect==7){ float L=luma(c); c = mix(c, mix(u_effA,u_effB,L), E); }
  if(u_effect==8){ float lv = mix(12.0,3.0,E); c = floor(c*lv+0.5)/lv; }
  if(u_effect==12){ c += vec3(pow(max(0.0,sin(t*6.2832*1.2)),12.0))*0.8*E; }
  if(u_effect==13){ c = mix(c, 1.0-c, E); }
  if(u_effect==14){ float cs = max(4.0, maxDim()*mix(0.004,0.02,E)); vec2 p = v_g*u_fullSize/cs; vec2 f = fract(p)-0.5; float L = luma(texture(u_tex, uv).rgb); float r = sqrt(1.0-L)*0.7; c = mix(vec3(1.0), vec3(0.05), 1.0-smoothstep(r-0.06, r+0.06, length(f))); }
  if(u_effect==15){ float g = smoothstep(0.9,0.0,length(v_g-vec2(0.05+0.1*sin(t*0.7),0.1))); c = 1.0-(1.0-c)*(1.0-vec3(1.0,0.55,0.2)*g*0.8*E); }
  if(u_effect==16){ vec3 b = lodS(uv, 0.025*maxDim()).rgb; c = 1.0-(1.0-c)*(1.0-b*b*0.55*E); c = mix(c, c*vec3(1.02,1.0,1.03), E); }
  if(u_effect==18){ vec2 px = 1.5/u_texSize; float l1=luma(texture(u_tex,uv+vec2(px.x,0)).rgb), l2=luma(texture(u_tex,uv-vec2(px.x,0)).rgb), l3=luma(texture(u_tex,uv+vec2(0,px.y)).rgb), l4=luma(texture(u_tex,uv-vec2(0,px.y)).rgb); float e = length(vec2(l1-l2,l3-l4))*4.0; c = mix(c, vec3(1.0-clamp(e,0.0,1.0)), E); }
  if(u_effect==21){ vec2 px = 1.5/u_texSize; float l1=luma(texture(u_tex,uv+vec2(px.x,0)).rgb), l2=luma(texture(u_tex,uv-vec2(px.x,0)).rgb), l3=luma(texture(u_tex,uv+vec2(0,px.y)).rgb), l4=luma(texture(u_tex,uv-vec2(0,px.y)).rgb); float e = clamp(length(vec2(l1-l2,l3-l4))*5.0,0.0,1.0); vec3 hue = 0.5+0.5*cos(6.2832*(v_g.x+v_g.y*0.5+t*0.3+vec3(0.0,0.33,0.67))); c = mix(c, hue*e*1.4 + c*0.15, E); }
  if(u_effect==23){ c = mix(c, c*vec3(1.05,1.0,0.88)+vec3(0.03,0.02,0.0), E); c += (hash(v_g*u_fullSize+floor(t*24.0))-0.5)*0.08*E; float sc = step(0.997, hash(vec2(floor(v_g.x*400.0), floor(t*12.0)))); c = mix(c, vec3(0.9), sc*0.5*E); }
  // ----- viñeta y grano
  if(u_a[15]!=0.0){ vec2 p = (v_g-0.5)*vec2(u_fullSize.x/maxDim(), u_fullSize.y/maxDim())*1.6; float d = dot(p,p); float v = smoothstep(0.08,0.75,d); c = u_a[15]>0.0 ? c*(1.0-v*u_a[15]*0.85) : mix(c, vec3(1.0), v*(-u_a[15])*0.8); }
  if(u_a[14]!=0.0){ float n = hash(floor(v_g*u_fullSize)+fract(t)*91.7)-0.5; c += n*u_a[14]*0.2; }
  float a = col.a;
  // ----- croma
  if((u_flags & 8)!=0){
    float d = distance(cbcr(col.rgb), cbcr(u_key));
    float k = smoothstep(u_keyP.x, u_keyP.x+u_keyP.y+0.0001, d);
    a *= k;
    if(u_keyP.z>0.0){ float L=luma(c); c = mix(c, vec3(L), (1.0-smoothstep(u_keyP.x, u_keyP.x+0.25, d))*u_keyP.z); }
  }
  if((u_flags & 16)!=0) a *= texture(u_mask, v_loc).r;
  // ----- máscara de forma
  if(u_maskType>0){
    vec2 p = v_loc - u_maskR.xy; float r=u_maskP.y; p = mat2(cos(r),-sin(r),sin(r),cos(r))*p;
    float f = max(u_maskP.x,0.0005), m=1.0;
    if(u_maskType==1) m = smoothstep(-f,f,p.y);
    else if(u_maskType==2) m = 1.0-smoothstep(u_maskR.w*0.5-f, u_maskR.w*0.5+f, abs(p.y));
    else if(u_maskType==3){ float d = length(p/(u_maskR.zw*0.5)); m = 1.0-smoothstep(1.0-f*4.0,1.0+f*4.0,d); }
    else if(u_maskType==4){ vec2 q = abs(p)-u_maskR.zw*0.5; float d=max(q.x,q.y); m = 1.0-smoothstep(-f,f,d); }
    if(u_maskP.z>0.5) m = 1.0-m;
    a *= m;
  }
  o = vec4(clamp(c,0.0,1.0), a*u_opacity);
}`;

const FX_VS = `#version 300 es
in vec2 a_pos; uniform float u_flip; out vec2 v_uv;
void main(){ v_uv=a_pos; gl_Position=vec4(a_pos.x*2.0-1.0, (a_pos.y*2.0-1.0)*u_flip, 0.0, 1.0); }`;
const FX_FS = `#version 300 es
precision highp float;
in vec2 v_uv; uniform sampler2D u_tex; uniform vec2 u_texSize; uniform vec2 u_dir; uniform int u_mode; uniform vec4 u_p;
out vec4 o;
void main(){
  vec4 c0 = texture(u_tex, v_uv);
  if(u_mode==0){
    float s = max(u_p.x, 0.5); float stp = max(1.0, s/3.0); vec4 acc=vec4(0.0); float ws=0.0;
    for(int i=-15;i<=15;i++){ float x=float(i)*stp; float w=exp(-x*x/(2.0*s*s)); acc += texture(u_tex, v_uv + u_dir*x/u_texSize)*w; ws+=w; }
    o = acc/ws;
  } else if(u_mode==1){
    float r = u_p.x; float rg = u_p.y; vec3 acc=c0.rgb; float ws=1.0;
    for(int ring=1; ring<=3; ring++){
      float rr = r*float(ring)/3.0;
      for(int k=0;k<12;k++){
        float ang = (float(k)+float(ring)*0.5)*0.5236;
        vec3 s = texture(u_tex, v_uv + vec2(cos(ang),sin(ang))*rr/u_texSize).rgb;
        vec3 d = s-c0.rgb; float w = exp(-dot(d,d)/(2.0*rg*rg)) * exp(-float(ring*ring)/4.5);
        acc += s*w; ws += w;
      }
    }
    o = vec4(acc/ws, c0.a);
  } else { o = c0; }
}`;

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}
function program(gl, vs, fs) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.bindAttribLocation(p, 0, 'a_pos');
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); const name = info.name.replace(/\[0\]$/, ''); u[name] = gl.getUniformLocation(p, info.name); }
  return { p, u };
}

// ---- matrices 3x3 (column-major)
const mul = (a, b) => {
  const r = new Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[j * 3 + i] = a[i] * b[j * 3] + a[3 + i] * b[j * 3 + 1] + a[6 + i] * b[j * 3 + 2];
  return r;
};
const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
/** a_pos(0..1) → uv de textura aplicando volteo, rotación (0/90/180/270 horario) y recorte */
export function uvMatrix({ crop, flipH, flipV, rot } = {}) {
  let m = I3;
  if (flipH) m = mul([-1, 0, 0, 0, 1, 0, 1, 0, 1], m);
  if (flipV) m = mul([1, 0, 0, 0, -1, 0, 0, 1, 1], m);
  const r = ((rot || 0) % 360 + 360) % 360;
  if (r === 90) m = mul([0, -1, 0, 1, 0, 0, 0, 1, 1], m); // (x,y)->(y,1-x)
  else if (r === 180) m = mul([-1, 0, 0, 0, -1, 0, 1, 1, 1], m);
  else if (r === 270) m = mul([0, 1, 0, -1, 0, 0, 1, 0, 1], m); // (x,y)->(1-y,x)
  if (crop) m = mul([crop.w, 0, 0, 0, crop.h, 0, crop.x, crop.y, 1], m);
  return m;
}
function posMatrix(dst, W, H, flipY) {
  const { cx, cy, w, h } = dst; const r = dst.rot || 0;
  const co = Math.cos(r), si = Math.sin(r), sy = flipY ? -1 : 1;
  const A = (2 / W) * co * w, B = -(2 / W) * si * h, C = (2 / W) * (cx - 0.5 * co * w + 0.5 * si * h) - 1;
  const D = sy * (2 / H) * si * w, E = sy * (2 / H) * co * h, F = sy * ((2 / H) * (cy - 0.5 * si * w - 0.5 * co * h) - 1);
  return [A, D, 0, B, E, 0, C, F, 1];
}

/** Curva monótona (Fritsch-Carlson) → 256 valores 0..1 */
export function curveTable(pts) {
  const p = [...pts].sort((a, b) => a[0] - b[0]);
  const n = p.length, out = new Float32Array(256);
  if (n < 2) { for (let i = 0; i < 256; i++) out[i] = i / 255; return out; }
  const dx = [], dy = [], m = [];
  for (let i = 0; i < n - 1; i++) { dx[i] = p[i + 1][0] - p[i][0] || 1e-6; dy[i] = (p[i + 1][1] - p[i][1]) / dx[i]; }
  m[0] = dy[0]; m[n - 1] = dy[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = dy[i - 1] * dy[i] <= 0 ? 0 : (dy[i - 1] + dy[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (dy[i] === 0) { m[i] = m[i + 1] = 0; continue; }
    const a = m[i] / dy[i], b = m[i + 1] / dy[i], s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * dy[i]; m[i + 1] = t * b * dy[i]; }
  }
  for (let k = 0; k < 256; k++) {
    const x = k / 255;
    let i = 0;
    if (x <= p[0][0]) { out[k] = p[0][1]; continue; }
    if (x >= p[n - 1][0]) { out[k] = p[n - 1][1]; continue; }
    while (i < n - 2 && x > p[i + 1][0]) i++;
    const hh = dx[i], tt = (x - p[i][0]) / hh, t2 = tt * tt, t3 = t2 * tt;
    out[k] = Math.min(1, Math.max(0, (2 * t3 - 3 * t2 + 1) * p[i][1] + (t3 - 2 * t2 + tt) * hh * m[i] + (-2 * t3 + 3 * t2) * p[i + 1][1] + (t3 - t2) * hh * m[i + 1]));
  }
  return out;
}
export function defaultCurves() { return { rgb: [[0, 0], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]] }; }
export function curvesIdentity(c) {
  if (!c) return true;
  return ['rgb', 'r', 'g', 'b'].every((k) => c[k].length === 2 && c[k][0][0] === 0 && c[k][0][1] === 0 && c[k][1][0] === 1 && c[k][1][1] === 1);
}
export function curvesLUT(c) {
  const M = curveTable(c.rgb), R = curveTable(c.r), G = curveTable(c.g), B = curveTable(c.b);
  const lut = new Uint8Array(256 * 4);
  const at = (t, v) => t[Math.min(255, Math.max(0, Math.round(v * 255)))];
  for (let i = 0; i < 256; i++) {
    const m = M[i];
    lut[i * 4] = Math.round(at(R, m) * 255); lut[i * 4 + 1] = Math.round(at(G, m) * 255); lut[i * 4 + 2] = Math.round(at(B, m) * 255); lut[i * 4 + 3] = 255;
  }
  return lut;
}

export const IS_IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent)) || /[?&]ios(&|$)/.test(location.search);
/** Tamaño máximo de bloque para procesar a resolución completa sin agotar la memoria (iPhone es muy limitado) */
export const TILE_MAX = IS_IOS ? 2048 : 8192;

export class GLRenderer {
  constructor(canvasEl) {
    this.canvas = canvasEl || document.createElement('canvas');
    this.canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
    this.canvas.addEventListener('webglcontextrestored', () => { this.lost = false; this._init(); this.onRestore && this.onRestore(); });
    this._init();
  }
  isLost() { return this.lost || this.gl.isContextLost(); }
  _init() {
    const gl = this.canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: true, alpha: true, antialias: false });
    if (!gl) throw new Error('Tu navegador no soporta WebGL2');
    this.gl = gl;
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    this.main = program(gl, VS, FS);
    this.fx = program(gl, FX_VS, FX_FS);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.tex = {};
    this.white = this._mk();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
  }
  _mk(filter) {
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter || gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  /** Sube una imagen/canvas/video/VideoFrame a la textura "key" */
  upload(key, src, { mips = false } = {}) {
    const gl = this.gl;
    let t = this.tex[key];
    if (!t) t = this.tex[key] = { t: this._mk(), w: 0, h: 0, mips: false };
    const w = src.videoWidth || src.displayWidth || src.naturalWidth || src.width, h = src.videoHeight || src.displayHeight || src.naturalHeight || src.height;
    gl.bindTexture(gl.TEXTURE_2D, t.t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
    t.w = w; t.h = h;
    this.setMips(t, mips);
    return t;
  }
  setMips(t, mips) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, t.t);
    if (mips) gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    t.mips = mips;
  }
  uploadData(key, w, h, data, { internal, format, type, filter } = {}) {
    const gl = this.gl;
    let t = this.tex[key];
    if (!t) t = this.tex[key] = { t: this._mk(filter), w, h };
    gl.bindTexture(gl.TEXTURE_2D, t.t);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal || gl.RGBA8, w, h, 0, format || gl.RGBA, type || gl.UNSIGNED_BYTE, data);
    t.w = w; t.h = h;
    return t;
  }
  uploadDisp(field) { // {w,h,data: Float32Array rg}
    const gl = this.gl;
    return this.uploadData('disp', field.w, field.h, field.data, { internal: gl.RG16F, format: gl.RG, type: gl.FLOAT });
  }
  uploadLUT(lut) { return this.uploadData('lut', 256, 1, lut); }
  uploadMask(key, w, h, u8) { // máscara de 1 canal
    const gl = this.gl;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const t = this.uploadData(key, w, h, u8, { internal: gl.R8, format: gl.RED, type: gl.UNSIGNED_BYTE });
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    return t;
  }
  free(key) { const t = this.tex[key]; if (t) { this.gl.deleteTexture(t.t); delete this.tex[key]; } }

  resize(w, h) {
    w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
  }
  clear(rgba = [0, 0, 0, 0]) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(...rgba); gl.clear(gl.COLOR_BUFFER_BIT);
  }

  /**
   * Dibuja una capa. opts:
   *  tex (de upload), dst {cx,cy,w,h,rot} en px de salida (por defecto: todo el lienzo),
   *  uv {crop,flipH,flipV,rot}, adj, lut (true usa 'lut'), disp (true usa 'disp'), mask (clave textura máscara IA),
   *  effect {id,amount,a,b}, time, chroma {color:[r,g,b],sim,smooth,spill}, shape {type,cx,cy,w,h,feather,rot,invert},
   *  opacity, blend, frame [gx,gy,gw,gh] (para teselas), fullSize [w,h]
   */
  draw(o) {
    const gl = this.gl, { p, u } = this.main;
    const W = this.canvas.width, H = this.canvas.height;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.useProgram(p);
    if (o.blend) { gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); }
    else gl.disable(gl.BLEND);
    const dst = o.dst || { cx: W / 2, cy: H / 2, w: W, h: H, rot: 0 };
    gl.uniformMatrix3fv(u.u_pos, false, posMatrix(dst, W, H, true));
    gl.uniformMatrix3fv(u.u_uvm, false, o.uvm || uvMatrix(o.uv));
    gl.uniform4fv(u.u_frame, o.frame || [0, 0, 1, 1]);
    const tex = o.tex;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex.t); gl.uniform1i(u.u_tex, 0);
    gl.uniform2f(u.u_texSize, tex.w, tex.h);
    const fs = o.fullSize || [dst.w, dst.h];
    gl.uniform2f(u.u_fullSize, fs[0], fs[1]);
    gl.uniform2fv(u.u_dispScale, o.dispScale || [1, 1]);
    const a = o.adj || defaultAdj();
    let flags = 0;
    if (o.disp && this.tex.disp) { flags |= 1; gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.tex.disp.t); gl.uniform1i(u.u_disp, 2); }
    if (o.lut && this.tex.lut) { flags |= 2; gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.tex.lut.t); gl.uniform1i(u.u_lut, 1); }
    const hslOn = a.hsl && a.hsl.some((x) => x[0] || x[1] || x[2]);
    if (hslOn) { flags |= 4; gl.uniform3fv(u.u_hsl, a.hsl.flat()); }
    if (o.chroma) { flags |= 8; gl.uniform3fv(u.u_key, o.chroma.color); gl.uniform3f(u.u_keyP, o.chroma.sim, o.chroma.smooth, o.chroma.spill || 0); }
    if (o.mask && this.tex[o.mask]) { flags |= 16; gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.tex[o.mask].t); gl.uniform1i(u.u_mask, 3); }
    // unidades sin usar → textura blanca (evita avisos)
    if (!(flags & 1)) { gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.white); gl.uniform1i(u.u_disp, 2); }
    if (!(flags & 2)) { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.white); gl.uniform1i(u.u_lut, 1); }
    if (!(flags & 16)) { gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.white); gl.uniform1i(u.u_mask, 3); }
    gl.uniform1i(u.u_flags, flags);
    gl.uniform1fv(u.u_a, ADJ_KEYS.map((k) => a[k] || 0));
    const sp = a.split || { amt: 0 };
    gl.uniform1f(u.u_splAmt, sp.amt || 0);
    if (sp.amt) gl.uniform3fv(u.u_spl, [...sp.sh, ...sp.hi]);
    const ef = o.effect || { id: 0 };
    gl.uniform1i(u.u_effect, ef.id || 0);
    gl.uniform1f(u.u_eff, ef.amount ?? 0.6);
    gl.uniform3fv(u.u_effA, ef.a || [0.1, 0.05, 0.3]);
    gl.uniform3fv(u.u_effB, ef.b || [1, 0.75, 0.4]);
    gl.uniform1f(u.u_time, o.time || 0);
    const sh = o.shape;
    gl.uniform1i(u.u_maskType, sh ? sh.type : 0);
    if (sh) { gl.uniform4f(u.u_maskR, sh.cx, sh.cy, sh.w, sh.h); gl.uniform3f(u.u_maskP, sh.feather || 0.01, sh.rot || 0, sh.invert ? 1 : 0); }
    gl.uniform1f(u.u_opacity, o.opacity ?? 1);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  // ----- pasadas auxiliares (desenfoque gaussiano, bilateral) sobre FBO
  _fbo(w, h) {
    const gl = this.gl, t = this._mk();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return { t, f, w, h };
  }
  _fxPass(srcTex, w, h, mode, dir, params, target) {
    const gl = this.gl, { p, u } = this.fx;
    gl.useProgram(p); gl.disable(gl.BLEND);
    if (target) { gl.bindFramebuffer(gl.FRAMEBUFFER, target.f); gl.viewport(0, 0, w, h); gl.uniform1f(u.u_flip, 1); }
    else { this.resize(w, h); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h); gl.uniform1f(u.u_flip, -1); }
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, srcTex); gl.uniform1i(u.u_tex, 0);
    gl.uniform2f(u.u_texSize, w, h); gl.uniform2fv(u.u_dir, dir); gl.uniform1i(u.u_mode, mode); gl.uniform4fv(u.u_p, params);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }
  /** Devuelve un canvas 2D con el resultado del filtro: 'gauss' (sigma) o 'bilateral' (radio, rango) */
  filterCanvas(src, kind, a, b = 0.1) {
    if (Math.max(src.width, src.height) > TILE_MAX) {
      const margin = Math.ceil(kind === 'gauss' ? a * 3.5 : a * 1.5) + 4;
      return tiled(src, margin, (tile) => this.filterCanvas(tile, kind, a, b));
    }
    const gl = this.gl, w = src.width, h = src.height;
    const t = this.upload('__fx', src);
    if (kind === 'gauss') {
      const f1 = this._fbo(w, h);
      this._fxPass(t.t, w, h, 0, [1, 0], [a, 0, 0, 0], f1);
      this._fxPass(f1.t, w, h, 0, [0, 1], [a, 0, 0, 0], null);
      gl.deleteFramebuffer(f1.f); gl.deleteTexture(f1.t);
    } else {
      this._fxPass(t.t, w, h, 1, [0, 0], [a, b, 0, 0], null);
    }
    this.free('__fx');
    const out = document.createElement('canvas'); out.width = w; out.height = h;
    out.getContext('2d').drawImage(this.canvas, 0, 0);
    return out;
  }
  /** Copia el lienzo GL actual a un canvas 2D */
  snapshot() {
    const c = document.createElement('canvas');
    c.width = this.canvas.width; c.height = this.canvas.height;
    c.getContext('2d').drawImage(this.canvas, 0, 0);
    return c;
  }
}

let shared;
/** Renderizador compartido para tareas fuera de pantalla (exportar, filtros). Se recrea si iOS lo descarta. */
export function sharedRenderer() { if (!shared || shared.isLost()) shared = new GLRenderer(); return shared; }

/** Libera de inmediato la memoria de un canvas (Safari no la libera hasta el GC) */
export function releaseCanvas(c) { if (c && c.width) { c.width = 0; c.height = 0; } }

/** Procesa un canvas grande por bloques con margen: fn(tile) → canvas del mismo tamaño que tile */
export function tiled(src, margin, fn, max = TILE_MAX) {
  const W = src.width, H = src.height;
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const octx = out.getContext('2d');
  const T = Math.max(256, max - 2 * margin);
  for (let y = 0; y < H; y += T) for (let x = 0; x < W; x += T) {
    const sx = Math.max(0, x - margin), sy = Math.max(0, y - margin);
    const tw = Math.min(W, x + T + margin) - sx, th = Math.min(H, y + T + margin) - sy;
    const tile = document.createElement('canvas'); tile.width = tw; tile.height = th;
    tile.getContext('2d').drawImage(src, sx, sy, tw, th, 0, 0, tw, th);
    const res = fn(tile, sx, sy);
    const cw = Math.min(T, W - x), ch = Math.min(T, H - y);
    octx.drawImage(res, x - sx, y - sy, cw, ch, x, y, cw, ch);
    if (res !== tile) releaseCanvas(res);
    releaseCanvas(tile);
  }
  return out;
}

/**
 * Renderiza una imagen completa a resolución nativa. En iPhone (o si excede la textura máxima) lo hace por bloques.
 * opts.frame0/full0: posición de src dentro de una imagen mayor (para efectos que dependen de la posición).
 */
export function renderFull(src, opts) {
  const r = sharedRenderer();
  const W = src.width, H = src.height;
  const F0 = opts.frame0 || [0, 0, 1, 1], full = opts.full0 || [W, H];
  if (opts.lutData) r.uploadLUT(opts.lutData);
  if (opts.dispField) r.uploadDisp(opts.dispField);
  const mips = opts.mips;
  const max = Math.min(r.maxTex, TILE_MAX);
  if (W <= max && H <= max) {
    const out = document.createElement('canvas'); out.width = W; out.height = H;
    const t = r.upload('__full', src, { mips });
    r.resize(W, H); r.clear();
    r.draw({ ...opts, tex: t, fullSize: full, frame: F0 });
    out.getContext('2d').drawImage(r.canvas, 0, 0);
    r.free('__full');
    return out;
  }
  const big = Math.max(W, H);
  const M = Math.ceil(Math.max(96, big * (opts.dispField ? 0.07 : 0.04)));
  const out = tiled(src, M, (tile, sx, sy) => {
    const tw = tile.width, th = tile.height;
    const t = r.upload('__full', tile, { mips });
    r.resize(tw, th); r.clear();
    const fr = [F0[0] + (sx / W) * F0[2], F0[1] + (sy / H) * F0[3], (tw / W) * F0[2], (th / H) * F0[3]];
    r.draw({ ...opts, tex: t, fullSize: full, frame: fr, dispScale: [W / tw, H / th] });
    const c = document.createElement('canvas'); c.width = tw; c.height = th;
    c.getContext('2d').drawImage(r.canvas, 0, 0);
    return c;
  }, max);
  r.free('__full');
  return out;
}
