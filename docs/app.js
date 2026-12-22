import {Flight} from './swoop.js';
import {World} from './scene.js';
import {Soundtrack} from './soundtrack.js';
import {Orbit, NORTH, fly, view, handover, clamp, effects, shotAt} from './camera.js';

const $ = id => document.getElementById(id);
const all = selector => Array.from(document.querySelectorAll(selector));
const viewer = $('viewer'), canvas = $('world'), guide = $('guide');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const names = ['Low','Medium','High','Ultra'];
const views = all('[data-view]');
const bookmarks = viewer.querySelector('.bookmarks');
const pointers = new Map();

function label(node, caption, icon, pressed) {
  node.setAttribute('aria-label', caption);
  node.title = caption;
  if (icon) node.querySelector('use')?.setAttribute('href', '#' + icon);
  if (pressed !== undefined) node.setAttribute('aria-pressed',String(pressed));
}
function toast(message, ms = 3200) {
  $('toast').textContent=message;
  $('toast').hidden=false;
  clearTimeout(toast.timer);
  toast.timer=setTimeout(() => $('toast').hidden=true,ms);
}
function loadProgress(value) {
  const pct = Math.round(value * 100);
  $('percent').textContent=pct+'%';
  $('loading').querySelector('progress').value=pct;
  if (pct>88) $('loadLabel').textContent='Preparing the first view';
}

const takeoverSeconds = 3;
const state = {
  mode:'opening', frame:0, weather:null, fade:null, currentView:null, flight:null, orbit:null, angle:-.45,
  minimal:false, quality:-1, scale:1, dirty:true, paused:false, ready:false, blocked:false
};
let world, sound, raf=0, last=0, clock=0, restorePlayback=false, resumeFromGuide=false;
let quietTimer=0, picker=null, level, lastChange=0;
const costs=[];
const cinematic = () => state.mode==='cinematic';
// Null leaves the film's light cues enabled on replay.
const activeWeather = () => state.weather ?? (cinematic() ? null : 'daylight');
const automatic = () => state.mode==='auto' && !state.paused;
const playing = () => cinematic() && !state.paused && !state.blocked;
const ready = () => state.ready && state.mode!=='opening' && state.mode!=='fallback';

function schedule() {
  if (!raf && ready() && !document.hidden) raf=requestAnimationFrame(paint);
}
function invalidate() {state.dirty=true; schedule();}
function chrome() {
  const film = cinematic(), auto = state.mode==='auto';
  const title = film ? state.paused ? 'Resume' : 'Pause' : 'Cinematic';
  label($('cinematic'),title,film ? state.paused?'play':'pause':'film',film);
  $('cinematic').querySelector('span').textContent=title;
  label($('auto'),auto ? 'Stop Auto orbit' : 'Auto orbit',auto?'pause':'orbit',auto);
  $('auto').querySelector('span').textContent=auto?'Stop orbit':'Auto orbit';
  for (const b of views) b.setAttribute('aria-pressed',String(b.dataset.view===state.currentView));
  viewer.dataset.mode=state.mode;
  updateSound();
}
function updateSound() {
  if (!sound) return;
  const audible=!sound.muted && sound.available;
  $('soundTools').hidden=!cinematic();
  $('level').querySelector('input').value=sound.muted?0:Math.round(sound.volume*100);
  label($('sound'),!sound.available?'Retry music':audible?'Mute music':'Enable music',audible?'speaker':'silent');
}

