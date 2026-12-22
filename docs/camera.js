import * as T from './vendor/three.module.min.js';

export const ASPECT = 16 / 9;
// Source map grid is rotated 32.65° from geographic north.
export const NORTH = 32.65 * Math.PI / 180;
export const {clamp, lerp} = T.MathUtils;
const up = new T.Vector3(0, 1, 0);
const axis = new T.Vector3(1, 0, 0);
const front = new T.Vector3(0, 0, -1);
const vector = a => new T.Vector3().fromArray(a);

export function ramp(t, pairs) {
  if (t <= pairs[0]) return pairs[1];
  for (let i = 2; i < pairs.length; i += 2) {
    if (t <= pairs[i]) return lerp(pairs[i-1], pairs[i+1], (t - pairs[i-2]) / (pairs[i] - pairs[i-2]));
  }
  return pairs.at(-1);
}

const zooms = [
  {start:283, center:[638,354], a:'office', b:'void',
    out:[[1.012,.021],[1.042,.05],[1.088,.103],[1.162,.183],[1.282,.302],[1.489,.428],
         [1.841,.561],[2.12,.62],[2.48,.663],[2.81,.691],[3.02,.73]],
    into:[[2.56,.751],[2.17,.716],[1.908,.655],[1.649,.601],[1.443,.531],[1.289,.402],
          [1.174,.248],[1.087,.127],[1.036,.053],[1.008,.018]],
    weights:[0,0,0,0,.031,.15,.38,.626,.855,.958,.993,1,1,1]},
  {start:356, center:[642,359], a:'void', b:'foyer',
    out:[[1.016,.025],[1.06,.058],[1.142,.114],[1.255,.239],[1.381,.363],[1.613,.477],
         [1.935,.55],[2.34,.566],[2.62,.58],[2.77,.59],[3,.6]],
    into:[[2.05,.69],[1.741,.56],[1.547,.483],[1.346,.274],[1.218,.144],
          [1.111,.052],[1.042,.018],[1.007,.005]],
    weights:[0,0,0,0,.081,.268,.468,.666,.86,.963,.99,1]}
];

const symbolWidths = [23.61,44.82,76.42,99.3,123.15,125.755,118.9,108.8,96.95,87.04,80.4,
  74,70,67,66,65.3,64,63.65,62.58,61.34,60.67,60.29,60.1,60.04,60,60];

export function ident(time) {
  const f = Math.floor(time);
  if (f < 742 || f >= 816) return null;
  const center = [636.5,606.45,577.25,535.88,526.2,527.62,528.76,529.45,529.8][f-756];
  const left = [480,511,557.7,565.7,570.1,573.25,575.91,577.46,578.5][f-758];
  return {
    width:symbolWidths[f-742] ?? 60,
    x:center ?? (f < 756 ? 640 : 530.13),
    word:left ?? 579.03,
    clip:f < 759 ? 1280 : f === 759 ? 572.5 : f === 760 ? 558.79 : 520,
    alpha:[.324,.438,.544,.641,.713,.785,.846,.89,.914,.948,.99][f-742] ?? 1,
    blur:ramp(f,[742,.495,743,.524,744,.448,747,.278,750,.113,753,.093,754,.059,755,.032,756,0]),
    boost:ramp(f,[742,.954,749,.974,752,1,754,.91,758,.694,761,.493,764,.232,767,0])
  };
}

export function effects(frame) {
  const f = Math.floor(frame);
  const result = {center:[640,360], a:[1,0], b:[1,0], mix:0, black:false, logo:ident(f)};
  for (const z of zooms) {
    const i = f - z.start;
    if (i >= 0 && i < z.weights.length) {
      return {...result, center:z.center, first:z.a, second:z.b,
              a:z.out[i] ?? [1,0], b:z.into[i-4] ?? [1,0], mix:z.weights[i]};
    }
  }
  if (f >= 496 && f < 500) {
    result.center = [649,358];
    result.a = [[1.084,.130],[1.213,.165],[1.58,.141],[2.289,.174]][f-496];
  } else if (f === 500 || f >= 753) {
    result.black = true;
  } else if (f >= 501 && f <= 510) {
    result.center = [610,360];
    result.a = [ramp(f,[501,1.087,503,1.023,506,1]), ramp(f,[501,.254,502,.197,504,.095,506,.052,510,.022])];
  } else if (f >= 735) {
    result.center = [640,363];
    result.a = [ramp(f,[735,1.032,738,1.165,740,1.302,743,1.51,747,1.672,752,1.788]),
                ramp(f,[735,.053,736,.089,738,.221,740,.414,741,.474,742,.544,744,.635,747,.688,752,.564])];
  }
  return result;
}

