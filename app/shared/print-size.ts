import { printableSize, findPlateLayout, type PlateGeometry } from './plate'


type Axis = 'width' | 'height'
type Size = Record<Axis, number>

export const mmStep = 0.1
export const maxDesignMm = 400
export function roundMm(value: number): number { return Number(value.toFixed(1)) }

export function printSizeRange(axis: Axis, min: number, ratio?: number, plate?: PlateGeometry, size?: Size, multi=false) {
  const capacity=plate ? printableSize(plate) : {width:200,height:200}
  const other=axis==='width'?'height':'width'
  const scale=ratio===undefined ? undefined : axis==='width' ? ratio : 1/ratio
  const lo=scale===undefined ? min : Math.max(min,Math.ceil(10*min*scale-1e-9)/10)
  let high=scale===undefined ? capacity[axis] : Math.min(capacity[axis],Math.floor(capacity[other]*scale*10+1e-9)/10)
  if (plate && capacity[axis]>0 && high>=lo) {
    let paired=ratio===undefined ? Math.min(size?.[other] ?? min,capacity[other]) : undefined
    const fits=(v:number)=> {
      const length=paired ?? roundMm(v/scale!)
      return !!findPlateLayout(plate,axis==='width'?v:length,axis==='height'?v:length,multi)
    }
    if (paired!==undefined && !fits(lo)) paired=min
    let low=Math.round(lo*10), upper=Math.floor(high*10+1e-9)
    if(fits(lo)) {
      while(low<upper) {
        const mid=Math.ceil((low+upper)/2)
        if(fits(mid/10)) low=mid
        else upper=mid-1
      }
      high=low/10
    }
  }
  return {min:Math.min(lo,high),max:high}
}

export function resizePrint(size: Size, axis: Axis, next: number, min: number, ratio?: number, plate?: PlateGeometry, multi=false): Size {
  const range = printSizeRange(axis,min,ratio,plate,size,multi)
  if (ratio !== undefined && range.min === range.max) return {width:size.width,height:size.height}
  const value = Math.max(range.min,Math.min(range.max,roundMm(next)))
  if (axis==='width') return {width:value,height:ratio===undefined?size.height:roundMm(value/ratio)}
  return {height:value,width:ratio===undefined?size.width:roundMm(value*ratio)}
}

// A narrow mat for a small print: one part per 24 across its short side.
export function defaultDecoration({width,height}: Size) {
  const short = Math.min(width,height)
  return {radius:roundMm(short/9),mat:roundMm(short/24),frame:0}
}

type Decoration = {radius:number; mat:number; frame:number}
export function resizeDecoration(project: Size & Decoration, size: Size): Decoration {
  const short = Math.min(size.width,size.height)
  const scale = short/Math.min(project.width,project.height)
  if (scale === 1) return {radius:project.radius,mat:project.mat,frame:project.frame}
  let mat=Math.min(24,project.mat*scale), frame=Math.min(16,project.frame*scale)
  const limit=(short-4)/2-0.01
  if (mat+frame>limit) {
    const fit=limit/(mat+frame)
    mat*=fit
    frame*=fit
  }
  return {radius:Math.min(80,project.radius*scale),mat,frame}
}

export function snapMm(value: number, increment: number, min: number, max: number) {
  if (value <= min || value >= max) return Math.max(min,Math.min(max,value))
  return Math.max(min,Math.min(max,roundMm(Math.round(value/increment)*increment)))
}

export function fitPrintSize(size: Size, plate: PlateGeometry, multi: boolean, min=20): Size | undefined {
  if(findPlateLayout(plate,size.width,size.height,multi))return size
  const ratio=size.width/size.height
  const axis=size.width>=size.height?'width':'height'
  const {max}=printSizeRange(axis,min,ratio,plate,size,multi)
  const fitted=axis==='width'?{width:max,height:roundMm(max/ratio)}:{width:roundMm(max*ratio),height:max}
  return Math.min(fitted.width,fitted.height)>=min && findPlateLayout(plate,fitted.width,fitted.height,multi) ? fitted : undefined
}

export function resizeLongest(size:Size,next:number,min:number,ratio:number,plate?:PlateGeometry,multi=false):Size|undefined {
  if (!Number.isFinite(next) || !Number.isFinite(ratio) || ratio<=0) return undefined
  const axis=ratio>=1?'width':'height'
  const {min:lo,max:hi}=printSizeRange(axis,min,ratio,plate,size,multi)
  const longer=Math.max(lo,Math.min(hi,roundMm(next)))
  const fitted=ratio>=1?{width:longer,height:roundMm(longer/ratio)}:{width:roundMm(longer*ratio),height:longer}
  return Math.min(fitted.width,fitted.height)>=min && (!plate || findPlateLayout(plate,fitted.width,fitted.height,multi)) ? fitted : undefined
}

export const ratioChoices = [
  {key:'1:1', label:'1:1 Square', value:1},
  {key:'5:4', label:'5:4', value:5/4},
  {key:'4:3', label:'4:3', value:4/3},
  {key:'3:2', label:'3:2 Photo', value:3/2},
  {key:'16:9', label:'16:9 Widescreen', value:16/9},
  {key:'4:5', label:'4:5', value:4/5},
  {key:'3:4', label:'3:4', value:3/4},
  {key:'2:3', label:'2:3 Photo', value:2/3},
  {key:'9:16', label:'9:16 Tall', value:9/16},
] as const

// In centered Fill mode the retained fraction equals the quotient of the two
// aspects (smaller divided by larger). Maximize this instead of rounding W/H.
export function profileForImage(source: Size) {
  const ratio=source.width/source.height
  return ratioChoices.reduce((best,choice)=>
    Math.abs(Math.log(choice.value/ratio))<Math.abs(Math.log(best.value/ratio))?choice:best
  )
}

export function matchPhotoSize(source:Size,current:Size,plate?:PlateGeometry,multi=false):Size {
  const {value}=profileForImage(source)
  const longest=Math.max(current.width,current.height)
  return resizeLongest(current,longest,20,value,plate,multi) ??
    resizeLongest(current,longest,20,value) ??
    current
}
