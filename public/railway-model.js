// Lightweight orthographic model railway. Model coordinates are millimetre-like
// units, with the locomotive nose at +Y and the railhead at Z=0.









const TAU = Math.PI * 2;
function paint(hex        , gloss = 0.2)        {
  return { color: [hex >> 16, (hex >> 8) & 255, hex & 255].map(x => x / 255)       , gloss };
}
const green = paint(0x245342, .66), deepGreen = paint(0x152f27, .56);
const oxblood = paint(0x762f2a, .64);
const brass = paint(0xc29b53, .86), bright = paint(0xe5c985, .9);
const navy = paint(0x192d46, .68), blueTrim = paint(0x294665, .59);
const roof = paint(0x4b5d74, .43), frost = paint(0x8294a9, .38);
const glass = paint(0xf8ac56, .45), litGlass = paint(0xffd18a, .5);
const iron = paint(0x353e3d, .6), dark = paint(0x202728, .44), steel = paint(0x8a9794, .83);
const coal = [paint(0x212322), paint(0x323534), paint(0x444645), paint(0x2a2e2c)];
const minus = (a     ,b     )      => [a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const cross = (a     ,b     )      => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const norm = (a     )      => { const k=Math.hypot(...a)||1; return [a[0]/k,a[1]/k,a[2]/k] };

class Builder {
  data          =[];
  vertex(p     , n     , m       ) { this.data.push(...p,...n,...m.color,m.gloss) }
  tri(a     ,b     ,c     ,m       ,ns        ) {
    const normal=norm(cross(minus(b,a),minus(c,a)));
    this.vertex(a,ns?.[0]??normal,m); this.vertex(b,ns?.[1]??normal,m); this.vertex(c,ns?.[2]??normal,m);
  }
  quad(a     ,b     ,c     ,d     ,m       ) { this.tri(a,b,c,m); this.tri(a,c,d,m) }
  box(x       ,y       ,z       ,w       ,l       ,h       ,m      ) {
    const x0=x-w/2,x1=x+w/2,y0=y-l/2,y1=y+l/2,t=z+h;
    this.quad([x0,y0,t],[x1,y0,t],[x1,y1,t],[x0,y1,t],m);
    this.quad([x0,y1,z],[x0,y0,z],[x0,y0,t],[x0,y1,t],m);
    this.quad([x1,y0,z],[x1,y1,z],[x1,y1,t],[x1,y0,t],m);
    this.quad([x0,y0,z],[x1,y0,z],[x1,y0,t],[x0,y0,t],m);
    this.quad([x1,y1,z],[x0,y1,z],[x0,y1,t],[x1,y1,t],m);
  }
  // Solid tapered rod between arbitrary points, smooth side normals.
  rod(a    ,b    ,r0       ,r1       ,m      ,steps=12) {
    const axis=norm(minus(b,a)),u=norm(cross(Math.abs(axis[2])>.9?[0,1,0]:[0,0,1],axis)),v=cross(axis,u);
    const radial=(i       )    =>{const t=i/steps*TAU;return u.map((e,j)=>e*Math.cos(t)+v[j]*Math.sin(t))       };
    const ring=(pt    ,r       ,n    )    =>pt.map((e,j)=>e+r*n[j])       ;
    for(let i=0;i<steps;i++){
      const n=radial(i),q=radial(i+1),p0=ring(a,r0,n),p1=ring(a,r0,q),p2=ring(b,r1,q),p3=ring(b,r1,n);
      this.tri(p0,p1,p2,m,[n,q,q]);this.tri(p0,p2,p3,m,[n,q,n]);
      this.tri(b,p3,p2,m,[axis,axis,axis]);
      const neg=axis.map(e=>-e)       ;this.tri(a,p1,p0,m,[neg,neg,neg]);
    }
  }
  disc(x       ,y       ,z       ,r0       ,r1       ,h       ,m      ,steps=16){
    this.rod([x,y,z],[x,y,z+h],r0,r1,m,steps)
  }
  arch(x       ,y       ,z       ,w       ,l       ,rise       ,m      ) {
    const front=y+l/2,back=y-l/2;
    for(let i=0;i<16;i++){
      const a=i*Math.PI/16,b=(i+1)*Math.PI/16;
      const x0=x+Math.cos(a)*w/2,x1=x+Math.cos(b)*w/2,z0=z+Math.sin(a)*rise,z1=z+Math.sin(b)*rise;
      const n0=norm([Math.cos(a)*rise,0,Math.sin(a)*w/2]),n1=norm([Math.cos(b)*rise,0,Math.sin(b)*w/2]);
      const p0    =[x0,back,z0],p1    =[x0,front,z0],p2    =[x1,front,z1],p3    =[x1,back,z1];
      this.tri(p0,p1,p2,m,[n0,n0,n1]);this.tri(p0,p2,p3,m,[n0,n1,n1]);
      this.tri([x,front,z],p2,p1,m);this.tri([x,back,z],p0,p3,m);
    }
  }
  model(width       ,length       )     {return {width,length,vertices:new Float32Array(this.data)}}
}

function wheel(b        ,x       ,y       ,r       ){
 const s=Math.sign(x); const inner=x-s*.9,outer=x+s*.9;
 b.rod([inner,y,r],[outer,y,r],r,r,iron,14);
 b.rod([outer,y,r],[outer+s*.35,y,r],r*.78,r*.78,oxblood,12);
 b.rod([outer+s*.35,y,r],[outer+s*.65,y,r],r*.25,r*.23,brass,8)
}
function chassis(b        ,width       ,length       ){
 b.box(0,0,3,width-3,length,3.6,dark);
 for(const end of [-1,1]){
   const y=end*length*.34;
   for(const x of [-(width*.45),width*.45]){wheel(b,x,y-3.6,3.4);wheel(b,x,y+3.6,3.4)}
   b.box(0,end*(length/2+.8),3.8,4,4,1.7,iron);
   for(const x of [-width*.33,width*.33])b.rod([x,end*length/2,5.5],[x,end*(length/2+1.4),5.5],1.3,1.55,iron,8);
 }
}
function engine(){
 const b=new Builder();chassis(b,22,77);b.box(0,-1,6,24,72,2,deepGreen);
 for(const s of [-1,1]){
   for(const y of [-13,1,15])wheel(b,s*10.5,y,6.5);
   b.rod([s*12.1,-14,5.7],[s*12.1,16,5.7],.8,.8,steel,6);
   for(const y of [-13,1,15])b.rod([s*12.2,y,5.7],[s*13,y,5.7],1,1,brass,8);
 }
 b.rod([0,-19,14],[0,28,14],8.6,8.15,green,28);
 b.rod([0,26.2,14],[0,30,14],8.4,8.1,iron,28);
 for(const y of [-14,-2,12,25.1]){b.rod([0,y,14],[0,y+.88,14],8.7,8.7,brass,28)}
 for(const s of [-1,1]){b.rod([s*8.1,-18,18],[s*8.1,28,18],.45,.45,bright,6)}
 // Brass-rimmed chimney with inset bore.
 b.disc(0,18.5,20,4.8,3.3,2.5,brass);b.disc(0,18.5,22,3.1,3.1,5.6,dark);
 b.disc(0,18.5,27.5,3.1,4.9,2.2,dark);b.disc(0,18.5,29.6,4.9,4.9,.7,brass);
 b.disc(0,18.5,30.31,3.65,3.65,.1,dark);
 for(const [y,r] of [[-8,3.95],[5,2.9]]){
   b.disc(0,y,21.1,r*1.18,r,1.4,brass);b.disc(0,y,22.4,r,r*.92,2.7,green);
   b.disc(0,y,25,r*.93,r*.40,1.45,brass);
 }
 b.box(0,-28,8,20.7,18.3,12,green);
 for(const s of [-1,1]){
   b.box(s*10.45,-28,12,.5,8.7,6.6,brass);b.box(s*10.8,-28,12.6,.3,7.3,5.4,glass);
   b.box(s*10.94,-28,12.6,.1,.4,5.4,deepGreen)
 }
 b.arch(0,-28,20.5,24.2,21.5,3.5,deepGreen);
 for(const y of [-38,-18])b.arch(0,y,20.65,24.25,.65,3.53,brass);
 b.box(0,-30,23.75,7,6.2,.8,iron);
 for(const s of [-1,1]){
   b.rod([s*11.9,-37.5,20.9],[s*11.9,-18.5,20.9],.5,.5,brass,6);
   for(const y of [-34,-28,-22])b.disc(s*10.9,y,21.7,.43,.28,.4,bright,6);
 }
 // Tapered cowcatcher and brass pilot lamp on the nose.
 b.tri([-11.4,29,6],[11.4,29,6],[0,44,2],oxblood);
 for(let i=-4;i<=4;i++){const x=i*2.6;b.rod([x,29,6.2],[x*.48,43-Math.abs(i)*1.25,2.4],.48,.46,brass,6)}
 b.rod([-11.4,30,6.2],[11.4,30,6.2],.85,.85,oxblood,8);
 b.rod([0,28.5,16.1],[0,32.2,16.1],2.7,2.85,brass,14);b.rod([0,32.2,16.1],[0,32.5,16.1],2,2,glass,14);
 return b.model(27,90)
}
function tender(){
 const b = new Builder();
 chassis(b, 22, 39);
 b.box(0, 0, 7, 20, 37, 7.1, navy);
 for (const x of [-9.8, 9.8]) {
   b.box(x, 0, 13.9, 1, 35.8, 2.1, blueTrim);
   b.box(x, 0, 15.95, .8, 35.8, .35, brass);
 }
 for (const y of [-17.5, 17.5]) b.box(0, y, 13.9, 19.5, 1, 2, navy);
 b.box(0, 3.4, 14, 18.5, 25, .9, dark);
 let seed = 47;
 const random = () => {
   seed = (seed * 1664525 + 1013904223) >>> 0;
   return seed / 4294967296;
 };
 for (let i = 0; i < 65; i++) {
   const x = (random() - .5) * 15.4;
   const y = (random() - .5) * 22 + 3.7;
   const r = .9 + random() * .8;
   b.disc(x, y, 14.6 + random() * 1.1, r, r * .38, 1 + random() * 1.6, coal[i % 4], 5);
 }
 b.disc(0, -13.1, 14.2, 3.7, 3.6, 1, blueTrim);
 b.box(0, -13, 15.2, .6, 2.7, .5, brass);
 return b.model(23, 45);
}

function coach(index){
 const b = new Builder();
 chassis(b, 22, 77.5);
 b.box(0, 0, 6.3, 21.6, 73, 13.1, navy);
 b.box(0, 0, 12, 21.7, 68, 5.9, blueTrim);
 for (const side of [-1, 1]) {
   for (const height of [8, 11.7, 18.5]) {
     b.box(side * 11, 0, height, .48, 70, .48, brass);
   }
   for (let k = 0; k < 7; k++) {
     const y = (k - 3) * 8;
     b.box(side * 11, y, 12.9, .54, 6.2, 4.9, brass);
     b.box(side * 11.28, y, 13.25, .16, 5.1, 4.2, k % 3 === index ? litGlass : glass);
     b.box(side * 11.39, y, 13.3, .12, .45, 4.1, navy);
   }
   for (const y of [-32, 32]) {
     b.box(side * 11, y, 9.6, .48, 5.6, 8.7, navy);
     b.box(side * 11.25, y, 13.9, .24, 2, 3.2, glass);
     b.box(side * 11.25, y, 9.6, .24, 4.1, .5, brass);
   }
   b.rod([side * 11.52, -36, 18.75], [side * 11.52, 36, 18.75], .48, .48, brass, 8);
 }
 b.arch(0, 0, 18.8, 23.4, 74.4, 3.2, roof);
 for (const y of [-36, -19, 0, 19, 36]) {
   b.arch(0, y, 18.86, 23.46, .48, 3.26, frost);
 }
 for (const y of [-24, 0, 24]) {
   b.disc(0, y, 22, 1.35, 1.3, .55, iron);
   b.disc(0, y, 22.5, 1.58, 1.25, .32, frost);
 }
 for (const y of [-37.5, 37.5]) {
   b.box(0, y, 6.6, 16, 2.5, .9, iron);
   b.box(0, y, 8.6, 12, .5, .5, brass);
 }
 return b.model(24, 85);
}

const VERTEX_SHADER = `
attribute vec3 position, normal, pigment;
attribute float gloss;
uniform vec2 screen, origin, axis;
uniform float size;
varying mediump vec3 tint, surface;
varying mediump float shine;
void main(){
  vec2 xy=vec2(position.x*axis.x+position.y*axis.y,-position.x*axis.y+position.y*axis.x);
  vec2 pixel=origin+(xy-position.z*vec2(.27,.15))*size;
  gl_Position=vec4(pixel.x/screen.x*2.-1.,1.-pixel.y/screen.y*2.,
                   -(position.z+dot(xy,vec2(.27,.15)))*.014,1.);
  surface=vec3(normal.x*axis.x+normal.y*axis.y,-normal.x*axis.y+normal.y*axis.x,normal.z);
  tint=pigment;shine=gloss;
}`;
const FRAGMENT_SHADER = `
precision mediump float;
varying mediump vec3 tint,surface;
varying mediump float shine;
void main(){
  vec3 n=normalize(surface);
  vec3 light=normalize(vec3(-.51,-.53,1.)),view=normalize(vec3(.27,.15,1.));
  float direct=max(dot(n,light),0.);
  float soft=pow(max(0.,dot(n,normalize(light+view))),mix(9.,34.,shine));
  float edge=pow(1.-max(dot(n,view),0.),2.5)*.10;
  vec3 c=tint*(.62+.42*direct)+vec3(1.,.93,.76)*(soft*shine*.31+edge*shine);
  gl_FragColor=vec4(c,1.);
}`;
const SHADOW_VERTEX = `
attribute vec2 corner;
uniform vec2 screen,origin,axis;
uniform mediump vec2 halfSize;
uniform float size;
varying mediump vec2 local;
void main(){
 local=corner*(halfSize+vec2(7.));
 vec2 xy=vec2(local.x*axis.x+local.y*axis.y,-local.x*axis.y+local.y*axis.x);
 vec2 px=origin+(xy+vec2(2.6,3.2))*size;
 gl_Position=vec4(px.x/screen.x*2.-1.,1.-px.y/screen.y*2.,0.,1.);
}`;
const SHADOW_FRAGMENT = `
precision mediump float;
varying mediump vec2 local;
uniform mediump vec2 halfSize;
void main(){
 vec2 d=abs(local)-halfSize+vec2(4.);
 float sd=length(max(d,0.))+min(max(d.x,d.y),0.)-4.;
 float a=.17*(1.-smoothstep(-2.,6.,sd))+.08*(1.-smoothstep(-2.,2.3,sd));
 gl_FragColor=vec4(vec3(.16,.12,.07)*a,a);
}`;

function link(gl                      ,vs       ,fs       ) {
 const p=gl.createProgram();if(!p)throw Error('Program allocation failed');
 for(const [type,source] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]         ) {
  const s=gl.createShader(type);if(!s)throw Error('Shader allocation failed');
  gl.shaderSource(s,source);gl.compileShader(s);
  if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)){const reason=gl.getShaderInfoLog(s);gl.deleteShader(s);gl.deleteProgram(p);throw Error(reason||'Shader compilation failed')}
  gl.attachShader(p,s);gl.deleteShader(s);
 }
 gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS)){const reason=gl.getProgramInfoLog(p);gl.deleteProgram(p);throw Error(reason||'Program link failed')}
 return p
}
function buffer(gl                      , vertices             ) {
 const b=gl.createBuffer();if(!b)throw Error('Mesh allocation failed');
 gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,vertices,gl.STATIC_DRAW);return b
}
function uniforms(gl                      ,p             ,names         ){
 return Object.fromEntries(names.map(name=>[name,gl.getUniformLocation(p,name)]))
}
function density(canvas                   ,w       ,h       ){
 const d=Math.min(typeof devicePixelRatio==='number'?devicePixelRatio:1,2);
 const pw=Math.max(1,Math.round(w*d)),ph=Math.max(1,Math.round(h*d));
 if(canvas.width!==pw)canvas.width=pw;if(canvas.height!==ph)canvas.height=ph;
 return d
}

