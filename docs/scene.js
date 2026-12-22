import * as T from './vendor/three.module.min.js';
import {sample, shotAt, ramp, effects, ASPECT, inside, setCamera, clamp} from './camera.js';
import {rainfall} from './rain.js';
import * as S from './shaders.js';

const url = name => './assets/' + name;
const json = async name => {
  const r = await fetch(url(name));
  if (!r.ok) throw new Error('Could not load ' + name);
  return r.json();
};
const loadTexture = async (name, flip = false) => {
  const texture = await new T.TextureLoader().loadAsync(url(name));
  texture.flipY = flip;
  texture.wrapS = name === 'shelter.png' || flip ? T.ClampToEdgeWrapping : T.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
};

async function daylight() {
  const response = await fetch(url('light.bin.gzdata'));
  if (!response.ok) throw new Error('Daylight unavailable');
  const bytes = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const header = new DataView(bytes).getUint32(0,true);
  const groups = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes,4,header)));
  let at = 4+header;
  const maps = {};
  for (const [key,min,max,[x,y,z]] of groups) {
    const length = x*y*z*4;
    const data = new Uint8Array(bytes,at,length);
    const map = new T.Data3DTexture(data,x,y,z);
    map.format = T.RGBAFormat;
    map.minFilter = map.magFilter = T.LinearFilter;
    map.needsUpdate = true;
    maps[key] = {map,min:new T.Vector3(...min),inv:new T.Vector3(...max.map((a,i)=>1/(a-min[i])))};
    at += length;
  }
  return maps;
}

async function sheetOnMain(file,rows) {
  const image = new Image();
  image.src = url(file + '.webp');
  await image.decode();
  const side = image.width / 4;
  const canvas = document.createElement('canvas');
  canvas.width = side;
  canvas.height = side;
  const ctx = canvas.getContext('2d', {willReadFrequently:true});
  const data = new Uint8Array(side*side*4*rows*4);
  for (let i = 0; i < 4*rows; i++) {
    ctx.drawImage(image, (i%4)*side, Math.floor(i/4)*side,side,side,0,0,side,side);
    data.set(ctx.getImageData(0,0,side,side).data, i*side*side*4);
  }
  return {pixels:data, side};
}

function sheetOffThread(file,rows) {
  const worker = new Worker(new URL('./decode.js', import.meta.url));
  return new Promise((resolve,reject)=>{
    worker.onmessage=({data})=>data.error?reject(new Error(data.error)):resolve(data);
    worker.onerror=reject;
    worker.postMessage({url:url(file+'.webp'),rows});
  }).finally(()=>worker.terminate());
}

async function tileArray(file, rows) {
  let sheet;
  if (window.OffscreenCanvas && window.createImageBitmap) {
    try {sheet = await sheetOffThread(file,rows);} catch { /* WebKit can lack a worker canvas. */ }
  }
  const {pixels,side}=sheet || await sheetOnMain(file,rows);
  const map = new T.DataArrayTexture(pixels, side, side, 4*rows);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.magFilter = T.LinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}

function download(name, packet, progress) {
  const worker = new Worker(new URL('./decode.js', import.meta.url));
  return new Promise((resolve, reject) => {
    const end = (e) => { worker.terminate(); reject(new Error(e)); };
    worker.onmessage = ({data}) => {
      if (data.error) return end(data.error);
      if (data.groups) {
        worker.terminate();
        progress(name,1);
        resolve(data.groups);
      } else progress(name,data.progress);
    };
    worker.onerror = e => end(e.message);
    worker.postMessage({name, url:url(name + '.bin.gzdata?v=' + packet.hash), unpacked:packet.unpacked});
  });
}

const V = value => ({value});
const sun = new T.Vector3(-.743,.41,.535).normalize();
const lowSun = new T.Vector3(.413,.232,.88).normalize();
const dawnSun = new T.Vector3(.236,.136,.962).normalize();
const road = k => k === 'early' || k === 'late';
const matrix = new T.Matrix4();

