
export type Box = [number,number,number,number]
export type PlateGeometry = {bed:Box;excluded:Box[]}
export const overlaps = (a:Box,b:Box) => a[0]<b[2] && a[2]>b[0] && a[1]<b[3] && a[3]>b[1]
export const bedMargin = 5
export const pieceMargin = 2
export const insidePlate = ({bed,excluded}:PlateGeometry,b:Box) =>
  b[0]>=bed[0]+bedMargin && b[1]>=bed[1]+bedMargin &&
  b[2]<=bed[2]-bedMargin && b[3]<=bed[3]-bedMargin && !excluded.some(o=>overlaps(b,o))
type Size = {width:number;height:number}

export function reliefBox(cx:number,cy:number,width:number,height:number):Box {
  return [cx-width/2-pieceMargin,cy-height/2-pieceMargin,cx+width/2+pieceMargin,cy+height/2+pieceMargin]
}
export function plateSize({bed}:PlateGeometry):Size {
  return {width:bed[2]-bed[0],height:bed[3]-bed[1]}
}
export function printableSize(plate:PlateGeometry):Size {
  const size=plateSize(plate), margin=2*(bedMargin+pieceMargin)
  return {width:size.width-margin,height:size.height-margin}
}
export function reliefPositions(plate:PlateGeometry,width:number,height:number):{cx:number;cy:number}[] {
  const {bed,excluded}=plate
  const midX=(bed[0]+bed[2])/2,midY=(bed[1]+bed[3])/2
  const dx=width/2+pieceMargin,dy=height/2+pieceMargin
  const xs=[midX,midX+12,midX-12,bed[0]+bedMargin+dx,bed[2]-bedMargin-dx,
    ...excluded.flatMap(b=>[b[0]-dx,b[2]+dx])]
  const ys=[midY,midY-20,midY+20,midY-35,midY+35,bed[1]+bedMargin+dy,bed[3]-bedMargin-dy,
    ...excluded.flatMap(b=>[b[1]-dy,b[3]+dy])]
  return [...new Set(ys)].flatMap(cy=>[...new Set(xs)].flatMap(cx=>insidePlate(plate,reliefBox(cx,cy,width,height))?[{cx,cy}]:[]))
}


export function findPlateLayout(geometry:PlateGeometry,width:number,height:number,multi:boolean) {
  const {bed,excluded}=geometry
  const positions=reliefPositions(geometry,width,height)
  if(!positions.length) return
  if(!multi) return {bed,excluded,...positions[0],x:0,y:0}
  const midY=(bed[1]+bed[3])/2, midX=(bed[0]+bed[2])/2
  for(const {cx,cy} of positions) {
    const piece=reliefBox(cx,cy,width,height)
    const ys=[bed[3]-86,bed[3]-50,bed[1]+50,bed[1]+67,midY,bed[1]+17,bed[3]-49,
      piece[3]+12,piece[1]-44,...excluded.flatMap(b=>[b[3]+12,b[1]-44])]
    const xs=[bed[0]+40,bed[2]-60,bed[0]+17,midX-17,bed[0]+15,bed[2]-55,
      piece[2]+10,piece[0]-50,...excluded.flatMap(b=>[b[2]+10,b[0]-50])]
    for(const y of new Set(ys)) {
      for(const x of new Set(xs)) {
        const tower:Box=[x-10,y-12,x+50,y+44]
        if(insidePlate(geometry,tower) && !overlaps(piece,tower)) return {bed,excluded,cx,cy,x,y}
      }
    }
  }
}
