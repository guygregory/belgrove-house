// Finishes are supplied by the native Blender scene. Each row has three
// texels: linear tint and roughness, response, then tile parameters and index.
import * as T from './vendor/three.module.min.js';

function kind(n, m) {
  if (n.startsWith('Film facade ')) return 10;
  if (n === 'Belgrove | north light box') return 5;
  if (n === 'West | travelling cyan light') return 4;
  if (m.alpha > 0) return 6;
  if (/Leaf\d|Foliage|Flower|Tree |Cannop|Canopy \d|autumn|leaves|London plane|Petal|Needle/i.test(n)) return 1;
  if (n === 'Barlow lower pane' || n === 'GNH | Clerestory') return 2;
  if (/glass|^CityPane|window pane|\| Panes|mirror|^Loft glass|^HeritagePane|\| Curtain|dark glazing/i.test(n)) return 2;
  if (/Asphalt|paving|Walk$|Granite|^Tarmac|^Road|^Paving|^Kerb|^Joint$|^Curb/.test(n)) return 3;
  if (/^Roundel|^Blue$|^Enamel|^Clock$|^Arrow|^Exit|^Sign/.test(n)) return 8;
  return 0;
}

// Keep the existing lighting response separate from the pane flag. For
// example, coated windows retain their original metalness and roughness.
// The non-standard names below come from the landmark meshes in the film.
export const PANE = 16;
const TERRACE = 32;
function windowGlass(name, style) {
  if (style === 6) return true;
  if (style === 2) return name !== 'Commute glass' && name !== 'Mirror';
  return /^(Bloomsbury \| deep lights|Court \| dusk \d|Cubitt \| Sheen|Loggia \| warm reflection|Midland \| leaded window|Roof \| grey glazing|Standard \| reflected \d|Thames \| blue envelope)$/.test(name);
}

// The distant London tiles contain six bays by four floors. Their albedo
// is sampled directly, so the unused colour mean can hold the half-width,
// half-height and sash layout from the Blender elevation generator.
const openings = [
  [.218,.295,0],[.226,.287,0],[.237,.310,0],[.260,.329,0],
  [.275,.317,0],[.340,.328,0],[.449,.404,1],[.468,.415,1]
];

export function palette(materials, tiles) {
  const data = new Float32Array(materials.length * 12);
  materials.forEach((m, i) => {
    const texture = tiles.names.indexOf(m.texture);
    const style = kind(m.name, m);
    const opening = style === 10 && openings[m.name.slice('Film facade '.length)];
    const pane = opening || windowGlass(m.name, style);
    const finish = style | (pane ? PANE : 0)
                         | (pane && m.name.startsWith('Promenade |') ? TERRACE : 0);
    const pattern = opening || tiles.averages[texture];
    data.set([...m.color, m.rough, m.metal, m.emit, m.alpha, finish,
              ...(pattern || [1,1,1]), texture], i * 12);
  });
  const texture = new T.DataTexture(data, 3, materials.length, T.RGBAFormat, T.FloatType);
  texture.needsUpdate = true;
  return texture;
}

