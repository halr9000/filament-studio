import type { z } from 'zod'
import { defaultDecoration } from './print-size'

export const modes = ['Fast Print', 'Balanced', 'Best Quality'] as const
export const patterns = ['Solid', 'Rings', 'Weave', 'Strata'] as const
export type Project = z.infer<typeof import('./schema').projectSchema>
export type Spool = Project['spools'][number]
export type Revision = { id: number; parent: number | null; created: string; project: Project; action: string }
export type Layer = { index: number; slot: number; top: number }
export type DecalIssue = { kind: 'empty' | 'fragile' | 'separate'; pieces: number; blocked: boolean }
export type Proof = {
  width: number
  height: number
  peak: number
  layers: Layer[]
  swaps: number
  minutes: [number, number]
  grams: number[]
  length: number[]
  deltaE: number
  warnings: string[]
  decalIssue?: DecalIssue
  preview: string
  original: string
}
export type DesignDraft = {
  id: string
  base: number
  created: string
  note: string
  project: Project
  job: Job
}
export type BambuProject = {
  filename: string; width?: number; height?: number; fitted?: boolean; target: string; plate: string; nozzle: number; seconds: number | null; swaps: number; download: string
  filaments: { number: number; paletteSlot: number; name: string; color: string; grams: number | null }[]
}
export type Job = {
  id: string
  revision: number
  draftId?: string
  kind: 'preview' | 'export' | 'shuffle' | 'bambu'
  target?: string
  state: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'
  progress: number
  result?: { proof?: Proof; download?: string; bambu?: BambuProject; candidates?: { project: Project; proof: Proof }[] }
  error?: string
}

export const defaultProject: Omit<Project, 'asset'> = {
  title: 'Alpine Nocturne',
  width: 100, height: 100, shape: 'Rounded', ...defaultDecoration({width:100,height:100}),
  matColor: '#f3e3b7', frameColor: '#282b22', pattern: 'Solid',
  rotation: 0, fit: 'Fill', offsetX: 0, offsetY: 0, exposure: 0, contrast: 0, saturation: 0,
  decal: false, alpha: 128, mode: 'Balanced',
  spools: [
    { name: 'Obsidian', color: '#262925', optics: 0.25, density: 1.24 },
    { name: 'Pine', color: '#53684c', optics: 0.32, density: 1.24 },
    { name: 'Ochre', color: '#c68a52', optics: 0.43, density: 1.24 },
    { name: 'Ivory', color: '#f3e3b7', optics: 0.26, density: 1.24 }
  ]
}
