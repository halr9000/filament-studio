import type { Project } from './project'

export function renderedProject(p:Project):Project {
  return p.appearance==='Photo only'
    ? {...p,shape:'Rectangle',mat:0,frame:0,pattern:'Solid',decal:false,exposure:0,contrast:0,saturation:0}
    : p
}

export function changeAppearance(p:Project,appearance:NonNullable<Project['appearance']>):Partial<Project> {
  if(appearance==='Photo only')return {appearance}
  // A user may have made the photo smaller while the styling was off.
  // Restore the saved sizes unless their sum would eliminate the image aperture.
  const available=(Math.min(p.width,p.height)-4)/2-.05
  const total=p.mat+p.frame
  if(total<=available)return {appearance}
  const scale=available/total
  return {appearance,mat:Math.floor(p.mat*scale*10)/10,frame:Math.floor(p.frame*scale*10)/10}
}

