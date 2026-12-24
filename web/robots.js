import * as T from 'three'
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'

export const colors=['#06c5b4','#ff4137','#ffaf0b','#9652ed','#378eff','#fe638c','#9bdb2e','#ff7427']
export const colorOf=i=>colors[i]||'#'+new T.Color().setHSL((i*.618)%1,.85,.5,T.SRGBColorSpace).getHexString()
const dark='#162238',steel='#34435a',white='#fff7d7',rubber='#151e2e'

// Bake the small plates, hinges and lights together, retaining movable joints.
function part(parent,draw) {
  const pieces=[],bright=[]
  function piece(geom,color,x,y,z,rx=0,ry=0,rz=0,lit=false) {
    let g=geom.index?geom.toNonIndexed():geom
    g.deleteAttribute('uv')
    g.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x,y,z)
    const c=new T.Color(color),attr=new T.Float32BufferAttribute(new Float32Array(g.attributes.position.count*3),3)
    for(let i=0;i<attr.count;i++)attr.setXYZ(i,c.r,c.g,c.b)
    g.setAttribute('color',attr)
    ;(lit?bright:pieces).push(g)
  }
  const box=(w,h,d,r,...args)=>piece(r?new RoundedBoxGeometry(w,h,d,1,r):new T.BoxGeometry(w,h,d),...args)
  const wheel=(r,d,...args)=>piece(new T.CylinderGeometry(r,r,d,10),...args)
  draw(box,wheel)
  const group=new T.Group()
  for(const [i,list] of [pieces,bright].entries()){
    if(!list.length)continue
    const geom=mergeGeometries(list)
    const mesh=new T.Mesh(geom,i?new T.MeshBasicMaterial({vertexColors:true}):new T.MeshStandardMaterial({vertexColors:true,roughness:.62,metalness:.12}))
    mesh.castShadow=!i;mesh.receiveShadow=!i
    group.add(mesh)
    list.forEach(g=>g.dispose())
  }
  parent.add(group)
  return group
}

export function makeRobot(index) {
  const color=colorOf(index),eye=index%2?'#fff5a0':'#bfffff',root=new T.Group(),legs=[]
  const chassis=part(root,(box,wheel)=>{
    box(.53,.16,.46,.04,dark,0,.24,0)
    wheel(.185,.09,steel,0,.34,0)
    for(const s of [-1,1]){
      if(index%2)continue
      box(.18,.245,.66,.08,rubber,s*.255,.13,0)
      box(.2,.09,.56,.03,color,s*.255,.249,0)
      for(const z of [-.18,0,.18]){
        wheel(.087,.03,steel,s*.348,.12,z,0,0,Math.PI/2)
        wheel(.04,.036,dark,s*.35,.12,z,0,0,Math.PI/2)
      }
      for(let j=-3;j<=3;j++)box(.19,.04,.04,0,steel,.255*s,.023,j*.082)
      for(const f of [-1,1])for(let j=-1;j<=1;j++)box(.186,.029,.035,0,steel,s*.255,.13+.061*j,.323*f)
    }
  })
  if(index%2)for(const s of [-1,1])for(const f of [-1,1]){
    const leg=part(root,(box,wheel)=>{
      box(.245,.105,.125,.02,steel,s*.09,0,0,0,0,s*.43)
      box(.126,.277,.15,.028,color,s*.223,-.053,0,0,0,s*.48)
      box(.138,.092,.176,.016,dark,s*.278,-.175,.012)
      wheel(.052,.17,steel,s*.16,.047,0,Math.PI/2)
    })
    leg.position.set(.131*s,.23,.21*f)
    legs.push(leg)
  }
  const head=part(root,(box,wheel)=>{
    box(.56,.35,.46,.069,color,0,0,0)
    box(.51,.24,.122,.05,dark,0,.007,.2)
    box(.43,.169,.042,.025,'#0c1523',0,.013,.25)
    if(index%3===1){
      wheel(.106,.08,steel,0,.02,.269,Math.PI/2)
      wheel(.076,.09,'#ff8000',0,.02,.272,Math.PI/2)
      wheel(.046,.1,eye,0,.02,.274,Math.PI/2,0,0,true)
    }else{
      for(const s of [-1,1])box(.075,.091,.024,.01,eye,.102*s,.018,.278,0,0,s*.14,true)
    }
    box(.32,.082,.067,.018,dark,0,-.072,-.23)
    box(.204,.03,.016,0,eye,0,-.07,-.265,0,0,0,true)
    for(const s of [-1,1]){
      box(.038,.012,.38,0,white,s*.046,.176,0)
      box(.038,.24,.01,0,white,s*.046,0,-.231)
      wheel(.118,.079,dark,s*.277,-.013,0,0,0,Math.PI/2)
      wheel(.079,.089,color,s*.28,-.013,0,0,0,Math.PI/2)
      if(index%4!==2||s===1){
        box(.018,.205,.02,0,steel,s*.18,.232,-.14,0,0,-s*.26)
        box(.039,.05,.04,.008,eye,s*.207,.335,-.14,0,0,-s*.26,true)
      }
      box(.102,.13,.147,.019,steel,s*.3,-.109,.088)
    }
    box(.118,.125,.21,.024,color,-.342,-.123,.144)
    if(index%4===2)box(.54,.068,.2,.016,color,0,.158,.145)
  })
  head.position.y=.52
  const gun=part(head,(box,wheel)=>{
    box(.153,.156,.235,.025,color,0,0,0)
    wheel(.072,.22,steel,0,0,.149,Math.PI/2)
    wheel(.087,.084,rubber,0,0,.236,Math.PI/2)
    wheel(.051,.009,eye,0,0,.281,Math.PI/2,0,0,true)
    for(const z of [-.076,-.022,.032])box(.01,.062,.026,0,eye,.078,0,z,0,0,0,true)
  })
  gun.position.set(.335,-.078,.14)
  const shadow=new T.Mesh(new T.CircleGeometry(.51,24),new T.MeshBasicMaterial({color:0x1b2533,transparent:true,opacity:.21,depthWrite:false}))
  shadow.rotation.x=-Math.PI/2;shadow.position.y=.014;root.add(shadow)
  return {root,gun,head,chassis,animate(t,moving,shot,weapon){
    head.position.y=.52+.012*Math.sin(t*4+index)+moving*.018*Math.sin(t*14)
    gun.position.z=.14-shot*.087
    gun.scale.z=weapon?1:.56
    legs.forEach((leg,j)=>leg.position.y=.23+moving*.076*Math.max(0,Math.sin(t*14+(j%3?Math.PI:0))))
  }}
}
