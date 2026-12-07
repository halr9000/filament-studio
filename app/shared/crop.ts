import type { Project } from './project'

export const maxCropZoom = 4
export const maxCropOffset = 3
export const clamp = (x:number, min:number, max:number) => Math.max(min, Math.min(max,x))

export function cropAperture(p: Pick<Project,'width'|'height'|'mat'|'frame'>) {
  const inset = 2*(p.mat+p.frame)
  return {width:Math.max(1,p.width-inset), height:Math.max(1,p.height-inset)}
}

export function cropTransform(
  p: Pick<Project,'fit'|'zoom'|'offsetX'|'offsetY'>,
  frame:{width:number;height:number}, image:{width:number;height:number}
) {
  const fit=p.fit==='Fill'?Math.max:Math.min
  const scale=fit(frame.width/image.width,frame.height/image.height)*(p.zoom??1)
  return {scale, x:p.offsetX*frame.width/2, y:p.offsetY*frame.height/2}
}