export const common = `
uniform sampler2D skyDay, skyEvening, probe;
uniform vec3 sunshine;
uniform vec4 warmSun;
uniform vec2 warmSky;
uniform float wet, gold, dawn, interior, grade, hour;
uniform int quality;
const float PI2 = 6.28318530718;
vec2 sphereUV(vec3 r) {
  return vec2(atan(r.z, r.x)/PI2+.5, acos(clamp(r.y,-1.,1.))/(PI2*.5));
}
vec3 skyAt(vec3 r, vec3 direction, float warmth, float sunrise) {
  vec2 uv = sphereUV(r);
  float alt = clamp(2.*uv.y,.002,.998);
  float angle = atan(direction.z, direction.x)/PI2+.5;
  vec3 c = texture2D(skyDay, vec2(uv.x+.594-angle,alt)).rgb;
  vec3 evening = texture2D(skyEvening,vec2(uv.x+.591-angle,alt)).rgb;
  float s = max(dot(r,direction), 0.);
  vec3 light = mix(vec3(.77,.87,.94), vec3(1.,.83,.61),warmth);
  c = mix(c, mix(evening, c*vec3(1.07,.93,.79),.32),warmth);
  c = mix(light, c, smoothstep(-.13,.22,r.y));
  c = mix(c, vec3(.45,.53,.62) * (.76 + c*.36), wet);
  c += (1.-wet) * (pow(s,27.)*.085 + pow(s,350.)*.33 + pow(s,3000.)*.9) * mix(vec3(1.,.99,.87),vec3(1.,.76,.40), warmth);
  c = mix(c, c*vec3(.86,.86,.79),sunrise*.7);
  c = mix(c, vec3(.24,.53,.69)*.78 + vec3(.22,.13,.08)*c, (1.-warmth)*(1.-wet)*.57);
  c = mix(c,vec3(1.0,1.,.88),interior*.79);
  return c;
}
vec3 atmosphere(vec3 r) {
  // Keep both cloud maps stationary while fading the sky and its reflections.
  bool fading=warmSun.w>0.;
  vec3 sky=skyAt(r,sunshine,fading ? 0. : gold,fading ? 0. : dawn);
  if(fading) sky=mix(sky,skyAt(r,warmSun.xyz,warmSky.x,warmSky.y),warmSun.w);
  return sky;
}
vec3 environment(vec3 p, vec3 ray) {
  vec3 reflected = atmosphere(ray);
  vec3 localRay = normalize(ray*114. + (p-vec3(0.,18.,0.))*vec3(1.,1.,.86));
  vec4 city = texture2D(probe, sphereUV(localRay));
  vec3 colour = city.rgb*mix(vec3(.94,.98,1.),vec3(1.18,.93,.70),gold);
  return mix(reflected,colour*(1.-.27*wet), city.a*.94);
}
`;

export const skyVertex = `
varying vec3 ray;
void main() {
  ray = position;
  vec4 clip = projectionMatrix * modelViewMatrix * vec4(position,1.);
  gl_Position = clip.xyww;
}
`;
export const skyFragment = common + `
varying vec3 ray;
void main() {
  vec3 r=normalize(ray);
  vec3 c=atmosphere(r);
  c=mix(c,vec3(.43,.48,.55),smoothstep(.0,.16,-r.y));
  gl_FragColor=vec4(c,1.);
}
`;

export const buildingVertex = `
attribute vec2 oct;
attribute float surface;
attribute vec2 texCoord;
uniform sampler2D finishes;
uniform float uvUnit;
uniform mat4 shadeMatrix;
varying vec3 point, N, shadowPos;
varying vec2 vTile;
varying float ambient;
flat varying vec4 tint, response, pattern;
vec3 unpackDirection(vec2 p) {
  vec3 n = vec3(p,1.-abs(p.x)-abs(p.y));
  vec2 signs = vec2(p.x < 0. ? -1. : 1.,p.y < 0. ? -1. : 1.);
  if(n.z<0.) n.xy=(1.-abs(n.yx))*signs;
  return normalize(n);
}
void main() {
  int id=int(mod(surface,1024.));
  ambient = floor(surface/1024.)/31.;
  tint = texelFetch(finishes,ivec2(0,id),0);
  response = texelFetch(finishes,ivec2(1,id),0);
  pattern = texelFetch(finishes,ivec2(2,id),0);
  vec4 world=vec4(position,1.);
  vec3 norm=unpackDirection(oct);
  #ifdef USE_INSTANCING
    world=instanceMatrix*world;
    norm=mat3(instanceMatrix)*norm;
  #endif
  N=normalize(norm);
  point=world.xyz;
  shadowPos=(shadeMatrix*world).xyz*.5+.5;
  vTile=texCoord*uvUnit;
  gl_Position=projectionMatrix*viewMatrix*world;
}
`;

