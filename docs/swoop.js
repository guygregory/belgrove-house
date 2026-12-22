// Guided flights between the architectural views. Coordinates are in the
// same local metre grid as the Blender cameras, with Y up.
import * as T from './vendor/three.module.min.js';
import {view, fly, sample, clamp, framing} from './camera.js';

const {lerp, smoothstep, degToRad, radToDeg} = T.MathUtils;
const shortest = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
const ease = t => t*t*(3-2*t);
const front = new T.Vector3(0,0,-1);

function point(eye, angles, distance, key) {
  return {eye, angles, distance, key};
}
function station(pose, key=pose.key) {
  const {x,y,z} = new T.Euler().setFromQuaternion(pose.rotation,'YXZ');
  return point(pose.eye, new T.Vector3(x,y,z), pose.distance || 18, key);
}
function mark(x,y,z,yaw,pitch) {
  return point(new T.Vector3(x,y,z), new T.Vector3(degToRad(pitch),degToRad(yaw),0), 20);
}
function focus(p) {
  const {x,y,z}=p.angles;
  const direction=front.clone().applyEuler(new T.Euler(x,y,z,'YXZ'));
  return p.eye.clone().addScaledVector(direction,p.distance);
}

// OMP's moving focus, short turn and sinusoidal pullback. The surrounding
// London roofs set a lower bound for the height of the arc.
function sweep(a,b,clearance,maxPull=47) {
  const from=focus(a), to=focus(b);
  const start=new T.Spherical().setFromVector3(a.eye.clone().sub(from));
  const end=new T.Spherical().setFromVector3(b.eye.clone().sub(to));
  const turn=shortest(end.theta-start.theta);
  const lift=Math.abs(turn)>1.3 ? maxPull : Math.abs(turn)>.75 ? 20 : 0;
  return [.2,.4,.6,.8].map(u=>{
    const wave=Math.sin(u*Math.PI);
    const target=from.clone().lerp(to,u);
    const radius=lerp(start.radius,end.radius,u)+lift*wave;
    const phi=lerp(start.phi,end.phi,u)-Math.min(.33,lift/150)*wave;
    const theta=start.theta+turn*u;
    const eye=new T.Vector3().setFromSphericalCoords(radius,phi,theta).add(target);
    eye.y=Math.max(eye.y,lerp(a.eye.y,b.eye.y,u)+clearance*wave);
    const pitch=Math.atan2(target.y-eye.y,Math.sin(phi)*radius);
    return point(eye,new T.Vector3(pitch,theta,0),eye.distanceTo(target));
  });
}

// Leave the walkway between the columns, above the handrail and below the
// soffit. The final film shot also leaves via the open side of the loggia.
const corner=mark(-26,10,-36.6,-108,5);
const west=mark(-26,23,-17,-70,-5);
const walkway=[west,mark(-19.9,22,-17.8,-32,-2),mark(-16.1,21.35,-17.8,4,1)];
const loggia=mark(-28,26,1,-54,-9);
const garden=[mark(-27,34,38,-36,-13),mark(-12,29,47,-16,-2)];

// Each last approach uses a straight, level run normal to one surveyed
// first-floor pane. These points pass between the frame and the column
// behind it. Keep the inside leg between the slab at 4.98 and soffit at 9.25.
function sideWindow(side) {
  return [
    mark(side*20.8,6.94,-13.16,side*90,0),
    mark(side*17.62,6.94,-13.16,side*90,0),
    mark(side*14,6.94,-13.16,side*84,0),
    mark(side*7.6,6.85,-10.6,side*47,-1)
  ];
}
const eastWindow=sideWindow(1), westWindow=sideWindow(-1);
const south=[
  mark(0,14,53,0,-12),mark(0,8.4,49,0,-5),
  mark(0,6.94,44.5,0,-1),mark(0,6.94,41.29,0,0),
  mark(0,6.94,37.7,0,0),mark(0,6.93,16,0,0),mark(.55,6.76,3,4,-1)
];
const gardenEdge=mark(0,26.8,48,0,-10);
const drift=mark(-28,15,-14.7,-90,-22);
const approach=mark(-24,8,-13.3,-91,-7);
// Rise clear of the louvres before turning north across the solar array.
const roofWest=[mark(-36,39,-11,-84,-17),mark(-36,59,5,-66,-32),mark(-28,68,15,-47,-41)];
// The film rail is a junction for takeovers, independent of the six buttons.
const railFrame=612;
const order=['entrance','tube','walkway','terrace','garden','office','rooftop','auto'];