export function shotAt(tour, frame) {
  let active = tour.cuts[0][1];
  for (const [start, key] of tour.cuts) {
    if (frame < start) break;
    active = key;
  }
  return active;
}

function look(eye, target, lens, key) {
  const rotation = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().lookAt(eye, target, up));
  return {eye, rotation, lens, key, shift:[0,0], distance:eye.distanceTo(target)};
}

export function view(tour, name) {
  const def = tour.views[name];
  return look(vector(def.eye), vector(def.target), def.lens, name);
}

export function sample(tour, frame, key = shotAt(tour, frame)) {
  const {poses,start} = tour.tracks[key];
  const idx = clamp(frame - start, 0, poses.length - 1);
  const t = idx % 1, a = poses[Math.floor(idx)], b = poses[Math.ceil(idx)];
  const rotation = new T.Quaternion().fromArray(a, 3).normalize().slerp(new T.Quaternion().fromArray(b, 3).normalize(), t).normalize();
  return {eye:vector(a).lerp(vector(b), t), rotation, lens:lerp(a[7], b[7], t), shift:[0,0], key};
}

export function handover(tour, frame) {
  const pose = sample(tour, frame);
  pose.cinematic = true;
  pose.filmLens = pose.lens;
  pose.frame = frame;
  const e = effects(frame);
  // Move the optical zoom into the projection so a drag keeps its scale even
  // while the shutter and second view disappear. Preserve the full roll.
  const [zoom] = e.second === pose.key ? e.b : e.a;
  if (!e.black) {
    pose.lens *= zoom;
    pose.shift = [(1 - zoom) * (e.center[0] / 640 - 1), (1 - zoom) * (1 - e.center[1] / 360)];
  }
  return pose;
}

export function fly(angle) {
  const target = new T.Vector3(0, 20, 0);
  // Draw inside the St Pancras spire on the north-west arc. Its tip is
  // 77 m high, above the orbit and the start of some preset approaches.
  const radius = 1 - .19 * Math.exp(12 * (Math.cos(angle + .65) - 1));
  return look(new T.Vector3(107 * radius * Math.sin(angle), 57 + 9 * Math.sin(angle * 2),
    -115 * radius * Math.cos(angle)), target, 29, 'auto');
}

export const inside = key => ['office','gallery','void','foyer'].includes(key);
const overRoof = key => key==='roof' || key==='rooftop';
const aerial = key => overRoof(key) || ['auto','sunrise','junction','reverse'].includes(key);

export function framing(pose, aspect, original, clearHeight=pose.clearHeight) {
  const {lens, key, shift} = pose;
  // Open the vertical field on tall screens so the station fascia and the
  // clocktower are visible together with their foreground landmarks.
  const narrow = {tube:.66,walkway:.73,garden:.83,auto:.88,office:.97};
  let denom = original ? ASPECT : clamp(aspect, narrow[key] || 1.14, 2.1);
  if (!original && pose.cinematic) {
    // Match OMP's portrait widening. Limit it at 92° before applying zoom
    // so an already wide shot keeps its lens and pinch remains responsive.
    const widen = Math.max(1, (1.48 / aspect) ** .64);
    const limit = Math.tan(46 * Math.PI / 180) * pose.filmLens * ASPECT / 18;
    denom = ASPECT / Math.min(widen, Math.max(1, limit));
  }
  // Preserve the guided tour's 52° lens at 16:9. Keep both banks of
  // panels in portrait and the far parapet on ultrawide displays.
  let [shiftX, shiftY] = shift;
  if (key === 'rooftop') {
    denom = Math.min(denom, ASPECT, aspect * 1.2);
    // On phones, leave the right-hand zoom controls clear of the panels.
    shiftX -= .09 * clamp((.88 - aspect) * 4, 0, 1);
  }
  if (key === 'entrance' && !original && clearHeight) {
    // At the saved lens, the parapet and threshold project 0.23 and 0.21
    // frame widths above and below the optical axis. Allow 9% sky above
    // the towers and 3% pavement between the doors and the scene selector.
    const roof = .23, doors = .21, sky = .09, pavement = .03;
    const fit = (clearHeight - sky - pavement) / (roof + doors);
    denom = Math.min(fit, 2.06 * aspect, Math.max(1.33, aspect));
    shiftY += 1 - 2 * (sky + roof * fit);
  }
  return [2 * Math.atan(18 / lens / denom) * 180 / Math.PI,shiftX,shiftY];
}