function closePicker(focus=false) {
  if (!picker) return;
  $(picker.getAttribute('aria-controls')).hidden=true;
  picker.setAttribute('aria-expanded','false');
  if (focus) picker.focus();
  picker=null;
}
function wake() {
  if (!ready()) return;
  clearTimeout(quietTimer);
  viewer.dataset.ui = state.minimal?'minimal':'all';
  if (!state.minimal && !guide.open && !picker && !state.paused && (cinematic() || automatic())) {
    quietTimer=setTimeout(() => {
      if (!picker && !pointers.size && !guide.open && !document.querySelector('.live:focus-visible, .live :focus-visible')) {
        viewer.dataset.ui='quiet';
      }
    },2800);
  }
}
function quiet() {
  state.minimal = !state.minimal;
  closePicker();
  label($('overlays'),state.minimal?'Show controls':'Hide controls',state.minimal?'eye-off':'eye',state.minimal);
  wake();
}
function setTier(tier) {
  world.upgrade=false;
  level=tier;
  costs.length=0;
  lastChange=performance.now();
  world.requestTier(tier);
  $('adaptive').textContent=state.quality<0 ? names[tier] : '';
  invalidate();
}
function quality(choice) {
  state.quality=choice;
  const title = choice<0?'Auto':names[choice];
  for (const b of all('[data-tier]')) b.setAttribute('aria-pressed',String(+b.dataset.tier===choice));
  label($('quality'),'Rendering quality, '+title);
  state.scale=1;
  setTier(choice<0?world.initialTier:choice);
}
function observe(dt, now) {
  if (state.quality>=0 || (!playing()&&!automatic()&&!state.flight&&!pointers.size) || dt<=0 || dt>260 || now-lastChange<2400) return;
  if (cinematic() && world.upgrade && state.frame>=760 && state.frame<809) {
    if (level<2) setTier(level+1);
    return;
  }
  if (cinematic() && (state.frame>=735 || effects(state.frame).a[1]>0)) return;
  costs.push(dt);
  if (costs.length<42) return;
  const sorted = costs.splice(0).sort((a,b)=>a-b);
  const median = sorted[21], p80 = sorted[33];
  if (median>38 || p80>52) {
    if (level>0) {state.scale=1; setTier(level-1);}
    else if (state.scale>.75) {state.scale*=.86;lastChange=now;}
  } else if (!state.flight && p80<22 && median<19 && now-lastChange>6500 && !world.software) {
    if (cinematic() && state.frame<728) {
      // Prepare texture tiles in the background. Promote at the title card
      // so reallocating the render targets cannot interrupt the flight.
      if (level<2 && !world.upgrade && (navigator.deviceMemory||8)>=4) {
        world.upgrade=true;
        world.requestTier(level+1, true);
      }
      return;
    }
    if (state.scale<1) {state.scale=1;lastChange=now;}
    else if (level<2 && (navigator.deviceMemory||8)>=4) setTier(level+1);
  }
}

function currentPose() {
  if (state.flight) return state.flight.pose || state.flight.from;
  if (cinematic()) return handover(world.tour,state.frame);
  return state.mode==='auto'?fly(state.angle):state.orbit?.pose;
}

let clearHeight=.83;
function render() {
  const film=cinematic();
  if (state.dirty) {
    // The strip keeps its height even with the controls hidden.
    clearHeight=clamp(bookmarks.getBoundingClientRect().top / canvas.clientHeight, .58, .9);
  }
  const f=state.flight;
  if (f) f.pose=f.sample(f.elapsed/f.duration,canvas.clientWidth/canvas.clientHeight,clearHeight);
  const pose=film?null:currentPose();
  if (pose?.key==='entrance') pose.clearHeight=clearHeight;
  world.render({film, pose, frame:state.frame, weather:activeWeather(), fade:state.fade,
                time:clock, scale:state.scale, paused:state.paused});
  const e=world.camera.matrixWorld.elements;
  $('needle').style.transform='rotate('+(NORTH-Math.atan2(-e[8],e[10]))+'rad)';
  state.dirty=false;
}
function paint(now) {
  raf=0;
  if (!ready() || document.hidden) return;
  const dt=last ? now-last : 0;
  last=now;
  const running=playing() || automatic() || !!state.flight || !!state.fade;
  if (!state.blocked && !state.paused) {
    clock+=Math.min(dt,120)/1000;
    // Keep painting even after a single wheel tick or a drag on a paused shot.
    const fade=state.fade;
    if (fade) {
      fade.elapsed+=dt;
      const t=fade.elapsed/(takeoverSeconds*1000);
      if (t>=1) state.fade=null;
      else fade.weight=1-t*t*(3-2*t);
    }
    if (state.flight) {
      // A skipped frame advances along the curve. The guide and hidden tabs
      // reset the clock separately so their elapsed time stays excluded.
      state.flight.elapsed+=dt;
      if (state.flight.elapsed>=state.flight.duration || reduced.matches) state.flight=null;
    } else if (automatic()) state.angle+=Math.min(.12,dt/1000)*.082;
  }
  if (playing()) state.frame=sound.time*world.tour.rate;
  const rain=state.weather==='rain' && !state.paused && !state.blocked;
  if (running || rain || state.dirty) {
    try { render(); } catch (error) { fail(error); return; }
    observe(dt,now);
  }
  if ((running && !state.blocked) || rain) schedule();
  else last=0;
}