function landmarks(a,b) {
  if (order.indexOf(a.key)>order.indexOf(b.key)) return landmarks(b,a).reverse();
  switch(a.key+'-'+b.key) {
    case 'entrance-tube': return sweep(a,b,19);
    case 'entrance-walkway': return [...sweep(a,west,27,24),...walkway];
    case 'entrance-terrace': return [...sweep(a,loggia,29,24),loggia];
    case 'entrance-garden': return sweep(a,b,39);
    case 'entrance-office': return [
      mark(30,18,-53,124,3),mark(28,16,-31,105,-7),mark(26.5,10,-16,94,-13),
      mark(24,7.5,-13.3,91,-4),...eastWindow];
    case 'tube-walkway': return [corner,mark(-30,18,-30,-91,-4),...walkway];
    case 'tube-terrace': return [corner,...sweep(a,b,32)];
    case 'tube-garden': return [corner,mark(-31,23,-35,-100,-14),...sweep(a,b,40)];
    case 'tube-office': return [
      mark(-26,6.8,-33,-108,5),mark(-29,10,-23,-98,-5),mark(-26,8.4,-14.6,-92,-9),
      ...westWindow];
    case 'walkway-terrace': return [
      mark(-15.95,21.4,-17.55,13,3),mark(-18.1,22.55,-13.1,2,-1),
      mark(-19.35,23.3,-8.7,-11,-4)];
    case 'walkway-garden': return [
      ...walkway.slice().reverse(),mark(-38,33,9,-61,-14),...garden];
    case 'walkway-office': return [
      ...walkway.slice().reverse(),drift,approach,...westWindow];
    case 'terrace-garden': return [loggia,mark(-34,33,19,-50,-12),...garden];
    case 'terrace-office': return [
      mark(-25,21,-8,-59,-22),drift,approach,...westWindow];
    case 'garden-office': return [gardenEdge,mark(0,22,53,0,-21),...south];
    case 'entrance-rooftop': return sweep(a,b,22,38);
    case 'tube-rooftop': return [corner,mark(-32,24,-30,-103,-5),...roofWest];
    case 'walkway-rooftop': return [...walkway.slice().reverse(),...roofWest];
    case 'terrace-rooftop': return [loggia,mark(-33,43,9,-51,-22),roofWest[2]];
    case 'garden-rooftop': return [
      mark(-2,28,46,-7,-1),mark(-8,40,50,-15,-16),mark(-14,55,43,-21,-28),
      mark(-17,65,30,-28,-37)];
    case 'office-rooftop': return [
      ...westWindow.slice().reverse(),approach,drift,west,...roofWest];
  }
  return [];
}

// Sample the curved route once. Playback and redirection then follow the
// same path in either direction, even if a slower device skips a frame.
function curve(stops) {
  if (stops.length<2) return stops;
  const eye=new T.CatmullRomCurve3(stops.map(p=>p.eye));
  const angles=[];
  for (const p of stops) {
    const a=p.angles.clone(), prev=angles.at(-1);
    if (prev) a.y=prev.y+shortest(a.y-prev.y);
    angles.push(a);
  }
  const turn=new T.CatmullRomCurve3(angles,false,'catmullrom',.43);
  const n=stops.length-1;
  return Array.from({length:n*32+1},(_,i)=>{
    if (i%32===0) return {...stops[i/32],angles:angles[i/32]};
    return point(eye.getPoint(i/(n*32)),turn.getPoint(i/(n*32)));
  });
}