export function setCamera(camera, pose, aspect, original) {
  const {eye, rotation, key} = pose;
  camera.position.copy(eye);
  camera.quaternion.copy(rotation);
  const [fov,shiftX,shiftY]=framing(pose,aspect,original);
  camera.fov = fov;
  camera.aspect = aspect;
  camera.near = inside(key) || pose.room>0 ? .04 : aerial(key) ? (eye.y > 60 ? 2.8 : .6) : .13;
  // The nearest roof along this telephoto pass is over 190 m away.
  // Resolve the shallow window reveals in the distance. On takeover the
  // visitor can turn towards much closer objects, so keep the normal range.
  if (original && key === 'reverse') camera.near = 120;
  camera.far = 11200;
  camera.updateProjectionMatrix();
  if (shiftX || shiftY) {
    camera.projectionMatrix.elements[8] -= shiftX;
    camera.projectionMatrix.elements[9] -= shiftY;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  }
  camera.updateMatrixWorld(true);
}

// The film can stop centimetres away from a guardrail. A full exterior orbit
// would throw such a camera through a wall. Use the surveyed clearance at
// that position for a local pivot, with optical zoom in confined spaces.
export class Orbit {
  constructor(pose, clearance = 1) {
    this.pose = {...pose, eye:pose.eye.clone(), rotation:pose.rotation.clone()};
    this.origin = pose.eye.clone();
    this.baseLens = pose.lens;
    this.panOffset = new T.Vector3();
    this.far = !pose.transit && aerial(pose.key);
    this.range = pose.transit ? 0 : this.far ? 120 : clamp(clearance, .045, 8);
    this.radius = this.far ? (pose.key === 'roof' ? 29 : pose.distance || pose.eye.length() - 9)
                          : this.range * .39;
    this.forward = front.clone().applyQuaternion(pose.rotation);
    this.target = this.origin.clone().addScaledVector(this.forward, this.radius);
    this.baseTarget = this.target.clone();
    this.first = pose.rotation.clone();
    this.yaw = 0;
    this.pitch = 0;
    this.altitude = Math.asin(clamp(this.forward.y, -1, 1));
  }

  update() {
    const p = this.pose;
    const q = new T.Quaternion().setFromAxisAngle(up, this.yaw);
    const right = new T.Vector3().crossVectors(this.forward, up).normalize();
    if (right.lengthSq() < .01) right.copy(axis);
    q.multiply(new T.Quaternion().setFromAxisAngle(right, this.pitch));
    p.rotation.copy(q).multiply(this.first).normalize();
    const offset = front.clone().applyQuaternion(p.rotation).multiplyScalar(-this.radius);
    p.eye.copy(this.target).add(offset).add(this.panOffset);
    if (!this.far) {
      const delta = p.eye.clone().sub(this.origin);
      delta.y = clamp(delta.y, -Math.min(.43, this.range * .38), Math.min(.55, this.range * .38));
      p.eye.copy(this.origin).add(delta.clampLength(0, this.range));
    } else {
      p.eye.y = Math.max(Math.min(49,this.origin.y),p.eye.y);
    }
    return p;
  }

  rotate(dx, dy) {
    this.yaw -= dx;
    const limit = Math.PI * .485;
    const max = this.far ? -.035 : limit;
    this.pitch = clamp(this.pitch - dy, Math.min(0,-limit-this.altitude), Math.max(0,max-this.altitude));
    return this.update();
  }

  pan(dx, dy) {
    const factor = this.far ? this.radius * 1.45 : Math.max(.5, this.range * 2.6);
    this.panOffset.add(new T.Vector3(-dx, dy, 0).applyQuaternion(this.pose.rotation).multiplyScalar(factor));
    this.panOffset.clampLength(0, this.far ? 48 : this.range * .55);
    return this.update();
  }

  zoom(amount) {
    if (this.far && !overRoof(this.pose.key)) {
      this.radius = clamp(this.radius * Math.exp(amount), 72, 470);
    } else {
      this.pose.lens = clamp(this.pose.lens * Math.exp(-amount), Math.min(10.2, this.baseLens), Math.max(this.baseLens, 63));
    }
    return this.update();
  }

  north() {
    this.yaw = Math.atan2(this.forward.x, -this.forward.z) - NORTH;
    return this.update();
  }
}