function leaveFilm(manual=false) {
  if (cinematic()) {
    sound.pause(takeoverSeconds);
    const {frame,weather}=state;
    state.fade={frame,key:shotAt(world.tour,frame),weather,elapsed:0,weight:1};
    last=0;
    // A direct takeover returns to Daylight. A preset keeps any weather
    // explicitly chosen for the tour as it flies to the next camera.
    if (manual && weather) setWeather(null);
  }
  state.paused=false;
  state.blocked=false;
  restorePlayback=false;
  state.currentView=null;
}
function begin() {
  if (!state.ready) return;
  state.flight=null;
  leaveFilm();
  state.fade=null;
  if (state.mode==='opening') reveal();
  state.orbit=null;
  state.mode='cinematic';
  state.frame=0;
  last=0;
  costs.length=0;
  lastChange=performance.now();
  sound.unlock();
  sound.play(true);
  chrome();
  wake();
  invalidate();
  setTimeout(() => {
    if (cinematic() && !sound.available) toast('Music is off. Select the speaker to try again.',4800);
  },850);
}
function playPause() {
  if (!cinematic()) {begin(); return;}
  if (state.paused) {
    sound.unlock();
    sound.play();
    state.paused=false;
  } else {
    sound.pause();
    state.frame=sound.time*world.tour.rate;
    state.paused=true;
  }
  chrome();
  wake();
  invalidate();
}
function reveal() {
  $('intro').hidden=true;
  document.body.className='ready';
  canvas.tabIndex=0;
  canvas.focus({preventScroll:true});
}
function clearance(pose) {
  if (cinematic()) {
    const tr = world.tour.tracks[pose.key];
    const limits = world.limits[pose.key];
    const at = clamp(state.frame-tr.start,0,limits.length-1);
    return Math.min(limits[Math.floor(at)],limits[Math.ceil(at)]);
  }
  return world.limits.views[pose.key] ?? 7;
}
function destination(pose, animate) {
  const from=currentPose();
  const auto=pose.key==='auto';
  leaveFilm();
  state.mode=auto?'auto':'view';
  state.currentView=auto?null:pose.key;
  state.frame=auto?591:590;
  state.orbit=auto?null:new Orbit(pose,clearance(pose));
  state.flight=animate && from && !reduced.matches ? new Flight(world.tour,from,pose) : null;
  if (!state.flight?.duration) state.flight=null;
  last=0;
  chrome(); wake(); invalidate();
}

function choose(index, animate=true) {
  const button=views[index];
  if (!button || !state.ready) return;
  if (state.mode==='opening') {reveal();animate=false;}
  const key=button.dataset.view;
  if (state.mode==='view' && state.currentView===key) return;
  destination(view(world.tour,key),animate);
  button.scrollIntoView({block:'nearest',inline:'nearest',behavior:reduced.matches?'instant':'smooth'});
}

function autoOrbit() {
  if (automatic()) {takeCamera();return;}
  state.angle=-.46;
  destination(fly(state.angle),true);
}

function takeCamera() {
  if (state.flight || cinematic() || automatic()) {
    const pose=currentPose();
    state.orbit=new Orbit(pose,clearance(pose));
    state.flight=null;
    leaveFilm(true);
  }
  state.currentView=null;
  state.mode='manual';
  chrome(); wake(); invalidate();
  return state.orbit;
}

function move(kind,...args) {
  if (!ready() || guide.open) return;
  const orbit = state.mode==='manual' ? state.orbit : takeCamera();
  orbit[kind](...args);
  invalidate();
}
function pointer(e) {
  return {x:e.clientX,y:e.clientY,pan:e.button===2||e.button===1||e.shiftKey};
}
function centre() {
  const [a,b]=pointers.values();
  if (!b) return a;
  return {x:(a.x+b.x)/2,y:(a.y+b.y)/2,pan:true,d:Math.hypot(a.x-b.x,a.y-b.y)};
}
function bindPointer() {
  canvas.addEventListener('contextmenu',e=>e.preventDefault());
  canvas.addEventListener('pointerdown',e=>{
    if (!ready()) return;
    closePicker();
    wake();
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId,pointer(e));
    canvas.focus({preventScroll:true});
  });
  canvas.addEventListener('pointermove',e=>{
    if (!pointers.has(e.pointerId)) return;
    const prev=centre(), pt=pointer(e);
    pt.pan=pointers.get(e.pointerId).pan;
    pointers.set(e.pointerId,pt);
    const now=centre();
    const dx=(now.x-prev.x)/canvas.clientWidth, dy=(now.y-prev.y)/canvas.clientHeight;
    if (now.d>2 && prev.d>2) move('zoom',Math.log(prev.d/now.d));
    if (!dx && !dy) return;
    if (prev.pan) move('pan',dx,dy);
    else move('rotate',dx*3.7,dy*2.3);
  });
  for(const name of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(name,e=>{
    pointers.delete(e.pointerId);
    wake();
  });
  canvas.addEventListener('wheel',e=>{
    e.preventDefault();
    const multiplier=e.deltaMode===1?16:e.deltaMode===2?240:1;
    move('zoom',clamp(e.deltaY*multiplier*.0015,-.63,.63));
  }, {passive:false});
  viewer.addEventListener('pointermove',wake,{passive:true});
  viewer.addEventListener('pointerdown',e=>{
    if (picker && !e.target.closest('.picker')) closePicker();
    wake();
  });
  viewer.addEventListener('focusin',wake);
  window.addEventListener('blur',()=>pointers.clear());
}