function between(a,b,t) {
  const angles=a.angles.clone().lerp(b.angles,t);
  angles.y=a.angles.y+shortest(b.angles.y-a.angles.y)*t;
  return point(a.eye.clone().lerp(b.eye,t),angles);
}

function speedScale(eye) {
  // More ground can pass per second when the camera has pulled well away.
  const edge=Math.max(0,Math.abs(eye.x)-18,Math.abs(eye.z)-40,eye.y-40);
  // Slow down at the three office panes to give the eye a few frames
  // to follow the mullions out of view, even at 30 Hz.
  const side=Math.hypot(Math.abs(eye.x)-17.62,eye.y-6.94,eye.z+13.16);
  const pane=Math.min(side,eye.distanceTo(south[3].eye));
  return (1+edge*.066)/(1+1.2*(1-smoothstep(pane,0,6)));
}

function measure(points) {
  const times=[0];
  for (let i=1;i<points.length;i++) {
    const a=points[i-1], b=points[i];
    const angle=Math.hypot(shortest(b.angles.y-a.angles.y),b.angles.x-a.angles.x);
    const distance=2*a.eye.distanceTo(b.eye)/(speedScale(a.eye)+speedScale(b.eye));
    times.push(times.at(-1)+Math.hypot(distance,angle*14));
  }
  return times;
}

function startAt(tour,key) {
  if (key==='terrace') return station(sample(tour,railFrame,key));
  return station(key==='auto'?fly(-.46):view(tour,key));
}

// Aerial takeovers and Auto orbit can arrive from any bearing. Turn above
// the rooftops first, then descend on a fixed approach to the destination.
const descent={
  entrance:[mark(24,41,-89,160,-13)],
  tube:[mark(-37,42,-47,-124,-32),mark(-30,21,-37,-108,-15),corner],
  walkway:[mark(-46,42,-17,-77,-26),...walkway],
  terrace:[mark(-44,41,7,-58,-25),loggia],
  garden:[mark(0,39,60,0,-17),gardenEdge],
};
const approaches=[
  [mark(-39,36,-16,-85,-39),west,drift,approach,...westWindow],
  [mark(39,36,-16,85,-39),mark(28,15,-14.7,90,-22),mark(24,8,-13.3,91,-7),...eastWindow],
  [mark(0,39,60,0,-17),mark(0,22,53,0,-21),...south]
];
function approachFrom(eye) {
  // Ignore height when choosing the nearest façade.
  const distance=path=>Math.hypot(eye.x-path[0].eye.x,eye.z-path[0].eye.z);
  return approaches.reduce((a,b)=>distance(a)<distance(b)?a:b);
}

function skyTurn(a,b) {
  const polar=p=>Math.atan2(p.x,p.z);
  const radius=p=>Math.hypot(p.x,p.z);
  const from=polar(a.eye);
  const turn=shortest(polar(b.eye)-from);
  if (radius(a.eye)<40) return [mark(b.eye.x*.7,64,b.eye.z*.7,radToDeg(b.angles.y),-48)];
  return Array.from({length:7},(_,i)=>{
    const u=(i+1)/8;
    const h=from+turn*u, wave=Math.sin(Math.PI*u);
    const pull=lerp(Math.min(radius(a.eye),170),radius(b.eye),u)+wave*Math.min(47,Math.abs(turn)*22);
    // Bend the approach inside the clocktower as well as the orbit itself.
    const tower=Math.exp(13*(Math.cos(h+2.52)-1));
    const r=lerp(pull,Math.min(pull,85),tower);
    const y=lerp(a.eye.y,b.eye.y,u)+wave*(15+Math.abs(turn)*9);
    return point(new T.Vector3(r*Math.sin(h),Math.max(y,57),r*Math.cos(h)),
      new T.Vector3(-Math.atan2(y-21,r),h,0),r);
  });
}