function instances(entry, frame) {
  const {paths, mesh, group} = entry;
  if (!paths) return;
  const moving = road(group);
  let elapsed = group === 'early' ? clamp(frame/44,0,2) : clamp((frame-501)/125.5,0,2);
  if (moving && elapsed === entry.last) return;
  const index = Math.min(1, Math.floor(elapsed));
  const t = elapsed - index;
  for (let i = 0; i < paths.length; i++) {
    const p = paths[i];
    if (!moving) matrix.set(...p,0,0,0,1);
    else {
      const a = p[index], b = p[index+1], dst = matrix.elements;
      for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) {
        const j = 4*r+c;
        dst[4*c+r] = a[j] + (b[j]-a[j])*t;
      }
    }
    mesh.setMatrixAt(i, matrix);
  }
  entry.last = elapsed;
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
}

// The native project has separate proxies and render leaves at each planter.
// Select a single representation per plant for the whole camera take and
// compact just the visible instances into the buffer sent to the GPU.
function planting(entry, frustum, dense, key, tier) {
  const {mesh,paths,identity,spheres,group,species} = entry;
  const street = species.startsWith('Plane');
  const detailed = group === 'botany';
  if (detailed && !dense) return false;
  const matrixData = mesh.instanceMatrix.array;
  let count=0;
  const step = street && tier === 0 ? 2 : 1;
  for (let i=0;i<paths.length;i+=step) {
    if (!street && dense) {
      const south = paths[i][11]>6;
      if (detailed !== (key==='garden' || key==='roof' ? south : !south)) continue;
    }
    if (!frustum.intersectsSphere(spheres[i])) continue;
    for (let k=0;k<16;k++) matrixData[16*count+k]=identity[16*i+k];
    count++;
  }
  mesh.count=count;
  if (count) mesh.instanceMatrix.needsUpdate=true;
  return count>0;
}

function makeTarget(w = 1, h = 1) {
  return new T.WebGLRenderTarget(w,h,{depthBuffer:true,stencilBuffer:false,
    minFilter:T.LinearFilter, magFilter:T.LinearFilter, generateMipmaps:false});
}

function colourTable(curves) {
  // Per-channel transfer curves sampled from the corrected film. No
  // frames of that film are composited into the WebGL animation.
  const values = Object.values(curves), rows = {};
  const table = new Uint8Array(values.length * 33 * 4);
  Object.keys(curves).forEach((id,i)=>{
    rows[id]=(i+.5)/values.length;
    values[i].forEach((rgb,j)=>table.set([...rgb,255],4*(33*i+j)));
  });
  const map=new T.DataTexture(table,33,values.length);
  map.minFilter=map.magFilter=T.LinearFilter;
  map.needsUpdate=true;
  return {map,rows};
}

function uniformSet(art, day, night, probe, palette, tiles) {
  const dummy = new T.DataArrayTexture(new Uint8Array([128,128,128,255]),1,1,1);
  dummy.needsUpdate = true;
  return {
    skyDay:V(day), skyEvening:V(night), probe:V(probe), artwork:V(art),
    sunshine:V(sun.clone()), wet:V(0), gold:V(0), dawn:V(0), interior:V(0),
    grade:V(1), quality:V(1), hour:V(0), gridReveal:V(45),
    shadeMatrix:V(new T.Matrix4()), shade:V(null), shadowStep:V(0),
    warmSun:V(new T.Vector4(0,0,0,0)), warmSky:V(new T.Vector2()),
    warmMatrix:V(new T.Matrix4()), warmShade:V(null), warmStep:V(0),
    irradiance:V(null), fieldMin:V(new T.Vector3()), fieldInv:V(new T.Vector3()), zone:V(0),
    finishes:V(palette), albedo:V(tiles), relief:V(dummy), hasNormals:V(false)
  };
}

