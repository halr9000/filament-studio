// Coordinates use a centered, normalized width and height, with y increasing downward.
type Corner = readonly [number, number]
export const polygonOutlines = {
  Triangle: [[0,-1],[1,1],[-1,1]],
  Diamond: [[0,-1],[1,0],[0,1],[-1,0]],
  Hexagon: [[-.5,-1],[.5,-1],[1,0],[.5,1],[-.5,1],[-1,0]],
  Octagon: [[-.414,-1],[.414,-1],[1,-.414],[1,.414],[.414,1],[-.414,1],[-1,.414],[-1,-.414]]
} as const satisfies Record<string,readonly Corner[]>

export function shapePolygon(shape:string):readonly Corner[]|undefined {
  return Object.hasOwn(polygonOutlines,shape) ? polygonOutlines[shape as keyof typeof polygonOutlines] : undefined
}

export function polygonMask(shape:string,width:number,height:number) {
  const outline=shapePolygon(shape)
  if(!outline)return undefined
  const points=outline.map(([x,y])=>[x*width/2,y*height/2] as const)
  const edges=points.map(([x,y],index)=>{
    const [u,v]=points[(index+1)%points.length], dx=u-x, dy=v-y
    return {x,y,dx,dy,length:Math.hypot(dx,dy)}
  })
  // A true parallel inset in millimeters, not a scaled copy of the polygon.
  return (x:number,y:number,inset:number)=>edges.every(e=>e.dx*(y-e.y)-e.dy*(x-e.x)>=inset*e.length)
}