function arrive(a,b) {
  if (b.key==='rooftop' && Math.hypot(a.eye.x,a.eye.z)<40)
    return curve([a,...sweep(a,b,5,8),b]);
  const via=b.key==='office' ? approachFrom(a.eye) : descent[b.key] || [];
  return curve([a,...skyTurn(a,via[0] || b),...via,b]);
}

function direct(tour,from,to) {
  const a=startAt(tour,from), b=startAt(tour,to);
  if (from===to) return [a];
  if (to==='auto') return arrive(b,a).reverse();
  if (from==='auto') return arrive(a,b);
  return curve([a,...landmarks(a,b),b]);
}

// The two ground-floor film sets have different internal partitions. Follow
// the filmed aisle out of the foyer, then clear the south façade before
// climbing to the garden or returning through the first-floor window.
function lobby(tour,from,to) {
  const foyer=from.key==='foyer';
  const x=foyer ? .71 : -2.78;
  const stops=[station(from)];
  if (foyer) {
    const track=tour.tracks.foyer;
    for(let i=Math.floor(from.frame-track.start)-6;i>5;i-=8) {
      const p=track.poses[i];
      stops.push(mark(...p.slice(0,3),0,2));
    }
    stops.push(mark(10.35,2.36,37,0,-2),mark(5,2.68,37.55,0,-4));
  }
  const out=curve([...stops,mark(x,2.62,37.87,0,0),mark(x,2.62,40.73,0,0),
                   mark(x,2.62,43.5,0,0),mark(0,3.4,48,0,3)]);
  for (const p of out) p.set=from.key;
  const b=startAt(tour,to);
  const next=to==='office'
    ? [mark(0,5.4,50,0,8),mark(0,6.72,48,0,3),...south.slice(2),b]
    : [mark(0,15,53,0,7),mark(0,23,52,0,-6),gardenEdge,startAt(tour,'garden')];
  return [...out,...curve([out.at(-1),...next]).slice(1),
          ...(!['office','garden'].includes(to)?direct(tour,'garden',to).slice(1):[])];
}

function route(tour,from,to) {
  const k=from.key;
  if (from.transit) return redirect(tour,from,to);
  if (k==='void' || k==='foyer') return lobby(tour,from,to);
  if (['auto','sunrise','junction','roof','reverse'].includes(k)) {
    return arrive(station(from,'air'),startAt(tour,to));
  }
  const origin=k==='gallery' ? 'office' : k;
  const end=direct(tour,origin,to);
  if (from.cinematic && k==='terrace' && from.frame>railFrame) {
    // Back out of the colonnade along its own camera rail.
    const prefix=[station(from,'rail')];
    const {poses,start}=tour.tracks.terrace;
    const endFrame=Math.min(Math.floor(from.frame),start+poses.length-1);
    for (let i=endFrame-2;i>railFrame;i-=3) {
      const pose=poses[i-start];
      prefix.push(station({eye:new T.Vector3().fromArray(pose),
        rotation:new T.Quaternion().fromArray(pose,3).normalize()},'rail'));
    }
    return [...prefix,...end];
  }
  return end;
}

// A new click may land while still inside the building. Find the shortest
// continuation via a shared waypoint on the existing and requested tracks.
// Shared waypoints reuse the same world position. A new curve through a
// subset of the stops could cut a corner through a column or a floor.
function redirect(tour,from,to) {
  const {path,i}=from.transit;
  // Above the main roof or out over the lower street blocks, turn in
  // open air instead of completing the descent to a superseded view.
  const {x,y,z}=from.eye;
  if (y>46 || (y>40 && Math.hypot(x,z)>65)) return arrive(station(from,'air'),startAt(tour,to));

  const junction=p=>order.includes(p.key) ? p.key : p.eye;
  const visited=new Map(path.map((p,j)=>[junction(p),j]));
  const times=measure(path);
  let best=Infinity, anchor, tail;
  for (const key of order) {
    const leg=direct(tour,key,to);
    const cost=measure(leg);
    for (let k=0;k<leg.length;k++) {
      const j=visited.get(junction(leg[k]));
      if (j===undefined) continue;
      const travel=Math.abs(times[j]-times[i])+cost.at(-1)-cost[k];
      if (travel<best) {
        best=travel;
        anchor=j;
        tail=leg.slice(k);
      }
    }
  }
  // The current destination is always a valid junction. Use the original
  // samples up to it, even when travelling back towards the starting point.
  const back=anchor<=i;
  const part=back ? path.slice(anchor+1,i+1).reverse() : path.slice(i+1,anchor);
  return [...part,...tail];
}