export const buildingFragment = common + `
precision highp sampler2DArray;
uniform highp sampler2DArray albedo, relief;
uniform sampler2D shade, artwork, warmShade;
uniform mat4 warmMatrix;
uniform float warmStep;
uniform float shadowStep, gridReveal;
uniform bool hasNormals;
uniform highp sampler3D irradiance;
uniform vec3 fieldMin, fieldInv;
uniform int zone;
varying vec3 point, N, shadowPos;
varying vec2 vTile;
varying float ambient;
flat varying vec4 tint, response, pattern;

float visibility(float direct, vec3 c, sampler2D map, float texel) {
  if(direct<=0. || wet>.995) return 0.;
  float falloff = max(abs(c.x-.5),abs(c.y-.5));
  if(texel==0. || falloff>.5 || c.z<=.0 || c.z>=1.) return .88;
  float z=c.z-(.000053+texel*.54*(1.-direct)/max(.25,direct));
  float light;
  if(quality<1) {
    light=step(z,texture2D(map,c.xy).r);
  } else {
    vec2 st=c.xy/texel-.5;
    vec2 origin=(floor(st)+.5)*texel;
    vec2 f=fract(st);
    vec2 d=vec2(texel,0.);
    float s1=step(z,texture2D(map,origin).r);
    float s2=step(z,texture2D(map,origin+d.xy).r);
    float s3=step(z,texture2D(map,origin+d.yx).r);
    float s4=step(z,texture2D(map,origin+d.xx).r);
    light=mix(mix(s1,s2,f.x),mix(s3,s4,f.x),f.y);
  }
  return mix(light,.88,smoothstep(.43,.5,falloff));
}
vec3 bump(vec3 n,vec3 dp1,vec3 dp2,vec2 uv1,vec2 uv2,vec2 offset) {
  vec3 a=cross(dp2,n), b=cross(n,dp1);
  vec3 tangent=a*uv1.x+b*uv2.x;
  vec3 bitangent=a*uv1.y+b*uv2.y;
  float scale=inversesqrt(max(max(dot(tangent,tangent),dot(bitangent,bitangent)),1e-10));
  return normalize(n+scale*(offset.x*tangent+offset.y*bitangent));
}

// The two terrace elevations have continuous glass meshes spanning many
// bays. Anchor the panel changes at their actual mullions and spandrels.
vec2 terraceBay(vec3 p, vec3 normal) {
  float bay=abs(normal.x)<.5 ? (abs(p.x)-12.12)*(3./3.91) :
            p.z<0. ? (-p.z-4.14)*(18./28.67) : (p.z-13.25)*(15./25.05);
  return vec2(bay,(p.y-18.7)/3.5);
}

// OMP's world-anchored panel tilt and gentle bow. The reflection changes
// with viewing angle but the imperfections stay put on the building.
vec3 paneRay(vec3 ray, vec3 p, vec3 normal, bool terrace, float detail) {
  vec2 uv=abs(normal.y)>.75 ? p.xz : vec2(p.x+p.z,p.y);
  vec2 grid=terrace ? terraceBay(p,normal) : uv/vec2(1.55,2.1);
  float seed=fract(sin(dot(floor(grid),vec2(12.32,61.86)))*928.32);
  // Ease out the offset at a nominal bay edge where no frame hides it.
  vec2 edge=abs(fract(grid)-.5);
  float weight=terrace ? 1. : 1.-smoothstep(.35,.5,max(edge.x,edge.y));
  vec2 bow=vec2(.004*cos(uv.x*3.),.007*sin(uv.y*3.)+.014*(seed-.5)*weight);
  ray.xy+=bow*detail;
  return normalize(ray);
}

// Clip to the individual lights in the tiled elevations, excluding frames.
float mappedPane(vec2 uv, vec3 opening) {
  vec2 p=fract(uv*vec2(6.,4.))-vec2(.5,.493);
  vec2 inset=opening.xy-abs(p);
  float bar=abs(p.y-mix(.006,.210,opening.z))-.01;
  if(opening.z<.5) bar=min(bar,abs(p.x)-.009);
  return smoothstep(0.,.035,min(bar,min(inset.x,inset.y)));
}

void main() {
  float metal=response.r, emission=response.g, alpha=response.b;
  int finish=int(response.w);
  int style=finish & 15;
  vec3 toward=cameraPosition-point;
  float distanceToEye=length(toward);
  vec3 V=toward/max(distanceToEye,.0001);
  vec3 n=normalize(N);
  if(!gl_FrontFacing) n=-n;
  vec3 base=tint.rgb;
  float rough=tint.w;
  float tile=pattern.w;
  float ao=ambient;
  float opacity=1.;
  bool foliage = style==1;
  if(style==4){
    float show=clamp((-point.z-gridReveal)/4.42,0.,1.);
    if(show<.002)discard;
    gl_FragColor=vec4(.48,.94,1.,show);
    return;
  }
  if(style==5){
    if(!gl_FrontFacing || interior>.5)discard;
    vec4 s=texture2D(artwork, vTile);
    if(s.a<.5) discard;
    // The physical sign is matte enamel. Decode the supplied sRGB artwork
    // as diffuse reflectance and shade it with the rest of the façade.
    base=mix(s.rgb/12.92,pow((s.rgb+.055)/1.055,vec3(2.4)),step(vec3(.04045),s.rgb));
  }
  if(tile >= 0.) {
    vec3 tex=texture(albedo, vec3(vTile,tile)).rgb;
    if(style==10) base=tex*tex;
    else {
      vec3 variation=clamp(tex/max(pattern.rgb,vec3(.04)),.16,1.83);
      base*=mix(vec3(1.),variation*variation,.74-.37*interior);
      if(hasNormals && distanceToEye<87. && tile<13.) {
        vec3 b=texture(relief,vec3(vTile,tile)).rgb;
        float weight=.46*(1.-smoothstep(48.,87.,distanceToEye));
        n=bump(n,dFdx(point),dFdy(point),dFdx(vTile),dFdy(vTile),(b.rg*2.-1.)*weight);
        rough=mix(rough,b.b,.25);
      }
    }
  }
  float outside=max(smoothstep(15.0,17.75,abs(point.x)),max(smoothstep(37.7,39.5,-point.z),smoothstep(41.3,43.1,point.z)));
  outside=max(outside, smoothstep(42.,45.,point.y));
  float inside=1.-outside;
  float opening=min(min(17.6-abs(point.x),point.z+39.3),43.2-point.z);
  float boundary=exp(-max(0.,opening)*.28);
  float interiorLight=mix(1., .31+.69*boundary, inside*.91);
  if(point.y>18. && point.y<25.5 && point.x < -12.2) interiorLight=max(.92,interiorLight);
  if(point.y>22.8 && point.z>8.)interiorLight=max(.95,interiorLight);
  if(point.y>24.5 && point.x< -16.5)interiorLight=max(.94,interiorLight);
  if(point.y>4.6 && point.y<9.4 && abs(point.z)<38. && abs(point.x)<16.)
    interiorLight*=.91;
  vec3 R=reflect(-V,n);
  float windows=0.;
  if((finish & ${PANE})!=0) {
    // Retire the distortion once a bay is only a couple of pixels wide.
    float footprint=max(max(fwidth(point.x),fwidth(point.z)),fwidth(point.y));
    float detail=1.-smoothstep(.22,.88,footprint);
    if(style==10) windows=detail*mappedPane(vTile,pattern.rgb);
    if(detail>0. && (style!=10 || windows>0.))
      R=paneRay(R,point,n,(finish & ${TERRACE})!=0,detail);
  }
  float NoV=clamp(dot(V,n),.0,1.);
  float fresnel=pow(1.-NoV,4.);
  float NoL=max(dot(n,sunshine),0.);
  float sun=visibility(NoL,shadowPos,shade,shadowStep);
  float openness=.56 + .44 * max(n.y,0.) - .27 * max(-n.y,0.);
  float obstruction=mix(.13,1.,ao*ao);
  if(foliage) {
    openness=.68+.24*abs(n.y);
    NoL=.46+.48*abs(dot(sunshine,n));
    obstruction=max(.70,obstruction);
    base*=mix(.72,1.17,fract(point.y*.62+point.x*.13));
  }
  float weather=mix(1.,.74,wet);
  vec3 ambientColor=mix(vec3(.375,.465,.61),vec3(.34,.391,.49),gold);
  ambientColor=mix(ambientColor,vec3(.49,.59,.67),wet);
  vec3 ambientLight=(.23+openness*.77)*ambientColor*obstruction*interiorLight;
  vec3 lamp=mix(vec3(1.45,1.29,1.04),vec3(1.93,1.17,.52),gold);
  float incidenceSun=NoL*sun;
  float warmLight=0.;
  if(warmSun.w>0.) {
    vec3 c=(warmMatrix*vec4(point,1.)).xyz*.5+.5;
    float d=dot(n,warmSun.xyz);
    warmLight=visibility(d,c,warmShade,warmStep);
    float facing=foliage ? .46+.48*abs(d) : max(d,0.);
    incidenceSun=mix(incidenceSun,facing*warmLight,warmSun.w);
  }
  vec3 directLight=lamp*incidenceSun*(1.-wet);
  vec3 indirect=vec3(.041,.038,.034)*(.41+.59*obstruction);
  vec3 lit=base*(ambientLight*weather+directLight+indirect);
  // The empty lower floors get diffuse daylight through the outer glazing.
  lit+=base*(inside*interior)*vec3(.091,.086,.077)*(.45+boundary)*(.7+.3*n.y);
  if(style==3)lit*=mix(1.,.51,wet);
  if(style==8)lit+=base*.23;
  if(emission>0.)lit+=base*min(emission,2.6)*vec3(1.,.94,.79)*.60;

  // Diffuse daylight is evaluated in the room's volume, independent of
  // triangle size. Probe at a point just inside the illuminated hemisphere.
  vec3 sampleAt=(point+n*.27-fieldMin)*fieldInv;
  vec4 openings=texture(irradiance,clamp(sampleAt,vec3(.0),vec3(1.)));
  float incidence=dot(n,openings.gba*2.-1.);
  float windowFlux=pow(openings.r,3.)*max(.21,1.+1.31*incidence);
  if(interior>0.) {
    float nearWindow=smoothstep(.15,.65,boundary);
    float internal=1.-smoothstep(-.25,1.15,-opening);
    float lower=1.-smoothstep(-2.7,.3,point.y);
    float bounce=mix(.38,.92,ao);
    vec3 skyTint=mix(vec3(1.04,1.025,.89), vec3(1.18,.83,.52),gold);
    vec3 tone=zone==1?vec3(.77,.79,.89):vec3(.8,.74,.95);
    float factor=zone==1?1.25:zone==2?.30:.72;
    float scatter=windowFlux*factor;
    if(zone==3) scatter+=.13*pow(max(.0,1.-length((point-vec3(6.,1.5,18.))/vec3(7.,4.,9.))),2.);
    vec3 indirectRoom=base*((.023+.044*ao)*tone + skyTint*scatter*bounce*2.55);
    indirectRoom*=.70+.30*max(n.y,.0);
    indirectRoom*=1.-lower*.78;
    if(zone==1) indirectRoom+=base*vec3(1.2,1.23,1.02)*nearWindow*(.21+.68*boundary)*bounce;
    if(zone>1) indirectRoom+=base*vec3(1.3,1.04,.84)*nearWindow*(.18+.44*boundary)*bounce;
    if(zone==1) {
      float middle=smoothstep(.06,.36,boundary);
      indirectRoom*=mix(vec3(.56,.52,.47),vec3(1.19,1.26,1.17),middle);
      if(point.z< -36. && point.y>6.4)indirectRoom*=vec3(.33,.32,.32);
    }
    if(zone==2) {
      indirectRoom*=mix(vec3(.50,.42,.63),vec3(1.14,.97,.91),smoothstep(.08,.53,boundary));
    }
    if(zone==3) {
      // Two bright patches of sunlight on the plaster returns. Position in
      // building coordinates keeps the pools of light fixed during a drag.
      vec3 tileA=(point-vec3(-5.25,1.54,18.7))/vec3(.38,1.45,1.83);
      vec3 tileB=(point-vec3(1.05,1.56,15.18))/vec3(1.39,1.57,.46);
      vec3 tileC=(point-vec3(14.35,.52,17.98))/vec3(3.59,2.9,6.42);
      float pool=exp(-dot(tileA,tileA)*1.5)+exp(-dot(tileB,tileB)*1.56)+.5*exp(-dot(tileC,tileC)*.75);
      indirectRoom+=base*vec3(1.66,1.24,.68)*pool*(1.-.88*wet);
      indirectRoom+=base*vec3(.155,.142,.118)*smoothstep(.4,.95,max(abs(n.x),abs(n.z)))*smoothstep(.21,.71,base.r);
    }
    indirectRoom*=weather;
    vec3 portals=lit*2.25+vec3(.23,.20,.12);
    float windowSide=zone==1?smoothstep(34.,40.,-point.z):smoothstep(37.,44.,point.z);
    float windowFace=smoothstep(14.,18.,abs(point.x));
    float portal=max(windowSide,windowFace);
    indirectRoom+=vec3(.88,.72,.47)*incidenceSun*max(.08,portal)*(1.-wet)*.64;
    indirectRoom+=base*emission*.28;
    // Let the eye adapt through the opening as the camera crosses a pane.
    vec3 room=mix(portals,indirectRoom,internal);
    if(zone>1 && point.z<.0)room=portals;
    lit=mix(lit,room,interior);
  } else if (all(greaterThan(sampleAt,vec3(0.))) && all(lessThan(sampleAt,vec3(1.)))) {
    float lightness=clamp(.37+windowFlux*.76,.37,1.2);
    lit=base*(lit/max(base,vec3(.01)) - ambientLight*weather*(1.-lightness));
    lit+=base*vec3(.062,.043,.025)*windowFlux;
  }
  if(gridReveal<43. && point.x< -15.5 && point.x> -18.1 && point.z< -3.2 && point.z> -38.5 && point.y>25.3 && point.y<42.05) {
    float show=clamp((-point.z-gridReveal)/4.42,0.,1.);
    vec2 unit=(vec2(-point.z,point.y)-vec2(3.311,25.477))/vec2(.625,.71425);
    vec2 strut=abs(fract(unit+.5)-.5);
    float halo=exp(-min(strut.x,strut.y)*9.);
    lit+=vec3(.06,.76,1.33)*show*(.165+halo)*exp(-abs(point.x+17.85)*.85);
  }
  if(style==6) {
    // Thin panes. The exterior probe is projected relative to the observer,
    // so the station travels across the reflection as the camera moves.
    vec3 reflected=environment(point,R);
    float strength=clamp(alpha*1.48+.61*fresnel,.11,.78);
    strength*=1.-.76*interior;
    if(interior<.5 && abs(point.x+12.25)<1.4 && point.y>18.1 && point.y<25.8){
      strength=max(.73,strength);
      reflected*=vec3(.34,.57,.60);
    }
    lit=mix(vec3(.019,.065,.085),reflected*reflected,.87);
    lit*=vec3(.68,.91,1.02)*(.78+.22*obstruction);
    // An almost touching sheet of glass must not fill the frame with
    // its reflection for one instant before it passes the near plane.
    if(interior>0. && interior<1.) strength*=smoothstep(.55,4.7,distanceToEye);
    opacity=strength;
  } else if(windows>0.) {
    // Distant windows are painted into the London textures. A faint
    // reflection uses the existing city probe without local parallax.
    // Use an explicit mip here. Adjacent pixels can fall on masonry
    // and skip the texture lookup, leaving implicit gradients undefined.
    vec4 city=textureLod(probe,sphereUV(R),1.);
    vec3 sky=mix(vec3(.51,.65,.77),vec3(.73,.54,.46),gold);
    vec3 reflection=mix(sky,city.rgb,city.a);
    lit=mix(lit,reflection*reflection*(.5-.16*wet)*obstruction,.075*windows);
  } else if(style==2 || metal>.2 || rough<.29 || (style==3 && wet>.05)){
    vec3 reflection=environment(point,R);
    float amount=style==2?.32+.48*fresnel:clamp((.17+.19*fresnel)*metal+(1.-rough)*fresnel*.32,0.,.63);
    if(style==3)amount=max(amount,wet*(.09+.48*fresnel)*max(n.y,0.));
    float polish=1.-smoothstep(0.,.85,rough);
    lit=mix(lit,reflection*reflection*(style==2?.62:.86)*(.47+.53*obstruction),amount*interiorLight);
    float power=mix(9.,175.,polish);
    float specular=pow(max(0.,dot(R,sunshine)),power)*sun;
    if(warmSun.w>0.) specular=mix(specular,pow(max(0.,dot(R,warmSun.xyz)),power)*warmLight,warmSun.w);
    lit+=lamp*specular*polish*.71*(1.-wet);
  }
  // The pavement under the train shed is in the broad shadow of the
  // station. Its curved edge follows the north-west side of the square.
  float portico=(1.-smoothstep(-48.,-14.,point.x))*smoothstep(-170.,-71.,point.z)*(1.-smoothstep(-44.,-31.,point.z));
  lit*=mix(vec3(1.),vec3(.39,.49,.62),portico*.87);
  if(foliage)lit*=vec3(.56,.64,.43);
  if(style==8)lit*=vec3(1.29,1.02,1.);
  vec3 exposed=lit * grade;
  // A soft shoulder retains metal highlights and warm yellow blinds.
  vec3 mapped=(exposed*(1.68*exposed+.27))/(exposed*(1.58*exposed+.8)+.153);
  vec3 c=pow(max(mapped,vec3(0.)),vec3(.48));
  float fog=1.-exp(-distanceToEye*mix(.00031,.00212,wet)*(1.+.25*gold));
  vec3 air=mix(vec3(.74,.82,.88),vec3(.94,.81,.59),gold);
  air=mix(air,vec3(.57,.65,.73),wet);
  // Silhouettes remain darker than the sky beyond the railway.
  air=mix(air,vec3(.40,.42,.40),dawn*.84);
  air=mix(air,vec3(.45,.56,.63),smoothstep(360.,2300.,distanceToEye)*(1.-gold)*(1.-wet)*.64);
  float glow=pow(max(dot(-V,warmSun.w>0. ? warmSun.xyz : sunshine),0.),6.)*gold;
  c=mix(c,air,min(.96,fog+glow*.084));
  c+=vec3(1.,.69,.35)*glow*.08;
  gl_FragColor=vec4(c,opacity);
}
`;

