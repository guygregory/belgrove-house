import * as T from './vendor/three.module.min.js';

// World-space streaks use the same wind as the campus viewer. The roof map
// comes from downward intersections on the Blender geometry. A depth test
// also keeps distant rain behind interior walls, pillars and moving buses.
export function rainfall(shelter) {
  const count = 34000;
  const geometry = new T.BufferGeometry();
  const position = new Float32Array(6*count);
  const speed = new Float32Array(2*count);
  let state = 26055;
  const random = () => ((state = Math.imul(1664525,state) + 1013904223 >>> 0)/4294967296);
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < 3; j++) position[i*6+j] = position[i*6+j+3] = random();
    speed[2*i] = .8 + .4 * random();
    speed[2*i+1] = -speed[2*i];
  }
  geometry.setAttribute('position',new T.BufferAttribute(position,3));
  geometry.setAttribute('speed',new T.BufferAttribute(speed,1));
  const uniforms = {shelter:{value:shelter}, seconds:{value:0}, intensity:{value:0}, lengthScale:{value:1}, foreground:{value:false}};
  const object = new T.LineSegments(geometry,new T.ShaderMaterial({
    uniforms, transparent:true, depthWrite:false,
    vertexShader:`
      attribute float speed;
      uniform sampler2D shelter;
      uniform float seconds,lengthScale,intensity;
      uniform bool foreground;
      varying float visibility;
      void main() {
        vec3 motion=vec3(1.25,-7.2,.65)*abs(speed);
        vec3 extent=vec3(52.,32.,52.);
        vec3 offset=mod(position*extent+motion*seconds-cameraPosition,extent)-.5*extent;
        vec3 p=offset+cameraPosition;
        vec2 uv=p.xz/192.+.5;
        float roof=texture2D(shelter,uv).r*85.;
        if(max(abs(uv.x-.5),abs(uv.y-.5))>.5) roof=.0;
        if(abs(p.x)<17.8&&p.z<43.&&p.z>-39.4) roof=max(roof,18.99);
        float dist=length(offset);
        visibility=step(roof+.05,p.y)*smoothstep(1.5,4.,dist)*(1.-smoothstep(13.,26.,dist));
        visibility*=intensity*(speed>.0?.36:.064);
        if(speed<0.) p-=motion*.066*lengthScale;
        gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
        // On the long-lens pass all drops are closer than the nearest roof.
        // Keep their projected size and motion at the front of the depth range.
        if(foreground) gl_Position.z=-gl_Position.w;
      }`,
    fragmentShader:`
      varying float visibility;
      void main() {gl_FragColor=vec4(.84,.93,1.,visibility);}
    `
  }));
  object.frustumCulled = false;
  object.renderOrder = 1;
  object.visible = false;
  return {object, update(time, tier, intensity, near) {
    object.visible = intensity>0;
    if (!object.visible) return;
    uniforms.intensity.value = intensity;
    uniforms.foreground.value = near > 26;
    uniforms.seconds.value = time;
    uniforms.lengthScale.value = [.82,.9,1,1.1][tier];
    geometry.setDrawRange(0, [14000,30000,50000,count*2][tier]);
  }};
}
