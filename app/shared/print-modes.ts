import type { Project } from './project'

export const printModes = {
  'Fast Print': { pitch: .85, bands: 3, layers: 2, penalty: 2.4 },
  'Balanced': { pitch: .58, bands: 4, layers: 3, penalty: .85 },
  'Best Quality': { pitch: .42, bands: 4, layers: 4, penalty: .25 }
} as const satisfies Record<Project['mode'], {pitch: number; bands: number; layers: number; penalty: number}>