// Camera-space operations use the original edit's 1280 x 720 coordinate system.
export const screenVertex = `
varying vec2 p;
void main() { p=uv; gl_Position=vec4(position.xy,0.,1.); }
`;
export const finishFragment = `
uniform sampler2D a, b, artwork, curve, depth;
uniform mat4 prevClip;
uniform float shutter, colourRow;
uniform vec2 zoomA,zoomB,pivot,pixel;
uniform vec4 title,printArt;
uniform float blend,curtain,cutFrame;
uniform vec3 filterRGB;
uniform bool black;
uniform float filmWeight;
uniform int samples;
varying vec2 p;

vec3 develop(sampler2D image,vec2 lens) {
  vec2 d=(p-pivot)/lens.x;
  if(lens.y<.0005) {
    vec3 c=textureLod(image,p,0.).rgb;
    if(samples>=11) {
      vec2 dx=vec2(pixel.x*.68,0.),dy=vec2(0.,pixel.y*.68);
      vec3 x=textureLod(image,p-dx,0.).rgb,y=textureLod(image,p+dx,0.).rgb;
      vec3 z=textureLod(image,p-dy,0.).rgb,w=textureLod(image,p+dy,0.).rgb;
      float edge=clamp(length(x-y)+length(z-w)-.065,.0,.62);
      c=mix(c,(x+y+z+w)*.25,edge*.61);
      if(filmWeight>0.) {
        vec3 light=textureLod(image,p+dx*4.,0.).rgb+textureLod(image,p-dx*4.,0.).rgb+
                   textureLod(image,p+dy*4.,0.).rgb+textureLod(image,p-dy*4.,0.).rgb;
        c+=max(vec3(.0),light*.25-.78)*.17*filmWeight;
      }
    }
    if (shutter>0.) {
      float z=textureLod(depth,p,0.).r;
      vec4 prev=prevClip*vec4(2.*p-1.,z*2.-1.,1.);
      vec2 stepUV=clamp((prev.xy/max(.002,prev.w)*.5+.5-p)*shutter,vec2(-.068),vec2(.068));
      float stride=length(stepUV/pixel);
      if (stride>1.1) {
        int taps=min(samples/4,int(1.+stride*.41));
        vec3 acc=c;
        for(int i=1;i<=9;i++){
          if(i>taps)break;
          vec2 delta=stepUV*(float(i)/(float(taps)*2.));
          acc+=textureLod(image,p+delta,0.).rgb+textureLod(image,p-delta,0.).rgb;
        }
        c=mix(c,acc/(float(taps)*2.+1.),smoothstep(1.1,4.,stride));
      }
    }
    return c;
  } else {
  vec3 sum=vec3(0.);
  float weight=.00001;
  for(int i=0;i<39;i++) {
    if(i>=samples) break;
    float t=2.*float(i)/float(samples-1)-1.;
    float tap=.665+.335*cos(t*3.14159265);
    sum+=textureLod(image,pivot+d*exp(-t*lens.y*.5),0.).rgb*tap;
    weight+=tap;
  }
  return sum/weight;
  }
}
vec4 ink(vec2 point) {
  vec2 symbol=(point-vec2(title.x,360.))*300./title.y;
  vec2 word=(point-vec2(title.z,360.))*300./60.3;
  vec4 glyph=vec4(0.);
  if(max(abs(symbol.x),abs(symbol.y))<=152.)
    glyph=textureLod(artwork,(symbol+vec2(450.,450.))/vec2(2008.,900.),1.6);
  else if(point.x>=title.w&&word.x>=-6.&&word.x<1019.&&abs(word.y)<=152.)
    glyph=textureLod(artwork,(word+vec2(690.,450.))/vec2(2008.,900.),1.6);
  return glyph;
}
void main() {
  vec3 c=vec3(0.);
  if(!black) {
    if(blend<1.)c=develop(a,zoomA);
    if(blend>0.)c=mix(c,develop(b,zoomB),blend);
    if(filmWeight>0.) {
      vec3 original=c;
      float vig=dot(p-.5,p-.5);
      c=c*filterRGB*(1.-vig*.59);
      c=mix(c,vec3(dot(c,vec3(.21,.71,.08))),.035);
      c+=vec3(.007,.006,.011);
      if(cutFrame>=213. && cutFrame<500.){
        vec3 light=vec3(0.);
        for(int j=0; j<8; ++j){
          float phi=float(j)*2.4;
          vec2 offset=(vec2(cos(phi),sin(phi))*pixel)*(5.+float(j)*3.);
          vec3 q=texture2D(a,p+offset).rgb;
          light+=max(q-.56,vec3(0.));
        }
        c+=light*.084*(1.-step(.02,zoomA.y));
      }
      if(cutFrame>=501. && cutFrame<539.) {
        vec3 halo=vec3(0.);
        for(int j=0; j<12; ++j){
          float phi=float(j)*2.4;
          vec2 offset=vec2(cos(phi),sin(phi))*vec2(.00156,.00278)*(1.2+float(j)*.92);
          vec3 q=textureLod(a,p+offset,0.).rgb;
          halo+=q*smoothstep(.015,.27,min(q.g-q.r,q.b-q.r))*smoothstep(.55,.92,q.b);
        }
        c+=halo*vec3(.021,.026,.028);
      }
      if (colourRow>0.) {
        vec3 t=(32.*c+.5)/33.;
        c=vec3(textureLod(curve,vec2(t.r,colourRow),0.).r,
               textureLod(curve,vec2(t.g,colourRow),0.).g,
               textureLod(curve,vec2(t.b,colourRow),0.).b);
        if(cutFrame<56.) {
          vec2 toSun=(p-vec2(.642,.88))*vec2(1.77,1.);
          c=mix(c,vec3(1.,.90,.61),.26*exp(-dot(toSun,toSun)*6.8));
        }
      }
      if(cutFrame>496. && cutFrame<501.)c*=1.-.65*smoothstep(497.,501.,cutFrame);
      if(cutFrame>=501. && cutFrame<505.)c*=.48+.52*smoothstep(500.,505.,cutFrame);
      c=mix(original,c*curtain,filmWeight);
    }
  }
  if(printArt.x>.0) {
    vec2 point=p*vec2(1280.,720.);
    vec4 k=vec4(0.);
    if(printArt.y>0. && abs(point.y-360.)<134. && abs(point.x-640.)<220.) {
      for(int i=0;i<17;i++) {
        float t=(float(i)-8.)/16.;
        vec4 q=ink(vec2(640.,360.)+(point-vec2(640.,360.))*exp(-printArt.y*t));
        k+=vec4(q.rgb*q.a,q.a)/17.;
      }
      if(k.a>0.)k.rgb/=k.a;
    } else k=ink(point);
    k.rgb+=printArt.z*vec3(.15,.13,.18);
    c=mix(c,clamp(k.rgb,0.,1.),k.a*printArt.x);
  }
  gl_FragColor=vec4(c,1.);
}
`;
