import JSZip from 'jszip'
import { firstLayer, layerTop, optimize, regularLayer } from './engine'
import type { Project } from '../shared/project'

type Point = [number, number]

export async function reliefMesh(project: Project, result: Awaited<ReturnType<typeof optimize>>, format: '3mf' | 'stl' = '3mf') {
  const { columns, rows, heightField } = result
  const vertices = new Map<number, number>()
  const coords: [number,number,number][] = []
  const triangles: [number,number,number][] = []
  const vertex = ([x, y]: Point, z: number) => {
    const key = ((z * (rows + 1) + y) * (columns + 1)) + x
    const found = vertices.get(key)
    if (found !== undefined) return found
    const index = vertices.size
    vertices.set(key, index)
    const mmX = (x / columns - .5) * project.width
    const mmY = (.5 - y / rows) * project.height
    coords.push([Number(mmX.toFixed(5)),Number(mmY.toFixed(5)),z ? layerTop(z - 1) : 0])
    return index
  }
  const quad = (a: number,b: number,c: number,d: number) => {
    triangles.push([a,b,c],[a,c,d])
  }
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      const index = y * columns + x
      const h = heightField[index]
      if (!h) continue
      const a: Point = [x,y], b: Point = [x+1,y], c: Point = [x+1,y+1], d: Point = [x,y+1]
      quad(vertex(a,h), vertex(d,h), vertex(c,h), vertex(b,h))
      quad(vertex(a,0), vertex(b,0), vertex(c,0), vertex(d,0))
      const sides: [Point, Point, number][] = [
        [a,d,x ? heightField[index - 1] : 0],
        [d,c,y + 1 < rows ? heightField[index + columns] : 0],
        [c,b,x + 1 < columns ? heightField[index + 1] : 0],
        [b,a,y ? heightField[index - columns] : 0]
      ]
      for (const [u,v,neighbor] of sides) {
        for (let z = neighbor; z < h; z++) {
          quad(vertex(u,z), vertex(v,z), vertex(v,z+1), vertex(u,z+1))
        }
      }
    }
  }
  if (format === 'stl') {
    const stl=Buffer.alloc(84+triangles.length*50)
    stl.write('Filament Studio relief')
    stl.writeUInt32LE(triangles.length,80)
    let start=84
    for(const indices of triangles){
      const [a,b,c]=indices.map(i=>coords[i])
      const u=b.map((v,i)=>v-a[i]),v=c.map((q,i)=>q-a[i])
      const n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]]
      const len=Math.hypot(...n)
      const values=[...n.map(q=>q/len),...a,...b,...c]
      values.forEach((q,i)=>stl.writeFloatLE(q,start+4*i))
      start+=50
    }
    return stl
  }
  const vertexXml=coords.map(([x,y,z])=>`<vertex x="${x}" y="${y}" z="${z}"/>`)
  const triangleXml=triangles.map(([a,b,c])=>`<triangle v1="${a}" v2="${b}" v3="${c}"/>`)
  const mesh = new JSZip()
  mesh.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>')
  mesh.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>')
  mesh.file('3D/3dmodel.model', '<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources><object id="1" type="model"><mesh><vertices>' +
    vertexXml.join('') + '</vertices><triangles>' + triangleXml.join('') +
    '</triangles></mesh></object></resources><build><item objectid="1"/></build></model>')
  return mesh.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

export async function recoveryPackage(project: Project, revision: number, result: Awaited<ReturnType<typeof optimize>>) {
  const {proof} = result
  const changes = proof.layers.filter((layer, i) => !i || layer.slot !== proof.layers[i-1].slot)
  const kit = new JSZip()
  kit.file('relief.3mf', await reliefMesh(project,result))
  kit.file('print-proof.png', result.preview)
  kit.file('swap-plan.txt', [
    'Filament Studio — manual recovery package',
    'Import relief.3mf as geometry. Select your printer, plate, 0.4 mm nozzle and PLA profiles in Bambu Studio.',
    'Set 0.16 mm first layer and 0.08 mm subsequent layers. Use a solid relief and inspect the slice.',
    'Set the starting filament and add the layer changes below manually. Match each palette color to the actual AMS spool in Studio.',
    'Verify dimensions, usable plate area, prime tower, layer positions and tool changes in the sliced preview before printing.',
    '',
    ...changes.map(({index,slot,top}) => `Layer ${index + 1} (top Z ${top.toFixed(2)} mm) — Palette color ${slot} — ${project.spools[slot-1].name}`),
    '',
    ...proof.warnings
  ].join('\n'))
  kit.file('manifest.json', JSON.stringify({
    format: 'filament-studio-recovery-1', revision, project,
    nozzleMm: .4, polymer: 'PLA', firstLayer, regularLayer,
    scheduleSemantics: 'Zero-based layer index and layer-top Z. Palette numbers identify design colors, not physical slots.',
    engine: 'filament-studio-draft-1', optics: 'Kromacut 19c70aab537bd2eb695d8afef3875a26084a1eed',
    estimate: proof
  }, null, 2))
  return kit.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}