function keyboard(e) {
  if (e.altKey || e.ctrlKey || e.metaKey || guide.open || !state.ready) return;
  if (e.key==='Escape' && picker) {closePicker(true);return;}
  if (e.target.matches('input') || e.key==='Tab') return;
  if (e.target.closest('button,a') && ['Enter',' '].includes(e.key)) return;
  if (state.mode==='opening') {
    if (e.key===' ' || e.key==='Enter') {e.preventDefault(); begin();}
    return;
  }
  if (!ready()) return;
  wake();
  const step=e.shiftKey?.036:.08;
  switch(e.key) {
    case 'ArrowLeft':move('rotate',-step,0);break;
    case 'ArrowRight':move('rotate',step,0);break;
    case 'ArrowUp':move('rotate',0,-step);break;
    case 'ArrowDown':move('rotate',0,step);break;
    case 'Home':choose(0);break;
    case '+':case '=':move('zoom',-.18);break;
    case '-':case '_':move('zoom',.18);break;
    case ' ':playPause();break;
    case 'm':case 'M':if(cinematic()) sound.toggle();break;
    case 'h':case 'H':quiet();break;
    case 'Escape':if(state.minimal)quiet();break;
    default:
      if (/^[1-6]$/.test(e.key))choose(+e.key-1);
      else return;
  }
  e.preventDefault();
}
function setWeather(weather) {
  state.weather=weather;
  const btn=document.querySelector('[data-light="'+(weather || 'daylight')+'"]');
  for (const b of all('[data-light]')) b.setAttribute('aria-pressed',String(b===btn));
  const name=btn.textContent.trim();
  $('mode').querySelector('span').textContent=name;
  $('mode').querySelector('use').setAttribute('href',btn.querySelector('use').getAttribute('href'));
  label($('mode'),'Weather, '+name);
}
function selectWeather(btn) {
  state.fade=null;
  setWeather(btn.dataset.light);
  closePicker(true);
  invalidate();
}
function bindControls() {
  $('begin').onclick=begin;
  $('explore').onclick=()=>choose(0,false);
  $('cinematic').onclick=playPause;
  $('auto').onclick=autoOrbit;
  $('near').onclick=()=>move('zoom',-.23);
  $('far').onclick=()=>move('zoom',.23);
  $('home').onclick=()=>choose(0);
  $('north').onclick=()=>move('north');
  $('overlays').onclick=quiet;
  $('sound').onclick=()=>sound.toggle();
  $('level').querySelector('input').oninput=e=>sound.setVolume(+e.target.value/100);
  $('photo').onclick=()=>{
    render();
    canvas.toBlob(blob=>{
      if (!blob) {toast('Could not save this view.');return;}
      const link=document.createElement('a');
      link.href=URL.createObjectURL(blob);
      link.download='Belgrove-House-'+(state.currentView || (cinematic()?'cinematic':'view'))+'.png';
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),60000);
    });
  };
  views.forEach((button,index)=>button.onclick=()=>choose(index));
  for (const trigger of all('[aria-controls]')) {
    trigger.onclick=()=>{
      const open=trigger!==picker;
      closePicker();
      if (!open) return;
      picker=trigger;
      trigger.setAttribute('aria-expanded','true');
      $(trigger.getAttribute('aria-controls')).hidden=false;
      wake();
    };
  }
  for (const b of all('[data-light]')) b.onclick=()=>selectWeather(b);
  for (const b of all('[data-tier]')) b.onclick=()=>{quality(+b.dataset.tier);closePicker(true);};
  $('about').onclick=()=>{
    closePicker();
    resumeFromGuide=playing();
    if (resumeFromGuide) sound.pause();
    state.blocked=true;
    guide.showModal();
    wake();
  };
  $('dismiss').onclick=()=>guide.close();
  guide.addEventListener('click',e=>{if (e.target===guide && (e.offsetX<0||e.offsetY<0||e.offsetX>guide.clientWidth||e.offsetY>guide.clientHeight)) guide.close();});
  guide.addEventListener('close',()=>{
    state.blocked=false;
    if (resumeFromGuide && playing() && !document.hidden) sound.play();
    resumeFromGuide=false;last=0;
    wake(); invalidate();
  });
  if (!document.fullscreenEnabled && !document.webkitFullscreenEnabled) $('full').hidden=true;
  $('full').onclick=async ()=>{
    const root=document.documentElement;
    try {
      if (document.fullscreenElement||document.webkitFullscreenElement)
        await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else await (root.requestFullscreen||root.webkitRequestFullscreen).call(root);
    } catch {toast('Fullscreen is unavailable in this browser.');}
  };
  for(const event of ['fullscreenchange','webkitfullscreenchange']) document.addEventListener(event,()=>{
    const full=!!(document.fullscreenElement||document.webkitFullscreenElement);
    label($('full'),full?'Exit fullscreen':'Enter fullscreen',full?'shrink':'expand');
    invalidate();
  });
  document.addEventListener('keydown',keyboard);
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden) {
      restorePlayback=playing();
      if (restorePlayback) sound.pause();
      sound.stopTail();
      cancelAnimationFrame(raf);raf=0;
      pointers.clear();last=0;
    } else {
      if (restorePlayback && playing()) {sound.unlock();sound.play();}
      restorePlayback=false;
      invalidate();
    }
  });
  window.addEventListener('resize',invalidate);
  window.addEventListener('pageshow',invalidate);
  window.addEventListener('pagehide',()=>sound?.stopTail());
  canvas.addEventListener('webglcontextlost',e=>{
    e.preventDefault();fail(new Error('The 3D graphics context was interrupted.'));
  });
  if (matchMedia('(pointer: coarse)').matches) $('zoomTip').textContent='Pinch to zoom';
  bindPointer();
}