// Use the same meshes to produce four cached lit sprites on browsers without
// WebGL. Thus both travel modes keep the same vehicle silhouettes and liveries.
function sprites(parts       ){
 return parts.map(part=>{
  const sprite=document.createElement('canvas'),zoom=2;
  sprite.width=96;sprite.height=220;
  const ctx=sprite.getContext('2d');if(!ctx)return sprite;
  ctx.translate(48,110);ctx.scale(zoom,zoom);
  const v=part.vertices,triangles                              =[];
  for(let i=0;i<v.length;i+=30){
   let depth=0;for(const j of [i,i+10,i+20])depth+=v[j+2]+.27*v[j]+.15*v[j+1];
   triangles.push({depth,index:i});
  }
  triangles.sort((a,b)=>a.depth-b.depth);
  for(const {index:i} of triangles){
   const light=.66+.37*Math.max(0,-.4*v[i+3]-.41*v[i+4]+.82*v[i+5]);
   ctx.fillStyle='rgb('+[6,7,8].map(k=>Math.min(255,Math.round(v[i+k]*light*255))).join(',')+')';
   ctx.beginPath();for(const [n,j] of [i,i+10,i+20].entries()){
    const x=v[j]-.27*v[j+2],y=v[j+1]-.15*v[j+2];
    if(n===0)ctx.moveTo(x,y);else ctx.lineTo(x,y)
   }
   ctx.closePath();ctx.fill()
  }
  return sprite
 })
}
function fallback(canvas                   ,parts       )      {
 const ctx=canvas.getContext('2d');const images=ctx?sprites(parts):[];
 return {draw(poses,w,h,k){if(!ctx||w<=0||h<=0)return;
  const d=density(canvas,w,h);ctx.setTransform(d,0,0,d,0,0);ctx.clearRect(0,0,w,h);
  for(let i=0;i<Math.min(poses.length,4);i++){const p=poses[i];ctx.save();ctx.translate(p.x,p.y);ctx.rotate(-p.angle);ctx.scale(k,k);
   ctx.shadowColor='rgba(50,40,20,.25)';ctx.shadowBlur=2;ctx.shadowOffsetX=1;ctx.shadowOffsetY=2;ctx.drawImage(images[i],-24,-55,48,110);ctx.restore()
  }
 },dispose(){images.length=0}}
}