export class World {
  constructor(canvas, refresh) {
    this.canvas = canvas;
    this.refresh = refresh;
    const context = canvas.getContext('webgl2', {antialias:false, alpha:false, powerPreference:'high-performance'});
    if (!context) throw new Error('WebGL 2 is disabled or unavailable');
    this.renderer = new T.WebGLRenderer({canvas, context, antialias:false, alpha:false});
    this.renderer.info.autoReset = false;
    this.renderer.setClearColor(0,1);
    this.renderer.autoClear = true;
    this.renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
      this.compileError = gl.getProgramInfoLog(program) + '\n' + gl.getShaderInfoLog(vertex) + '\n' + gl.getShaderInfoLog(fragment);
      console.error(this.compileError);
    };
    const debug = context.getExtension('WEBGL_debug_renderer_info');
    const gpu = String(debug && context.getParameter(debug.UNMASKED_RENDERER_WEBGL));
    this.software = /swiftshader|llvmpipe|software|basic render/i.test(gpu);
    this.initialTier = this.software || (navigator.deviceMemory||8)<4 || innerWidth<680 ? 0 : 1;
    this.scene = new T.Scene();
    this.camera = new T.PerspectiveCamera(51, ASPECT, .15, 11200);
    this.buffers = [];
    this.previous=new T.PerspectiveCamera();
    this.frustum=new T.Frustum();
    this.clip=new T.Matrix4();
    this.depthMaterial = new T.MeshBasicMaterial({side:T.DoubleSide,colorWrite:false});
    this.entries = [];
    this.materials = new Map();
    this.packages = new Map();
    this.active = new Set();
    this.pending = [];
    this.shadowKey = '';
    this.lowTexture = null;
    this.sharpTexture = null;
    this.lastWidth = this.lastHeight = 0;
    this.quality = this.initialTier;
    this.requested = -1;
    this.metrics = {};
  }

  async load(progress) {
    const [tour, tiles, limits, curves] = await Promise.all(['tour.json','tiles.json','limits.json','grade.json'].map(json));
    const grade=colourTable(curves);
    this.rows=grade.rows;
    this.tour = tour;
    this.limits = limits;
    const core = ['house','street','life','london'];
    const loaded = Object.fromEntries(core.map(k => [k,0]));
    const total = core.reduce((a,k) => a + tour.packages[k].bytes, 0);
    const count = (name, fraction) => {
      loaded[name] = fraction;
      progress(.03 + .83 * core.reduce((a,k) => a + loaded[k] * tour.packages[k].bytes, 0)/total);
    };
    const bundles = Promise.all(core.map(k => download(k, tour.packages[k], count)));
    const [art, day, night, probe, roof, finish, fields, groups] = await Promise.all([
      loadTexture('microsoft.png',true), loadTexture('sky.webp'),loadTexture('evening.webp'),
      loadTexture('reflections.webp'),loadTexture('shelter.png'),tileArray('finishes',6),daylight(),bundles
    ]);
    this.fields = fields;
    this.lowTexture = finish;
    this.uniforms = uniformSet(art, day, night, probe, S.palette(tour.surfaces,tiles), finish);
    this.sky = new T.Mesh(new T.SphereGeometry(1200,40,22),new T.ShaderMaterial({
      uniforms:this.uniforms, vertexShader:S.skyVertex, fragmentShader:S.skyFragment,
      depthWrite:false, side:T.BackSide, depthFunc:T.LessEqualDepth
    }));
    this.sky.frustumCulled = false;
    this.sky.renderOrder = 30;
    this.rain = rainfall(roof);
    this.scene.add(this.sky, this.rain.object);
    groups.forEach((list,i) => this.add(core[i], list));
    this.post = new T.Scene();
    this.postCamera = new T.Camera();
    this.filters = {
      a:V(null), b:V(null), artwork:V(art), zoomA:V(new T.Vector2()), zoomB:V(new T.Vector2()),
      pivot:V(new T.Vector2(.5,.5)), pixel:V(new T.Vector2()), title:V(new T.Vector4()),
      printArt:V(new T.Vector4()), blend:V(0), curtain:V(1), cutFrame:V(0),
      curve:V(grade.map), colourRow:V(0), depth:V(null), shutter:V(0), prevClip:V(new T.Matrix4()),
      filterRGB:V(new T.Vector3(1,1,1)), black:V(false), filmWeight:V(0), samples:V(11)
    };
    const quad = new T.Mesh(new T.PlaneGeometry(2,2),new T.ShaderMaterial({
      uniforms:this.filters, vertexShader:S.screenVertex, fragmentShader:S.finishFragment,
      depthWrite:false, depthTest:false
    }));
    quad.frustumCulled = false;
    this.post.add(quad);
    progress(.93);
  }

  material(group) {
    const key = [group.glass, group.uv, group.group === 'grid'].join('/');
    if (this.materials.has(key)) return this.materials.get(key);
    const transparent = group.glass || group.group === 'grid';
    const material = new T.ShaderMaterial({
      uniforms:{...this.uniforms, uvUnit:V(1 / (group.uv || 1))},
      vertexShader:S.buildingVertex, fragmentShader:S.buildingFragment,
      side:group.glass ? T.FrontSide : T.DoubleSide, transparent, depthWrite:!transparent,
      blending:T.NormalBlending
    });
    material.forceSinglePass = true;
    material.defaultAttributeValues.texCoord = [0,0];
    this.materials.set(key,material);
    return material;
  }

  add(part, list) {
    for (const data of list) {
      const {position, index, surface, oct, coords, box, bands, group, glass, species} = data;
      const geo = new T.BufferGeometry();
      geo.setAttribute('position',new T.BufferAttribute(position,3));
      geo.setAttribute('oct',new T.BufferAttribute(oct,2,true));
      geo.setAttribute('surface',new T.BufferAttribute(surface,1));
      if (coords) geo.setAttribute('texCoord',new T.BufferAttribute(coords,2));
      geo.setIndex(new T.BufferAttribute(index,1));
      geo.boundingBox = new T.Box3(new T.Vector3().fromArray(box),new T.Vector3().fromArray(box,3));
      geo.boundingSphere = geo.boundingBox.getBoundingSphere(new T.Sphere());
      const material = this.material(data), paths = data.instances;
      const mesh = paths ? new T.InstancedMesh(geo,material,paths.length) : new T.Mesh(geo,material);
      mesh.matrixAutoUpdate = false;
      mesh.name = group;
      mesh.renderOrder = group === 'grid' ? 5 : glass ? 2 : 0;
      const entry = {mesh, group, glass, paths, bands, species, part, box:geo.boundingBox};
      if (paths) instances(entry, 590);
      if (group==='plants' || group==='botany') {
        entry.identity=mesh.instanceMatrix.array.slice();
        entry.spheres=paths.map((_,i)=>{
          mesh.getMatrixAt(i,matrix);
          return geo.boundingSphere.clone().applyMatrix4(matrix);
        });
      }
      this.scene.add(mesh);
      this.entries.push(entry);
    }
    this.active.add(part);
  }

  async prepare() {
    // Draw the uncommon passes before the first gesture. This also uploads
    // the 3D light fields and allocates the second camera's colour buffer.
    const warm = frame => this.render({film:true,frame,time:0,weather:null,scale:1});
    const next = () => new Promise(resolve=>requestAnimationFrame(resolve));
    await next();
    warm(289);
    if (!this.software) {
      await next();
      warm(511);
    }
    // Never gate the Play button on optional detail over a slow connection.
    await Promise.race([Promise.all(this.packages.values()),new Promise(r=>setTimeout(r,420))]);
    warm(0);
    // Avoid a queued shader compile or upload on the first live frame.
    if (!this.software) {
      const gl=this.renderer.getContext();
      const fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
      if (fence) {
        gl.flush();
        const end=performance.now()+1300;
        while (performance.now()<end && gl.clientWaitSync(fence,0,0)===gl.TIMEOUT_EXPIRED) await next();
        gl.deleteSync(fence);
      }
    }
    await next();
  }

  requestTier(tier, prefetch = false) {
    if (!prefetch) this.requested = tier;
    const fetchOnce = (name, task) => {
      if (this.packages.has(name)) return;
      const p = task().then(data => {
        this.pending.push([name,data]);
        this.refresh();
      }).catch(e => {
        this.packages.delete(name);
        console.warn('Higher detail unavailable',name,e);
        this.onOptionalFailure?.(name);
      });
      this.packages.set(name,p);
    };
    for (const [name,min] of [['fittings',1],['roofs',1],['planting',1],['fine',3]]) {
      if (tier >= min) fetchOnce(name, () => download(name,this.tour.packages[name],()=>{}));
    }
    if (tier >= 2) {
      fetchOnce('normals', () => tileArray('normals',4));
      fetchOnce('hd', () => tileArray('finishes-hd',6));
    }
  }

  updateTier() {
    const u = this.uniforms;
    if (this.requested >= 0) this.quality = this.requested;
    for (const [name,data] of this.pending.splice(0)) {
      if (name === 'hd') this.sharpTexture = data;
      else if (name === 'normals') this.normalTexture = data;
      else this.add(name,data);
    }
    const high = this.quality >= 2;
    u.albedo.value = high && this.sharpTexture || this.lowTexture;
    if (high && this.normalTexture) u.relief.value = this.normalTexture;
    u.hasNormals.value = high && !!this.normalTexture;
    u.quality.value = this.quality;
  }

  resize(film, zoom = 1) {
    const w = this.canvas.clientWidth || 1, h = this.canvas.clientHeight || 1;
    const aspect = film ? ASPECT : w/h;
    const limit = [.48,1.05,2.15,4.55][this.quality] * 1e6;
    const dpr = Math.min(devicePixelRatio || 1, [1.6,1.7,2,2.25][this.quality]);
    const displayScale = Math.min(2,Math.sqrt(5.5e6 / (w*h)), Math.max(1,dpr));
    const cw = Math.ceil(w*displayScale), ch = Math.ceil(h*displayScale);
    const ratio = Math.min(Math.sqrt(limit * aspect) / Math.min(w,h*aspect), dpr) * zoom;
    const tw = Math.max(2,Math.floor(Math.min(w,h*aspect)*ratio));
    const th = Math.max(2,Math.floor(tw/aspect));
    if (this.lastWidth!==cw || this.lastHeight!==ch) {
      this.renderer.setSize(cw,ch,false);
      this.lastWidth=cw; this.lastHeight=ch;
    }
    const samples = this.quality>0 && !this.software ? Math.min(this.renderer.capabilities.maxSamples,4) : 0;
    const current=this.buffers[0];
    if (!current || current.width!==tw || current.height!==th || current.samples!==samples) {
      // A resize can land on a black frame, before either pass runs. Allocate
      // colour and depth together so even that first resolve is complete.
      for (const fbo of this.buffers) fbo.dispose();
      this.buffers=[makeTarget(tw,th),makeTarget(tw,th)];
      this.buffers[0].depthTexture=new T.DepthTexture(tw,th,T.UnsignedIntType);
      for (const fbo of this.buffers) {
        fbo.samples=samples;
        this.renderer.initRenderTarget(fbo);
      }
    }
    if (film) {
      const vw = Math.round(Math.min(cw,ch*aspect)), vh = Math.round(vw/aspect);
      this.rect = [Math.floor((cw-vw)/2),Math.floor((ch-vh)/2),vw,vh];
    } else {
      this.rect = [0,0,cw,ch];
    }
    this.filters.pixel.value.set(1/tw,1/th);
    this.aspect = aspect;
  }

  shadow(direction, key) {
    const u = this.uniforms;
    if (key === 'rain') { u.shadowStep.value=0; return; }
    const size = Math.min([1024,2048,3072,4096][this.quality],this.renderer.capabilities.maxTextureSize);
    const tag = key + '-' + size;
    if (this.shadowKey === tag) {
      u.shadowStep.value = 1/size;
      return;
    }
    const target = this.shadowMap;
    if (target && target.width!==size) {
      target.dispose();
      this.shadowMap = null;
    }
    if (!this.shadowMap) {
      this.shadowMap=makeTarget(size,size);
      const depth = new T.DepthTexture(size,size,T.UnsignedIntType);
      depth.minFilter=depth.magFilter=T.NearestFilter;
      this.shadowMap.depthTexture=depth;
    }
    const origin = new T.Vector3(-7,18,-11);
    const camera = new T.OrthographicCamera(-93,93,76,-76,10,500);
    camera.position.copy(origin).addScaledVector(direction,246);
    camera.lookAt(origin);
    camera.updateMatrixWorld();
    u.shadeMatrix.value.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    this.scene.overrideMaterial=this.depthMaterial;
    this.sky.visible=false;
    this.rain.object.visible=false;
    for (const {mesh,group,part,glass,identity,paths} of this.entries) {
      if (group==='plants') {
        mesh.count=paths.length;
        mesh.instanceMatrix.array.set(identity);
        mesh.instanceMatrix.needsUpdate=true;
      }
      mesh.visible=!glass && ['shell','station','courts','west','ground','floors','office','plants','hotel'].includes(group)
        && !['fine','fittings'].includes(part);
      mesh.geometry.setDrawRange(0, Infinity);
    }
    this.renderer.setRenderTarget(this.shadowMap);
    this.renderer.render(this.scene,camera);
    this.scene.overrideMaterial=null;
    this.sky.visible=true;
    u.shade.value=this.shadowMap.depthTexture;
    u.shadowStep.value=1/size;
    this.shadowKey=tag;
  }

  visibility(pose, frame, film) {
    const {eye} = pose;
    const key = pose.set || pose.key;
    const interior = pose.room===undefined ? inside(key) : pose.room>.8;
    const lobby = key === 'void' || key === 'foyer';
    const distant = ['reverse','junction','sunrise'].includes(key);
    const high = eye.y > 46;
    const tier = this.quality;
    // Use detailed planting on the upper decks. Keep the same detail as
    // the entrance, street and office views when a flight begins or ends.
    const deck = key==='flight' && eye.y>16 && eye.y<36 && Math.abs(eye.z)<53;
    const planted = deck ? (eye.z>9 ? 'garden' : 'terrace') : key;
    const dense = tier>=1 && this.active.has('planting') &&
      (['garden','walkway','terrace'].includes(planted) || (tier>=2 && key==='roof'));
    const camera = this.camera;
    this.frustum.setFromProjectionMatrix(this.clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    const early = (film && frame < 89) || (!film && (key === 'junction' || key === 'sunrise'));
    for (const e of this.entries) {
      const {mesh,group,paths,bands,part,species} = e;
      let show = true;
      if (part === 'fine') show = tier>=3 && !high;
      else if (part === 'fittings') show = tier>=1 && (!distant || tier>=3);
      else if (part === 'roofs') show = tier>=1 && (high || tier>=2) && !interior;
      if (show) switch (group) {
        case 'grid': show = film && frame>=501 && frame<539; break;
        case 'void': case 'foyer': show = key===group; break;
        // The ground set includes the full-height brick piers and glazing.
        // Use distance-based detail at every tier. Only the lobby sets replace it.
        case 'ground': show = !lobby; break;
        case 'lower': show = !lobby && eye.y<10; break;
        case 'office': show = !high || tier>=2; break;
        case 'floors': show = !distant; break;
        case 'type': show = !distant && !lobby; break;
        case 'horizon': show = !interior && (high || tier>1); break;
        case 'early': show = early; break;
        case 'late': show = !early; break;
      }
      if (show && road(group)) {
        const walker = !e.paths[0][0].slice(3,4).some(Number) && mesh.geometry.boundingSphere.radius>3;
        show = tier>0 || !walker || !high;
        if (show) instances(e,frame);
      }
      if (show && !paths) {
        const dist = e.box.distanceToPoint(eye);
        if (interior && dist > (tier>=2 ? 550 : 300) && group!=='sky') show=false;
        if (part==='roofs' && dist>[0,650,1350,4000][tier]) show=false;
        if (part==='fittings' && dist>[0,76,168,420][tier]) show=false;
        if (part==='fine' && dist>97) show=false;
        const d = dist / [1,2.1,4.6,12][tier];
        const lod = d>205 ? 0 : d>79 ? 1 : d>36 ? 2 : d>16 ? 3 : 4;
        mesh.geometry.setDrawRange(0,bands[lod]*3);
      } else if (show && (group==='plants' || group==='botany')) {
        const tree = species.startsWith('Plane');
        if (!tree && (interior || distant) && tier<2) show=false;
        else show=planting(e,this.frustum,dense,planted,tier);
      }
      mesh.visible=show;
    }
  }

  light(key, frame, film, weather, fade, room=+inside(key)) {
    // A flight can already be in a different room while the previous
    // shot's colour and sky are still fading. Keep its light cue separate.
    const shot = fade ? fade.key : key;
    const source = fade ? fade.weather : weather;
    const cue = (film || !!fade) && !source;
    const dawn = cue && shot==='sunrise';
    const golden = source==='golden' || dawn || (cue && shot==='junction');
    const warmth = golden ? dawn ? .87 : .75 : 0;
    const direction = dawn ? dawnSun : golden ? lowSun : sun;
    const weight = fade && (!weather || weather==='daylight') ? fade.weight : 1;
    const exposure = dawn ? .57 : cue && shot==='junction' ? .92 : cue && shot==='reverse' ? .84 : cue && inside(shot) ? .96 : 1.04;
    const u = this.uniforms;
    u.wet.value = source==='rain' ? weight : 0;
    u.gold.value = warmth * weight;
    u.dawn.value = +dawn * weight;
    u.grade.value = T.MathUtils.lerp(1.04,exposure,weight);
    u.interior.value = room;
    const field = this.fields[key] ?? this.fields[room>0 ? 'office' : 'west'];
    u.irradiance.value = field.map;
    u.fieldMin.value.copy(field.min);
    u.fieldInv.value.copy(field.inv);
    u.zone.value = key==='void'?2:key==='foyer'?3:room>0?1:0;
    u.gridReveal.value = !film || frame<501 || frame>=539 ? 45 : ramp(frame,[501,-10,513,-2.7,517,1.257,520,3.064,524,4.89,527,7.041,530,10.78,532,16.833,534,27.3,536,39.8,539,43]);
    // Keep the outgoing shadow map only while the two sun directions
    // overlap. The daylight map is built once, even if the camera moves.
    const sky = dawn ? 'dawn' : golden ? 'golden' : 'day';
    if (golden && weight<1) {
      if (!this.warmMap) {
        this.shadow(direction,sky);
        this.warmMap=this.shadowMap;
        u.warmShade.value=this.warmMap.depthTexture;
        u.warmMatrix.value.copy(u.shadeMatrix.value);
        u.warmStep.value=u.shadowStep.value;
        this.shadowMap=null;
        this.shadowKey='';
      }
      u.warmSun.value.set(direction.x,direction.y,direction.z,weight);
      u.warmSky.value.set(warmth,+dawn);
      u.sunshine.value.copy(sun);
      this.shadow(sun,'day');
    } else {
      if (this.warmMap) {
        this.warmMap.dispose();
        this.warmMap=null;
        u.warmShade.value=null;
      }
      u.warmSun.value.w=0;
      u.sunshine.value.copy(direction);
      this.shadow(direction, u.wet.value===1 ? 'rain' : sky);
    }
  }

  draw(pose, frame, film, weather, buffer, time, fade) {
    setCamera(this.camera,pose,this.aspect,film);
    this.sky.position.copy(pose.eye);
    this.light(pose.set || pose.key,frame,film,weather,fade,pose.room);
    this.visibility(pose,frame,film);
    this.rain.update(time,this.quality,this.uniforms.wet.value,this.camera.near);
    this.renderer.setRenderTarget(buffer);
    this.renderer.render(this.scene,this.camera);
  }

  render({film, frame, pose, weather, time, scale = 1, paused = false, fade = null}) {
    const renderer = this.renderer;
    renderer.info.reset();
    const effect = effects(film ? frame : 0);
    const key = film ? shotAt(this.tour,frame) : pose.key;
    const filmWeight = film ? 1 : fade?.weight ?? 0;
    const shot = fade ? fade.key : key;
    const graded = filmWeight>0 && !(fade ? fade.weather : weather);
    if (!film || paused || !(effect.first || (frame>=496 && frame<511) || (frame>=728 && frame<753))) this.updateTier();
    this.resize(film,scale);
    let [a,b] = this.buffers;
    // Distant windows on the telephoto pass are subpixel at Low. Cache a
    // multisample target just for this shot until the next resize.
    if (key==='reverse' && !a.samples && !this.software && renderer.capabilities.maxSamples>1) {
      if (!this.buffers[2]) {
        const skyline=makeTarget(a.width,a.height);
        skyline.samples=Math.min(4,renderer.capabilities.maxSamples);
        skyline.depthTexture=new T.DepthTexture(a.width,a.height,T.UnsignedIntType);
        this.buffers.push(skyline);
      }
      a=this.buffers[2];
    }
    // Once the dissolve finishes, make the incoming shot the only source
    // for both the zoom and the window highlights. The outgoing buffer may
    // hold any previous view, especially on a skipped frame or a resize.
    const incoming = effect.mix === 1;
    const blend = incoming ? 0 : effect.mix;
    if (!effect.black) {
      const primary = incoming ? effect.second : effect.first || key;
      this.draw(film ? sample(this.tour,frame,primary) : pose,frame,film,weather,a,time,fade);
      if (blend > 0) this.draw(sample(this.tour,frame,effect.second),frame,film,weather,b,time);
    }
    const v = this.filters;
    v.a.value=a.texture;
    v.depth.value=a.depthTexture;
    v.shutter.value=0;
    if (film && !effect.black && this.quality>0 && !effect.first && effect.a[1]===0 && frame>=136) {
      // Reproject each visible point through the preceding pose *in this
      // track*, avoiding streaks across edits or when resuming after pause.
      const previous=sample(this.tour,frame-1,key);
      setCamera(this.previous,previous,this.aspect,true);
      v.prevClip.value.multiplyMatrices(this.previous.projectionMatrix,this.previous.matrixWorldInverse)
        .multiply(this.camera.matrixWorld).multiply(this.camera.projectionMatrixInverse);
      v.shutter.value=key==='terrace'?.41:key==='roof'?.52:.34;
    }
    const grade = fade ? effects(fade.frame) : effect;
    v.colourRow.value=!graded ? 0 : grade.first
      ? T.MathUtils.lerp(this.rows[grade.first],this.rows[grade.second],grade.mix)
      : this.rows[shot];
    v.b.value=blend>0 ? b.texture : a.texture;
    v.zoomA.value.set(...(incoming ? effect.b : effect.a));
    v.zoomB.value.set(...effect.b);
    v.pivot.value.set(effect.center[0]/1280,1-effect.center[1]/720);
    v.blend.value=blend;
    v.black.value=effect.black;
    v.filmWeight.value=filmWeight;
    v.samples.value=[7,13,23,37][this.quality];
    // Preserve window bloom and the dawn glow without replaying a cut or title.
    v.cutFrame.value=film ? frame : inside(shot) ? 301 : shot==='sunrise' ? 0 : 56;
    v.curtain.value=film ? ramp(frame,[740,1,745,.86,747,.50,749,.255,752,.035,753,0]) : 1;
    if (effect.logo) {
      const {x,width,word,clip,alpha,blur,boost}=effect.logo;
      v.title.value.set(x,width,word,clip);
      v.printArt.value.set(alpha,blur,boost,0);
    } else v.printArt.value.set(0,0,0,0);
    const colour = !graded ? [1,1,1] :
        shot==='sunrise' ? [.88,.92,.78] : shot==='junction' ? [1.03,1.015,.91] :
        shot==='reverse' ? [.98,1.02,1.] : shot==='office' ? [.98,1.015,.99] :
        ['void','foyer'].includes(shot) ? [1.035,.968,1.10] : [1.01,1,.99];
    v.filterRGB.value.set(...colour);
    renderer.setRenderTarget(null);
    renderer.setViewport(...this.rect);
    renderer.render(this.post,this.postCamera);
    if (this.compileError) throw new Error(this.compileError);
    this.metrics={triangles:renderer.info.render.triangles,calls:renderer.info.render.calls,
      resolution:[a.width,a.height], tier:this.quality, key, filmWeight};
  }
}