function fail(error) {
  console.error('Belgrove House', error);
  cancelAnimationFrame(raf);clearTimeout(quietTimer);
  state.mode='fallback'; state.ready=false;
  sound?.pause();sound?.stopTail();
  showStills();
}

export async function start() {
  try {
    world=new World(canvas,invalidate);
    world.onOptionalFailure=()=>toast('Keeping the current detail. Select a quality again to retry.');
    sound=new Soundtrack(848/25,updateSound);
    bindControls();
    const music=sound.load();
    await world.load(loadProgress);
    if (world.tour.frames/world.tour.rate!==sound.duration) throw new Error('Edit length mismatch');
    quality(-1);
    await world.prepare();
    await Promise.race([music,new Promise(r=>setTimeout(r,2200))]);
    loadProgress(1);
    state.ready=true;
    $('loading').hidden=true;
    $('startActions').hidden=false;
    $('musicNote').hidden=false;
    if (!sound.buffer && !sound.loaded) {
      $('musicNote').textContent='Music unavailable. You can still explore, or use the speaker to retry.';
    }
  } catch (error) { fail(error); }
}

// A read-only status snapshot also lets the local playback checks use the
// same browser entry point as a visitor. No telemetry leaves the page.
export function status() {
  const pose=state.flight ? currentPose() : state.orbit?.pose;
  return {mode:state.mode, frame:state.frame, view:state.currentView, weather:activeWeather(),
          flight:state.flight ? state.flight.elapsed/state.flight.duration : null,
          ready:state.ready, paused:state.paused, audio:sound?.time, elapsed:sound?.elapsed,
          muted:sound?.muted, audioRunning:!!sound?.live, fading:!!sound?.tail, format:sound?.format,
          samples:sound?.buffer?.length, rate:sound?.buffer?.sampleRate,
          quality:state.quality, render:world?.metrics, scale:state.scale,
          eye:pose?.eye.toArray(),rotation:pose?.rotation.toArray(),lens:pose?.lens,
          packages:world?[...world.active]:[]};
}
start();