function gpu(canvas                  ,gl                      ,parts       )      {
 const main=link(gl,VERTEX_SHADER,FRAGMENT_SHADER),shadow=link(gl,SHADOW_VERTEX,SHADOW_FRAGMENT);
 const names=['screen','origin','axis','size'],mu=uniforms(gl,main,names),su=uniforms(gl,shadow,[...names,'halfSize']);
 const attrs=['position','normal','pigment','gloss'].map(n=>gl.getAttribLocation(main,n));
 const corner=gl.getAttribLocation(shadow,'corner');
 const meshes=parts.map(p=>buffer(gl,p.vertices)),quad=buffer(gl,new Float32Array([-1,-1,1,-1,-1,1,1,1]));
 return {draw(poses,w,h,k){
   if(w<=0||h<=0||k<=0)return;
   density(canvas,w,h);gl.viewport(0,0,canvas.width,canvas.height);
   gl.clearColor(0,0,0,0);gl.depthMask(true);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
   gl.disable(gl.CULL_FACE);gl.disable(gl.DEPTH_TEST);gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
   gl.useProgram(shadow);gl.bindBuffer(gl.ARRAY_BUFFER,quad);gl.enableVertexAttribArray(corner);
   gl.vertexAttribPointer(corner,2,gl.FLOAT,false,0,0);gl.uniform2f(su.screen,w,h);gl.uniform1f(su.size,k);
   const count=Math.min(parts.length,poses.length);
   for(let i=count-1;i>=0;i--){const p=poses[i];gl.uniform2f(su.origin,p.x,p.y);gl.uniform2f(su.axis,Math.cos(p.angle),Math.sin(p.angle));
    gl.uniform2f(su.halfSize,parts[i].width*.48,parts[i].length*.45);gl.drawArrays(gl.TRIANGLE_STRIP,0,4)
   }
   gl.disableVertexAttribArray(corner);gl.disable(gl.BLEND);gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);
   gl.useProgram(main);gl.uniform2f(mu.screen,w,h);gl.uniform1f(mu.size,k);
   for(const a of attrs)gl.enableVertexAttribArray(a);
   for(let i=count-1;i>=0;i--){const p=poses[i];
    gl.uniform2f(mu.origin,p.x,p.y);gl.uniform2f(mu.axis,Math.cos(p.angle),Math.sin(p.angle));gl.bindBuffer(gl.ARRAY_BUFFER,meshes[i]);
    for(let a=0;a<4;a++)gl.vertexAttribPointer(attrs[a],a===3?1:3,gl.FLOAT,false,40,a*12);
    gl.drawArrays(gl.TRIANGLES,0,parts[i].vertices.length/10)
   }
   for(const a of attrs)gl.disableVertexAttribArray(a)
 },dispose(){for(const b of [...meshes,quad])gl.deleteBuffer(b);gl.deleteProgram(main);gl.deleteProgram(shadow)}}
}

