// Run against the full detail meshes that the viewer decodes, including
// pieces that would normally be culled at the current camera distance.
async ({world,T,Flight,view}) => {
  world.requestTier(3);
  await Promise.all(world.packages.values());
  world.updateTier();
  for (const part of ['fittings','roofs','fine']) {
    if (!world.active.has(part)) throw Error('Missing detail packet '+part);
  }

  // Group neighbouring segments by bounding box so each of the millions
  // of triangles is read once. Test both sides even for back-culled glass.
  const a=new T.Vector3(), b=new T.Vector3(), c=new T.Vector3();
  const tri=new T.Box3(), hit=new T.Vector3();
  function tree(path, hits) {
    const box=new T.Box3().setFromPoints(path.map(p=>p.eye)).expandByScalar(.00001);
    if (path.length===2) {
      const [p,q]=path.map(stop=>stop.eye);
      const ray=new T.Ray(p,q.clone().sub(p).normalize());
      const length=p.distanceTo(q);
      return {box, ray, length, hits};
    }
    const mid=Math.floor(path.length/2);
    return {box, left:tree(path.slice(0,mid+1),hits), right:tree(path.slice(mid),hits)};
  }
  function check(node, entry) {
    if (!node.box.intersectsBox(tri)) return;
    if (node.ray) {
      if (node.ray.intersectTriangle(a,b,c,false,hit) && hit.distanceTo(node.ray.origin)<=node.length+.00001)
        node.hits.push({point:hit.clone(), entry});
    } else {
      check(node.left,entry);
      check(node.right,entry);
    }
  }

  const keys=Object.keys(world.tour.views);
  const routes=[];
  for (const from of keys) for (const to of keys) {
    if (from===to) continue;
    const start=view(world.tour,from), end=view(world.tour,to);
    const flight=new Flight(world.tour,start,end);
    const reverse=new Flight(world.tour,end,start);
    const label=from+' to '+to;
    for (let i=0; i<=120; i++) {
      const p=flight.sample(i/120,16/9,.83), q=reverse.sample(1-i/120,16/9,.83);
      if (!(p.eye.distanceTo(q.eye)<.0001 && p.rotation.angleTo(q.rotation)<.0001 && p.lens>0))
        throw Error(label+' diverged at sample '+i);
    }
    const hits=[];
    routes.push({label,from,to,hits,root:tree(flight.path,hits)});
  }

  function near(node,box) {
    return node.box.intersectsBox(box) && (node.ray || near(node.left,box) || near(node.right,box));
  }
  function testMesh(entry, transform) {
    const box=entry.box.clone().applyMatrix4(transform);
    const candidates=routes.filter(r=>near(r.root,box));
    if (!candidates.length) return;
    const {index,attributes}=entry.mesh.geometry;
    for (let i=0; i<index.count; i+=3) {
      a.fromBufferAttribute(attributes.position,index.array[i]);
      b.fromBufferAttribute(attributes.position,index.array[i+1]);
      c.fromBufferAttribute(attributes.position,index.array[i+2]);
      if (entry.paths) {
        a.applyMatrix4(transform);
        b.applyMatrix4(transform);
        c.applyMatrix4(transform);
      }
      tri.min.copy(a).min(b).min(c);
      tri.max.copy(a).max(b).max(c);
      for (const r of candidates) check(r.root,entry);
    }
  }

  // Match the saved-view street activity and include both plant detail
  // levels. The film-only foyer and void replace the ground-floor model.
  world.render({film:false,frame:590,pose:view(world.tour,'entrance'),time:0});
  const matrix=new T.Matrix4();
  for (const entry of world.entries) {
    if (['grid','void','foyer','early'].includes(entry.group)) continue;
    if (!entry.paths) testMesh(entry,matrix.identity());
    else {
      const transforms=entry.identity || entry.mesh.instanceMatrix.array;
      for (let i=0;i<entry.paths.length;i++) testMesh(entry,matrix.fromArray(transforms,16*i));
    }
  }

  let panes=0;
  for (const {from,to,hits,label} of routes) {
    const outside=from==='office' ? to : from;
    const office=from==='office' || to==='office';
    const south=outside==='garden';
    const x=south ? 0 : outside==='entrance' ? 17.62 : -17.62;
    const glass=new T.Vector3(x,6.94,south ? 41.29 : -13.16);
    for (const {point,entry} of hits) {
      if (!office || point.distanceTo(glass)>.035 || !entry.glass)
        throw Error(label+' crossed '+entry.group+' at '+point.toArray());
    }
    if (office) {
      const axis=south ? 'z' : 'x';
      const depths=hits.map(h=>h.point[axis]-glass[axis]);
      if (!depths.some(d=>d<-.006) || !depths.some(d=>d>.006))
        throw Error(label+' missed a face of the office window');
      panes++;
    }
  }
  return {pairs:routes.length, panes};
}