// When a visitor has panned away from a saved view, first retrace the
// offset inside its measured clear space. Rotate gently from the actual
// viewing direction instead of snapping the lens back onto the preset.
function adjust(points,from) {
  const here=station(from);
  const delta=here.angles.clone().sub(points[0].angles);
  delta.y=shortest(delta.y);
  const gap=here.eye.distanceTo(points[0].eye);
  if (gap>.01) {
    const n=Math.max(2,Math.ceil(gap*4));
    const entry=Array.from({length:n},(_,i)=>({
      eye:here.eye.clone().lerp(points[0].eye,i/n), angles:points[0].angles, set:from.set
    }));
    points.unshift(...entry);
  }
  if (delta.lengthSq()>.0000001) {
    const n=Math.min(80,points.length-1);
    if (n===0) return [here,...points];
    // A manual half-turn can face away from the next bend. Choose the
    // short way to face that bend, including when it crosses ±180°.
    let heading=0;
    for (let i=1;i<=n;i++) heading+=shortest(points[i].angles.y-points[i-1].angles.y);
    delta.y=heading+shortest(delta.y-heading);
    for (let i=0;i<n;i++) {
      points[i]={...points[i],angles:points[i].angles.clone().addScaledVector(delta,1-ease(i/n))};
    }
  }
  points[0]={...points[0],eye:here.eye,angles:here.angles};
  return points;
}

export class Flight {
  constructor(tour,from,to) {
    this.from=from;
    this.to=to;
    const path=route(tour,from,to.key);
    this.path=adjust(path,from);
    this.times=measure(this.path);
    const turn=Math.abs(shortest(this.path.at(-1).angles.y-this.path[0].angles.y));
    const travel=this.times.at(-1);
    const still=travel<.001 && Math.abs(from.lens-to.lens)<.001;
    this.duration=still ? 0 : turn>1.3 || travel>34 ? 1550 : 830;
    this.elapsed=0;
  }

  sample(t,aspect,clearHeight) {
    if (t>=1) return this.to;
    const u=ease(clamp(t,0,1));
    const distance=this.times.at(-1)*u;
    let i=0;
    while (i<this.times.length-2 && this.times[i+1]<distance) i++;
    const f=(distance-this.times[i])/Math.max(.000001,this.times[i+1]-this.times[i]);
    const p=between(this.path[i],this.path[i+1]||this.path[i],f);
    const {x,y,z}=p.angles;
    const rotation=new T.Quaternion().setFromEuler(new T.Euler(x,y,z,'YXZ'));
    const a=framing(this.from,aspect,this.from.cinematic,clearHeight);
    const b=framing(this.to,aspect,false,clearHeight);
    const shift=[lerp(a[1],b[1],u),lerp(a[2],b[2],u)];
    const lens=18/Math.tan(degToRad(lerp(a[0],b[0],u))*.5)/clamp(aspect,1.14,2.1);
    const eye=p.eye;
    const set=this.path[i].set;
    const depth=Math.min(17.62-Math.abs(eye.x),41.29-eye.z,37.84+eye.z);
    const office=eye.y>4.98 && eye.y<9.25 ? smoothstep(depth,-4.8,4.8) : 0;
    const room=set ? 1-smoothstep(eye.z,39,46) : office;
    return {eye, rotation, lens, shift, key:'flight',room,set,transit:{path:this.path,i}};
  }
}
