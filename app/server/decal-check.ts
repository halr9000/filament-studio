import type { DecalIssue } from '../shared/project'

export function inspectCutout(mask: Uint8Array, columns: number, rows: number, width: number, height: number): DecalIssue | undefined {
  const cellX = width / columns, cellY = height / rows
  const seen = new Uint8Array(mask.length)
  let pieces = 0, fragile = false
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue
    pieces++
    const queue = [start]
    seen[start] = 1
    let left = columns, right = 0, top = rows, bottom = 0
    for (let i = 0; i < queue.length; i++) {
      const cell = queue[i], x = cell % columns, y = Math.floor(cell / columns)
      left = Math.min(left, x); right = Math.max(right, x)
      top = Math.min(top, y); bottom = Math.max(bottom, y)
      for (const next of [x > 0 ? cell - 1 : -1, x < columns - 1 ? cell + 1 : -1,
        y > 0 ? cell - columns : -1, y < rows - 1 ? cell + columns : -1]) {
        if (next < 0 || !mask[next] || seen[next]) continue
        seen[next] = 1
        queue.push(next)
      }
    }
    // Conservative floor for visibly tiny islands on the 0.4 mm nozzle workflow.
    const minWidth = Math.min((right - left + 1) * cellX, (bottom - top + 1) * cellY)
    if (minWidth < .8 || queue.length * cellX * cellY < 2) fragile = true
  }
  if (!pieces) return { kind: 'empty', pieces, blocked: true }
  if (fragile) return { kind: 'fragile', pieces, blocked: true }
  if (pieces > 1) return { kind: 'separate', pieces, blocked: false }
}

export function ensureDecalExportable(issue?: DecalIssue) {
  if (!issue?.blocked) return
  const what = issue.kind === 'empty' ? 'The cutout is empty.' : 'The cutout contains pieces too small to print reliably.'
  throw new Error(what + ' Adjust the alpha threshold or turn off the cutout, then check the proof.')
}
