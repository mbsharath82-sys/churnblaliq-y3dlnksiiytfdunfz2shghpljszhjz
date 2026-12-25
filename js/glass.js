/* The material. A small WebGL2 renderer for one body of glass over a flat page.
   1. page pass     the visible page, drawn as grayscale panels, so there is something real to refract
   2. form pass     40 beads -> a smooth pressure field U(x,y); the solid is z*z < U
   3. light pass    a sheet of light pushed through the solid and landed on the page: shadow + caustics
   4. final pass    shadow, then the glass itself, ray-marched with refraction and one internal bounce */
(() => {
  const N = CN.N;
  const K = 0.05; // how eagerly beads flow together

  const HEAD = `#version 300 es
precision highp float;precision highp int;`;

  const QUAD_VS = `${HEAD}
uniform vec4 rect;uniform vec2 view;in vec2 a;out vec2 uv;
void main(){uv=a;vec2 p=mix(rect.xy,rect.zw,a);gl_Position=vec4(p/view*2.,0,1);}`;

  const PAGE_FS = `${HEAD}
uniform sampler2D ink,ink2;uniform float two;uniform vec3 disc;uniform vec2 view;uniform float scale;in vec2 uv;out vec4 o;
void main(){float c=texture(ink,uv).r;
 if(two>.5){vec2 p=gl_FragCoord.xy/scale-view*.5;float m=smoothstep(.75,-.75,length(p-disc.xy)-disc.z);c=mix(c,texture(ink2,uv).r,m);}
 o=vec4(c,c,c,1);}`;

  const FORM_FS = `${HEAD}
uniform vec4 b[${N}];uniform vec4 dom;in vec2 uv;out vec4 o;
void main(){vec2 p=dom.xy+(uv*2.-1.)*dom.zw;float m=-1e9;
 for(int i=0;i<${N};i++){vec2 d=p-b[i].xy;m=max(m,(b[i].z-dot(d,d))/${K}+b[i].w);}
 float s=0.;vec2 g=vec2(0);
 for(int i=0;i<${N};i++){vec2 d=p-b[i].xy;float w=exp((b[i].z-dot(d,d))/${K}+b[i].w-m);s+=w;g-=2.*d*w;}
 o=vec4(${K}*(m+log(s)),g/s,1);}`;

  // Shared by the light pass and the final pass. f<0 inside; n is the unnormalised gradient.
  const SOLID = `
uniform sampler2D form;uniform vec4 dom;uniform float flatK;
float solid(vec3 p,out vec3 n){vec3 u=textureLod(form,(p.xy-dom.xy)/dom.zw*.5+.5,0.).xyz;
 float k=1.+max(u.x,0.)*flatK;float q=u.x>0.?u.x/k:u.x;float dq=u.x>0.?1./(k*k):1.;
 n=vec3(-dq*u.yz,2.*p.z);return p.z*p.z-q;}
vec3 through(vec3 p,vec3 d,int steps,out vec3 n){float t=.02;
 for(int i=0;i<steps;i++){float f=solid(p+d*t,n);if(f>-.0006)break;t+=max(-f/(length(n)+sqrt(-f)),.0015);}
 vec3 e=p+d*t;solid(e,n);n=normalize(n);return e;}`;

  const LIGHT_VS = `${HEAD}
${SOLID}
uniform mat3 rot;uniform vec3 at;uniform float size,gap;uniform vec3 sun;uniform vec4 land;uniform float mode;
in vec2 a;out vec2 was,now;out float ok;
void main(){vec2 xy=dom.xy+(a*2.-1.)*dom.zw;vec3 u=textureLod(form,a,0.).xyz;
 ok=u.x>0.?1.:0.;float k=1.+max(u.x,0.)*flatK;vec3 p=vec3(xy,sqrt(max(u.x,0.)/k));vec3 l=sun*rot;vec3 n;
 solid(p,n);n=normalize(n);vec3 w=rot*p*size+at;was=w.xy+sun.xy*((-gap-w.z)/sun.z);now=was;
 if(mode>.5&&ok>.5){vec3 r=refract(l,n,1./1.46);vec3 m;vec3 e=through(p,r,9,m);vec3 x=refract(r,-m,1.46);
  if(dot(x,x)<.1)ok=0.;else{vec3 X=rot*x;vec3 E=rot*e*size+at;if(X.z>-.12)ok=0.;else now=E.xy+X.xy*((-gap-E.z)/X.z);}}
 gl_Position=vec4((now-land.xy)/land.zw,0,1);}`;
  const LIGHT_FS = `${HEAD}
uniform float mode;in vec2 was,now;in float ok;out vec4 o;
void main(){if(ok<.98)discard;
 if(mode<.5){o=vec4(0,1,0,1);return;}
 float A=length(dFdx(was))*length(dFdy(was)),B=length(dFdx(now))*length(dFdy(now));
 o=vec4(min(A/max(B,1e-4),9.),0,0,1);}`;

  const SHADE_FS = `${HEAD}
uniform sampler2D lit;uniform vec4 land;uniform vec2 view;uniform float scale,tone,cam,gap,fade,soft;out vec4 o;
float hash(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}
void main(){vec2 p=(gl_FragCoord.xy/scale-view*.5)*(cam+gap)/cam;vec2 q=(p-land.xy)/land.zw;vec2 uv=q*.5+.5;
 float edge=smoothstep(1.,.8,max(abs(q.x),abs(q.y)));
 float sh=0.,ca=0.;
 for(int i=0;i<26;i++){float k=(float(i)+.5)/26.,an=float(i)*2.39996;vec2 v=vec2(cos(an),sin(an))*sqrt(k)/land.zw*soft;
  sh+=textureLod(lit,uv+v*.2,4.).g;ca+=textureLod(lit,uv+v*mix(.035,.11,tone),mix(1.9,3.6,tone)).r;}
 sh/=26.;ca/=26.;
 float white=ca*mix(1.,.8,tone)-sh;                       // energy moved, not added
 float dark=clamp(-white,0.,1.)*.42*tone*edge;
 float glow=max(ca-.08,0.)*.55*(1.-tone)*edge;
 float n=(hash(gl_FragCoord.xy)-.5)/255.;
 glow=1.-exp(-glow);
 float g=clamp(glow,0.,1.)*fade;o=vec4(vec3(g),clamp(dark+n*step(.002,dark),0.,1.)*fade);}`;

  const GLASS_FS = `${HEAD}
${SOLID}
uniform sampler2D page;uniform mat3 rot;uniform vec3 at;uniform float size,gap,cam,scale,tone,hz,fade;uniform vec2 view,pageRes;uniform vec2 look;out vec4 o;
float hash(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}
// A softbox: a rounded rectangle of light hung in direction c.
float lamp(vec3 d,vec3 c,vec2 s,float soft){float k=dot(d,c);if(k<=0.)return 0.;
 vec3 x=normalize(cross(vec3(0,1,0),c)),y=cross(c,x);vec2 q=abs(vec2(dot(d,x),dot(d,y))/k)-s+.08;
 return smoothstep(soft,-soft,length(max(q,0.))+min(max(q.x,q.y),0.)-.08);}
// The studio. tone 1 = bright field (white cloth, black flags); tone 0 = dark field (black room, strip lights).
float studio(vec3 d){
 vec3 L=normalize(vec3(-.62+look.x*.18,.74+look.y*.14,.62));
 float key=lamp(d,L,vec2(.56,.32),.05)*(.35+1.1*smoothstep(-.1,1.,d.y-d.x*.35));
 float bar=lamp(d,normalize(vec3(.93,.18,.36)),vec2(.07,1.1),.035);
 float low=lamp(d,normalize(vec3(.25,-.93,.28)),vec2(1.1,.12),.12);
 float rimL=lamp(d,normalize(vec3(-.93,.16,-.42)),vec2(.20,1.5),.22);
 float rimR=lamp(d,normalize(vec3(.90,-.1,-.42)),vec2(.26,1.6),.26);
 float rimT=lamp(d,normalize(vec3(.05,.93,-.42)),vec2(1.3,.12),.2);
 float cloth=smoothstep(-.36,-.93,d.z);
 float up=smoothstep(-.3,1.,d.y);
 float bright=cloth*1.06+.01+(1.-cloth)*(up*.12+.95*smoothstep(.1,.9,d.z)*smoothstep(-.5,.9,d.y))+key*17.+bar*9.+low*2.2;
 float dark=.003+up*.015+key*22.+bar*13.+low*4.+rimL*1.5+rimR*2.2+rimT*1.6;
 return mix(dark,bright,tone);}
float paper(vec3 p,vec3 d,float blur){ // p, d in world space
 float face=smoothstep(.16,mix(.42,.8,tone),-d.z);if(face<=0.)return studio(d);
 vec2 h=p.xy+d.xy*((-gap-p.z)/min(d.z,-.05));vec2 uv=h*cam/(cam+gap)/view+.5;
 vec2 e=smoothstep(vec2(-.22),vec2(-.02),uv)*smoothstep(vec2(1.22),vec2(1.02),uv);
 vec2 dx=dFdx(uv)*pageRes,dy=dFdy(uv)*pageRes;float w=max(dot(dx,dx),dot(dy,dy));float lod=w>4000.?1.:clamp(.5*log2(w+1e-6),0.,5.); // a jump that big is a fold, not a slope
 float c=textureLod(page,clamp(uv,.001,.999),max(lod-.35,blur)).r;
 return mix(studio(d),c,face*mix(1.,e.x*e.y,.85));}
void main(){
 vec2 px=gl_FragCoord.xy/scale-view*.5;vec3 roW=vec3(0,0,cam),rdW=normalize(vec3(px,0)-roW);
 vec3 ro=(roW-at)*rot/size,rd=rdW*rot;
 vec3 lo=vec3(dom.xy-dom.zw,-hz),hi=vec3(dom.xy+dom.zw,hz);
 vec3 a=(lo-ro)/rd,b=(hi-ro)/rd,mn=min(a,b),mx=max(a,b);
 float t=max(max(mn.x,mn.y),mn.z),end=min(min(mx.x,mx.y),mx.z);if(t>end)discard;
 vec3 n;float pixel=cam/(scale*size*cam),near=1e9,tn=t;bool hit=false;
 for(int i=0;i<44;i++){float f=solid(ro+rd*t,n);float d=f/max(length(n),1e-3);
  if(d<near){near=d;tn=t;}
  if(d<pixel*.15){hit=true;break;}
  t+=d*.96;if(t>end)break;}
 float cover=1.;if(!hit){cover=smoothstep(1.,0.,near/pixel);if(cover<=.004)discard;t=tn;}
 vec3 p=ro+rd*t;solid(p,n);n=normalize(n);if(dot(n,rd)>-.02)n=normalize(n-rd*(dot(n,rd)+.02));
 float c0=-dot(n,rd),fr=.04+.96*pow(1.-c0,5.);
 // first surface; the last few degrees are held as a clean contour, dark on paper and bright on black
 float mirror=mix(studio(rot*reflect(rd,n)),mix(.85,.03,tone),smoothstep(.34,.05,c0));
 // into the glass
 vec3 r=refract(rd,n,1./1.46),m;vec3 e=through(p,r,22,m);float len=distance(p,e);
 vec3 x0=refract(r,-m,1.44),x1=refract(r,-m,1.46),x2=refract(r,-m,1.485);
 bool shut=dot(x1,x1)<.1;float fb=shut?1.:.04+.96*pow(1.-clamp(dot(x1,m),0.,1.),5.);
 vec3 back=reflect(r,-m);float out1=0.,out2;
 if(!shut){vec3 E=rot*e*size+at;if(dot(x2,x2)<.1)x2=x1;
  out1=(paper(E,rot*x0,0.)+paper(E,rot*x1,0.)*2.+paper(E,rot*x2,0.))*.25;}
 if(fb>.12){ // what stays inside takes one more trip
  vec3 m2;vec3 e2=through(e-m*.004,back,14,m2);
  vec3 y=refract(back,-m2,1.46);if(dot(y,y)<.1)y=reflect(back,-m2);
  out2=paper(rot*e2*size+at,rot*y,1.2);
 }else out2=studio(rot*back)*.8;
 float body=mix(out1,out2,fb)*exp(-len*mix(.06,.018,tone));
 body*=1.-.62*tone*smoothstep(.62,.12,c0); // paper has no black to lend the edge, so the edge brings its own
 float c=mix(body,mirror,fr);
 c=c<.86?c:.86+.14*(1.-exp(-(c-.86)/.14)); // shoulder
 c+=(hash(gl_FragCoord.xy)-.5)/255.;
 cover*=fade;o=vec4(vec3(clamp(c,0.,1.)*cover),cover);}`;

  function create(canvas) {
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'high-performance' });
    if (!gl || !(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))) return null;
    gl.getExtension('EXT_float_blend');

    const program = (vs, fs) => {
      const p = gl.createProgram();
      for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
        const s = gl.createShader(type);
        gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      }
      gl.bindAttribLocation(p, 0, 'a');
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const u = {};
      for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) {
        const name = gl.getActiveUniform(p, i).name.replace('[0]', '');
        u[name] = gl.getUniformLocation(p, name);
      }
      return { p, u };
    };
    const target = (w, h, mip, type = gl.HALF_FLOAT, inner = gl.RGBA16F) => {
      const tex = gl.createTexture(), fbo = gl.createFramebuffer(), levels = mip ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texStorage2D(gl.TEXTURE_2D, levels, inner, w, h);
      wrap(mip);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return { tex, fbo, w, h };
    };
    const wrap = (mip) => {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    };

    const pagePass = program(QUAD_VS, PAGE_FS), formPass = program(QUAD_VS, FORM_FS), lightPass = program(LIGHT_VS, LIGHT_FS);
    const shadePass = program(QUAD_VS, SHADE_FS), glassPass = program(QUAD_VS, GLASS_FS);

    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const G = 180, grid = [], index = [];
    for (let y = 0; y <= G; y++) for (let x = 0; x <= G; x++) grid.push(x / G, y / G);
    for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) { const i = y * (G + 1) + x; index.push(i, i + 1, i + G + 1, i + 1, i + G + 2, i + G + 1); }
    const sheet = gl.createBuffer(), order = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, sheet); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(grid), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, order); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(index), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);

    const form = target(224, 224, false), lit = target(512, 512, true);
    let page = null, vw = 0, vh = 0, scale = 1;
    const logm = new Float32Array(N), beads = new Float32Array(N * 4);

    const use = (pass, buffer = quad) => { gl.useProgram(pass.p); gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); return pass.u; };
    const bind = (unit, tex, loc) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(loc, unit); };
    const rect = (u, x0, y0, x1, y1, w = vw, h = vh) => { gl.uniform4f(u.rect, x0, y0, x1, y1); gl.uniform2f(u.view, w, h); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); };

    // Weigh each bead by how crowded it is, so stacked beads do not swell and a stroke keeps its drawn width.
    const near = new Float32Array(N * N), mass = new Float32Array(N);
    function settle(src) {
      for (let i = 0; i < N; i++) for (let j = i; j < N; j++) {
        const dx = src[i * 3] - src[j * 3], dy = src[i * 3 + 1] - src[j * 3 + 1];
        near[i * N + j] = near[j * N + i] = Math.exp(-(dx * dx + dy * dy) / K);
      }
      mass.fill(1);
      for (let it = 0; it < 7; it++) for (let i = 0; i < N; i++) {
        let s = 0;
        for (let j = 0; j < N; j++) s += near[i * N + j] * mass[j];
        mass[i] /= it ? Math.sqrt(s) : s;
      }
      for (let i = 0; i < N; i++) logm[i] = Math.log(mass[i] + 1e-9);
    }

    return {
      gl,
      resize(w, h, dpr) {
        vw = w; vh = h; scale = dpr;
        canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
        const ps = Math.min(dpr, 1.5);
        if (page) { gl.deleteTexture(page.tex); gl.deleteFramebuffer(page.fbo); }
        page = target(Math.round(w * ps), Math.round(h * ps), true, gl.UNSIGNED_BYTE, gl.RGBA8);
        page.scale = page.w / w;
      },
      texture(source, old) {
        const tex = old || gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, source);
        gl.generateMipmap(gl.TEXTURE_2D);
        wrap(true);
        return tex;
      },
      drop(tex) { gl.deleteTexture(tex); },
      /* panels: [{tex, tex2?, disc?:[x,y,r], x, y, w, h}] in CSS px from the top left
         f: {beads, x, y, size, yaw, pitch, roll, flat, tone, gap, look:[x,y], fade} */
      draw(panels, f, base = 1) {
        // page
        gl.disable(gl.BLEND);
        gl.bindFramebuffer(gl.FRAMEBUFFER, page.fbo);
        gl.viewport(0, 0, page.w, page.h);
        gl.clearColor(base, base, base, 1); gl.clear(gl.COLOR_BUFFER_BIT);
        let u = use(pagePass);
        gl.uniform1f(u.scale, page.scale);
        for (const q of panels) {
          bind(0, q.tex, u.ink); bind(1, q.tex2 || q.tex, u.ink2);
          gl.uniform1f(u.two, q.tex2 ? 1 : 0);
          if (q.disc) gl.uniform3f(u.disc, q.disc[0] - vw / 2, vh / 2 - q.disc[1], q.disc[2]);
          rect(u, q.x - vw / 2, vh / 2 - q.y - q.h, q.x + q.w - vw / 2, vh / 2 - q.y);
        }
        gl.bindTexture(gl.TEXTURE_2D, page.tex); gl.generateMipmap(gl.TEXTURE_2D);

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
        if (!f || f.fade <= 0.001) return;

        // form
        settle(f.beads);
        let x0 = 9, x1 = -9, y0 = 9, y1 = -9, rm = 0;
        for (let i = 0; i < N; i++) {
          const x = f.beads[i * 3], y = f.beads[i * 3 + 1], r = f.beads[i * 3 + 2];
          beads.set([x, y, r * r, logm[i]], i * 4);
          x0 = Math.min(x0, x - r); x1 = Math.max(x1, x + r); y0 = Math.min(y0, y - r); y1 = Math.max(y1, y + r); rm = Math.max(rm, r);
        }
        const pad = 0.16 + K, dom = [(x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2 + pad, (y1 - y0) / 2 + pad];
        const hz = Math.sqrt(rm * rm / (1 + rm * rm * f.flat)) * 1.12 + 0.05;
        gl.bindFramebuffer(gl.FRAMEBUFFER, form.fbo);
        gl.viewport(0, 0, form.w, form.h);
        u = use(formPass);
        gl.uniform4fv(u.b, beads); gl.uniform4fv(u.dom, dom);
        rect(u, -1, -1, 1, 1, 2, 2);

        // where it is
        const cy = Math.cos(f.yaw), sy = Math.sin(f.yaw), cx = Math.cos(f.pitch), sx = Math.sin(f.pitch), cz = Math.cos(f.roll), sz = Math.sin(f.roll);
        const rot = [cz * cy, sz * cy, -sy, cz * sy * sx - sz * cx, sz * sy * sx + cz * cx, cy * sx, cz * sy * cx + sz * sx, sz * sy * cx - cz * sx, cy * cx];
        const S = f.size, at = [f.x - vw / 2, vh / 2 - f.y, 0], cam = Math.max(1500, 1.7 * Math.max(vw, vh)), gap = f.gap * S;
        const world = (x, y, z) => [0, 1, 2].map((k) => (rot[k] * x + rot[3 + k] * y + rot[6 + k] * z) * S + at[k]);
        let sx0 = 1e9, sx1 = -1e9, sy0 = 1e9, sy1 = -1e9, wx0 = 1e9, wx1 = -1e9, wy0 = 1e9, wy1 = -1e9;
        for (let c = 0; c < 8; c++) {
          const w = world(c & 1 ? x1 + 0.05 : x0 - 0.05, c & 2 ? y1 + 0.05 : y0 - 0.05, c & 4 ? hz : -hz), k = cam / (cam - w[2]);
          sx0 = Math.min(sx0, w[0] * k); sx1 = Math.max(sx1, w[0] * k); sy0 = Math.min(sy0, w[1] * k); sy1 = Math.max(sy1, w[1] * k);
          wx0 = Math.min(wx0, w[0]); wx1 = Math.max(wx1, w[0]); wy0 = Math.min(wy0, w[1]); wy1 = Math.max(wy1, w[1]);
        }

        // light
        const sun = [0.36, -0.52, -0.775], sl = Math.hypot(...sun).valueOf(), sn = sun.map((v) => v / sl);
        const ox = sn[0] / -sn[2] * gap, oy = sn[1] / -sn[2] * gap, spread = S * 0.55;
        const land = [(wx0 + wx1) / 2 + ox, (wy0 + wy1) / 2 + oy, (wx1 - wx0) / 2 + spread, (wy1 - wy0) / 2 + spread];
        gl.bindFramebuffer(gl.FRAMEBUFFER, lit.fbo);
        gl.viewport(0, 0, lit.w, lit.h);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
        u = use(lightPass, sheet);
        const place = (u) => { bind(0, form.tex, u.form); gl.uniform4fv(u.dom, dom); gl.uniform1f(u.flatK, f.flat); gl.uniformMatrix3fv(u.rot, false, rot); gl.uniform3fv(u.at, at); gl.uniform1f(u.size, S); gl.uniform1f(u.gap, gap); };
        place(u); gl.uniform3fv(u.sun, sn); gl.uniform4fv(u.land, land);
        for (const mode of [0, 1]) { gl.uniform1f(u.mode, mode); gl.drawElements(gl.TRIANGLES, index.length, gl.UNSIGNED_SHORT, 0); }
        gl.bindTexture(gl.TEXTURE_2D, lit.tex); gl.generateMipmap(gl.TEXTURE_2D);

        // on to the screen
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        u = use(shadePass);
        bind(1, lit.tex, u.lit); gl.uniform4fv(u.land, land); gl.uniform1f(u.scale, scale); gl.uniform1f(u.tone, f.tone); gl.uniform1f(u.cam, cam); gl.uniform1f(u.gap, gap); gl.uniform1f(u.fade, f.fade); gl.uniform1f(u.soft, S);
        const j = cam / (cam + gap);
        rect(u, (land[0] - land[2]) * j, (land[1] - land[3]) * j, (land[0] + land[2]) * j, (land[1] + land[3]) * j);
        u = use(glassPass);
        place(u); bind(1, page.tex, u.page);
        gl.uniform1f(u.cam, cam); gl.uniform1f(u.scale, scale); gl.uniform1f(u.tone, f.tone); gl.uniform1f(u.hz, hz); gl.uniform1f(u.fade, f.fade);
        gl.uniform2f(u.pageRes, page.w, page.h); gl.uniform2fv(u.look, f.look);
        rect(u, sx0 - 3, sy0 - 3, sx1 + 3, sy1 + 3);
      },
    };
  }

  CN.glass = create;
})();
