import { defaultProject, type Project } from '../../shared/project'
import { type ExampleId, examples } from '../../shared/examples'
import { defaultDecoration } from '../../shared/print-size'
import { projectSchema } from '../../shared/schema'

function spool(name:string,color:string,optics:number,enabled?:boolean):Project['spools'][number] {
  return {name,color,optics,density:1.24,source:'approximate',enabled}
}
export function exampleProject(id:ExampleId,asset:string):Project {
  const size=id==='arch'?{width:90,height:80}:{width:78,height:110}
  return projectSchema.parse({...defaultProject,asset,title:examples[id].title,...size,...defaultDecoration(size),
    ...(id==='arch'?{
      matColor:'#F4E9D7',frameColor:'#173650',
      spools:[spool('Ivory PLA','#F4E9D7',.10),spool('Terracotta PLA','#BD6347',.15),spool('Deep blue PLA','#173650',.13),spool('Spare','#161616',.13,false)]
    }:{
      radius:5,matColor:'#493421',frameColor:'#211d18',exposure:5,contrast:10,
      spools:[spool('Bone PLA','#E8D7A4',.18),spool('Ochre PLA','#B28146',.25),spool('Umber PLA','#493421',.20),spool('Charcoal PLA','#211D18',.14)]
    })
  })
}
