import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { Crop, Hand, ImagePlus, Maximize, RotateCw, Scan, ZoomIn, ZoomOut } from 'lucide-react'
import { clamp, cropAperture, cropTransform, maxCropOffset, maxCropZoom } from '../shared/crop'
import type { Project } from '../shared/project'

type CropState = Pick<Project,'fit'|'rotation'|'offsetX'|'offsetY'> & {zoom:number}
type XY = { x:number; y:number }
const equal = (a:CropState,b:CropState)=>Object.keys(a).every(k=>a[k as keyof CropState]===b[k as keyof CropState])

export function SourceCrop({project,onCommit,onBusy,onOpen}:{project:Project;onCommit:(value:CropState)=>void;onBusy:(active:boolean)=>void;onOpen:()=>void}) {
  const {fit,rotation,offsetX,offsetY,zoom=1}=project
  const [draft,setDraft]=useState<CropState>({fit,rotation,offsetX,offsetY,zoom})
  const latest=useRef(draft)
  const committed=useRef(draft)
  const viewport=useRef<HTMLDivElement>(null)
  const contacts=useRef(new Map<number,XY>())
  const frame=cropAperture(project)
  const [natural,setNatural]=useState<{width:number;height:number}>()
  const [grabbing,setGrabbing]=useState(false)
  const [failed,setFailed]=useState(false)
  const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined)
  const toolsId='crop-tip'
  const oldAsset=useRef(project.asset)
  useEffect(()=>{
    const next={fit,rotation,offsetX,offsetY,zoom}
    if (oldAsset.current!==project.asset) {
      if(timer.current) {clearTimeout(timer.current);timer.current=undefined}
      contacts.current.clear(); setGrabbing(false);setNatural(undefined);setFailed(false)
      oldAsset.current=project.asset
    }
    if (!contacts.current.size && !timer.current) {
      latest.current=next;committed.current=next;setDraft(next)
    }
  },[project.asset,fit,rotation,offsetX,offsetY,zoom])
  useEffect(()=>()=>{if(timer.current) clearTimeout(timer.current);refs.current.onBusy(false)},[])
  const refs=useRef({onCommit,onBusy})
  refs.current={onCommit,onBusy}
  function update(next:CropState) {latest.current=next;setDraft(next)}
  function commit(next=latest.current) {
    if(timer.current){clearTimeout(timer.current);timer.current=undefined}
    if (!equal(next,committed.current)) { committed.current=next;refs.current.onCommit(next) }
    refs.current.onBusy(false)
  }
  function delayed(next:CropState) {
    update(next); refs.current.onBusy(true)
    if(timer.current) clearTimeout(timer.current)
    timer.current=setTimeout(()=>commit(),180)
  }
  function clean(next:CropState):CropState {
    const n=natural && (next.rotation%180?{width:natural.height,height:natural.width}:natural)
    const scale=n && cropTransform(next,frame,n).scale
    const limit=(side:number,box:number)=>next.fit==='Fill' && scale
      ? Math.min(maxCropOffset,Math.max(0,side*scale/box-1))
      : Math.min(maxCropOffset,.72+(scale?side*scale/box:1))
    const x=n?limit(n.width,frame.width):maxCropOffset, y=n?limit(n.height,frame.height):maxCropOffset
    return {...next,offsetX:Number(clamp(next.offsetX,-x,x).toFixed(4)),
      offsetY:Number(clamp(next.offsetY,-y,y).toFixed(4))}
  }
  function zoomAt(nextZoom:number, anchor:XY={x:0,y:0}, start=latest.current):CropState {
    const z=Number(clamp(nextZoom,1,maxCropZoom).toFixed(3))
    const ratio=z/start.zoom
    return clean({...start,zoom:z,offsetX:anchor.x+(start.offsetX-anchor.x)*ratio,
      offsetY:anchor.y+(start.offsetY-anchor.y)*ratio})
  }
  useEffect(()=>{
    const el=viewport.current
    if(!el) return
    // Keep ordinary wheel scrolling available outside the crop surface.
    const handler=(event:WheelEvent)=>{
      if(!natural || contacts.current.size) return
      event.preventDefault()
      const rect=el.getBoundingClientRect()
      const scale=event.deltaMode===1?18:event.deltaMode===2?240:1
      delayed(zoomAt(latest.current.zoom*Math.exp(-event.deltaY*scale*.0018),{
        x:2*(event.clientX-rect.left)/rect.width-1,y:2*(event.clientY-rect.top)/rect.height-1
      }))
    }
    el.addEventListener('wheel',handler,{passive:false})
    return ()=>el.removeEventListener('wheel',handler)
  },[natural,frame.width,frame.height])
  const xy=(e:PointerEvent):XY=>({x:e.clientX,y:e.clientY})
  function start(e:PointerEvent<HTMLDivElement>) {
    if((e.pointerType==='mouse'&&e.button!==0)||!natural||contacts.current.size>=2) return
    if(timer.current){clearTimeout(timer.current);timer.current=undefined}
    e.currentTarget.setPointerCapture(e.pointerId)
    contacts.current.set(e.pointerId,xy(e))
    setGrabbing(true);refs.current.onBusy(true)
  }
  function move(e:PointerEvent<HTMLDivElement>) {
    const from=contacts.current.get(e.pointerId)
    if(!from)return
    const to=xy(e), rect=e.currentTarget.getBoundingClientRect()
    const other=[...contacts.current].find(([id])=>id!==e.pointerId)?.[1]
    let next=latest.current
    if (other) {
      const was=Math.hypot(from.x-other.x,from.y-other.y)
      const now=Math.hypot(to.x-other.x,to.y-other.y)
      if(was>3) next=zoomAt(next.zoom*now/was,{
        x:2*((from.x+other.x)/2-rect.left)/rect.width-1,
        y:2*((from.y+other.y)/2-rect.top)/rect.height-1
      },next)
    }
    const divisor=other?1:0.5
    update(clean({...next,offsetX:next.offsetX+(to.x-from.x)/(rect.width*divisor),
      offsetY:next.offsetY+(to.y-from.y)/(rect.height*divisor)}))
    contacts.current.set(e.pointerId,to)
  }
  function end(e:PointerEvent<HTMLDivElement>) {
    if(!contacts.current.delete(e.pointerId))return
    if(!contacts.current.size) {setGrabbing(false);commit()}
  }
  const apply=(next:CropState)=>{update(next);commit(next)}
  const reset=()=>apply({fit:'Fill',rotation:0,offsetX:0,offsetY:0,zoom:1})
  const normal=natural && (draft.rotation%180?{width:natural.height,height:natural.width}:natural)
  const trans=normal && cropTransform(draft,frame,normal)
  const aspect=frame.width/frame.height
  const imageStyle=natural && trans?{width:(100*natural.width*trans.scale/frame.width)+'%',
    height:(100*natural.height*trans.scale/frame.height)+'%',
    left:(50+100*trans.x/frame.width)+'%', top:(50+100*trans.y/frame.height)+'%',
    transform:'translate(-50%, -50%) rotate('+draft.rotation+'deg)'}:undefined

  return <figure className="board crop-board" style={{'--crop-ratio':aspect} as CSSProperties} aria-label="Original photo crop">
    <figcaption><span><Crop size={16} aria-hidden="true"/> Crop photo</span><small>Original</small></figcaption>
    <div className="board-well crop-well">
      <div ref={viewport} className="crop-window" data-grabbing={grabbing} style={{aspectRatio:aspect}}
        aria-label="Photo crop. Drag to pan. Arrow keys pan, plus and minus zoom." aria-describedby={toolsId}
        tabIndex={0} onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
        onKeyDown={e=>{
          const step=e.shiftKey ? .14 : .05
          const delta:Record<string,XY>={ArrowUp:{x:0,y:-step},ArrowDown:{x:0,y:step},ArrowLeft:{x:-step,y:0},ArrowRight:{x:step,y:0}}
          if(delta[e.key]){e.preventDefault();const v=latest.current;delayed(clean({...v,offsetX:v.offsetX+delta[e.key].x,offsetY:v.offsetY+delta[e.key].y}))}
          else if(['+','=','-'].includes(e.key)){e.preventDefault();delayed(zoomAt(latest.current.zoom*(e.key==='-'?1/1.12:1.12)))}
        }}>
        {!failed && <img key={project.asset} className="crop-photo" alt="Original photo, without print settings" src={'/v1/assets/'+project.asset}
          draggable={false} onDragStart={e=>e.preventDefault()} onLoad={e=>setNatural({width:e.currentTarget.naturalWidth,height:e.currentTarget.naturalHeight})}
          onError={()=>setFailed(true)} style={imageStyle} />}
        {failed && <button type="button" className="button ghost crop-empty" onClick={onOpen}><ImagePlus size={17}/> Open image</button>}
        <div className="crop-guides" aria-hidden="true"><i/><i/><i/><i/></div>
      </div>
    </div>
    <div className="crop-controls">
      <div className="crop-zoom">
        <button type="button" className="icon-button" title="Zoom out" aria-label="Zoom out" disabled={draft.zoom<=1} onClick={()=>apply(zoomAt(latest.current.zoom/1.18))}><ZoomOut size={16}/></button>
        <input type="range" min={1} max={maxCropZoom} step={.01} value={draft.zoom}
          aria-label="Crop zoom" aria-valuetext={Math.round(draft.zoom*100)+'%'} onChange={e=>delayed(zoomAt(Number(e.target.value)))}/>
        <output>{Math.round(draft.zoom*100)}%</output>
        <button type="button" className="icon-button" title="Zoom in" aria-label="Zoom in" disabled={draft.zoom>=maxCropZoom} onClick={()=>apply(zoomAt(latest.current.zoom*1.18))}><ZoomIn size={16}/></button>
      </div>
      <div className="crop-modes">
        <button type="button" title="Fill the crop" aria-pressed={draft.fit==='Fill'} onClick={()=>apply({...latest.current,fit:'Fill',offsetX:0,offsetY:0,zoom:1})}><Maximize size={15}/> Fill</button>
        <button type="button" title="Fit the full photo" aria-pressed={draft.fit==='Fit'} onClick={()=>apply({...latest.current,fit:'Fit',offsetX:0,offsetY:0,zoom:1})}><Scan size={15}/> Fit</button>
        <button type="button" title="Rotate 90 degrees" aria-label="Rotate photo 90 degrees" onClick={()=>apply({...latest.current,rotation:(latest.current.rotation+90)%360,offsetX:0,offsetY:0})}><RotateCw size={15}/></button>
        <button type="button" title="Reset crop" aria-label="Reset crop" onClick={reset}><Crop size={15}/></button>
      </div>
    </div>
    <p className="crop-help" id={toolsId}><Hand size={13} aria-hidden="true"/> Drag to pan. Scroll or pinch to zoom.</p>
  </figure>
}