export function createTrain(canvas                  )      {
 const parts=[engine(),tender(),coach(0),coach(1)];
 const gl=canvas.getContext('webgl',{alpha:true,antialias:true,depth:true,premultipliedAlpha:true,powerPreference:'low-power'});
 if(!gl)return fallback(canvas,parts);
 let renderer           =null,previous                                               =null;
 let overlay                       =null;
 function activateFallback(){
   if(overlay)return;
   overlay=document.createElement('canvas');overlay.style.cssText='width:100%;height:100%;position:absolute;inset:0;pointer-events:none';
   canvas.parentNode?.insertBefore(overlay,canvas.nextSibling);renderer=fallback(overlay,parts)
 }
 function initialize(){
   try{renderer=gpu(canvas,gl ,parts);overlay?.remove();overlay=null}
   catch{activateFallback()}
 }
 function lost(e      ){e.preventDefault();renderer=null;activateFallback();repaint()}
 function restored(){renderer?.dispose();renderer=null;initialize();repaint()}
 function repaint(){if(previous)renderer?.draw(previous.poses,previous.w,previous.h,previous.k)}
 initialize();canvas.addEventListener('webglcontextlost',lost);canvas.addEventListener('webglcontextrestored',restored);
 return {draw(poses,w,h,k){previous={poses,w,h,k};renderer?.draw(poses,w,h,k)},
 dispose(){previous=null;canvas.removeEventListener('webglcontextlost',lost);canvas.removeEventListener('webglcontextrestored',restored);renderer?.dispose();renderer=null;overlay?.remove()}}
}
