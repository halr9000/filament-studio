---
name: Filament Studio
description: A local workbench for turning an image into a layered filament print.
colors:
  accent: "#3a5137"
  active: "#e4eadc"
  ink: "#262a21"
  muted: "#5f6456"
  paper: "#fbfaf5"
  panel: "#f5f4ed"
  canvas: "#e6e6dc"
  line: "#d3d5c9"
  line-strong: "#a6ab9a"
  white: "#fffef9"
  error: "#782c23"
  error-bg: "#faebe3"
typography:
  body:
    fontFamily: "DM Sans Variable, sans-serif"
    lineHeight: 1.4
  display:
    fontFamily: "Fraunces Variable, Georgia, serif"
    fontSize: "clamp(2.2rem, 5vw, 4rem)"
    fontWeight: 580
    lineHeight: 1.04
    letterSpacing: "-0.035em"
rounded:
  control: "6px"
  button: "7px"
  review-card: "8px"
  print-check: "12px"
  dialog: "16px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.white}"
    rounded: "{rounded.button}"
    padding: "5px 10px"
  button-ghost:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.button}"
    padding: "5px 10px"
  review-card:
    backgroundColor: "{colors.paper}"
    rounded: "{rounded.review-card}"
    padding: "9px"
  print-check:
    backgroundColor: "{colors.paper}"
    rounded: "{rounded.print-check}"
    padding: "12px"
  dialog:
    backgroundColor: "{colors.panel}"
    rounded: "{rounded.dialog}"
    padding: "clamp(14px, 3vw, 24px)"
---

# Design System: Filament Studio

## Overview

The editor is a quiet print workbench. Compare the original crop with the proof before opening the slicer. Warm neutrals keep attention on the art and distinguish editing surfaces from the canvas. The welcome screen introduces the workflow with real source/proof pairs.

## Colors

Olive marks primary actions, focus, and selection. Pale olive gives pressed choices a quiet fill. Paper carries the toolbar and inspector; the darker canvas recedes behind the artwork. Use stronger rules where controls need a clear edge. Reserve the rust pair for errors.

Filament colors belong on swatches, texture samples, and the proof. They do not recolor the workbench. Pair swatches with slot numbers, accessible names, and a visible selection or disabled state.

## Typography

DM Sans carries interface labels, document titles, and measurements. Fraunces is for the welcome headline. Keep numbers tabular; align measurements to a fixed-width end column so values can change without shifting neighboring controls.

## Layout

Keep the source crop on the left and the proof on the right. The stage also offers single-board Crop and Proof views. On wide screens a scrollable inspector sits alongside the stage. At 53em and below it moves under the boards and starts collapsed; the palette stays visible. The welcome examples move into one column at 590px.

Keep dependent controls in place when disabled. Reveal secondary shape choices and Custom width/height fields only through their own controls. Size presets use the longest side and aspect ratio; the current dimensions stay visible above the boards.

## Elevation & Depth

Use flat surfaces, tonal changes, and one-pixel dividers to define the workbench. Lift the nonmodal Print check just enough to separate it from the stage. Guided import and slicer handoff use native modal dialogs with a dimmed backdrop.

## Shapes

Use modest, consistent radii on chips and controls. Tool tiles depict actual print outlines and mat patterns. The print silhouette is part of the design and should not dictate the interface shape.

## Components

- **Toolbar and inspector:** Use icon-plus-label actions where a word is useful. Canvas, Tone, Decal, and Print keep their positions. The four visible swatches open individual pickers; Palette opens current colors, suggested ramps, Read AMS, and Import 3MF in the inspector.
- **Palette guides:** Reuse the same numbered step rail for printer discovery/access and file-import instructions. Highlight the current step, show compact status near the actions, and preview numbered colors before applying them. Applying colors is deliberate and reversible.
- **Crop and proof:** Pan and zoom affect the original crop immediately; the proof refreshes after a committed edit. Mat, frame, tonal adjustment, relief detail, and filament selection belong to the proof. Keep the preceding proof in view while updating, but block handoff until the new proof is ready.
- **Print controls:** Keep relief detail separate from color usage. Include the resulting color count with the controls, not an action in the estimate footer. Photo only suppresses styling without erasing it.
- **Print check:** Use a small stage entry and a lightweight flyout for actionable issues. Put the fix or its adjacent Undo next to the issue and show changes in the proof. Keep Continue editing and the slicer action grouped below. Disable the toolbar handoff while the flyout is open.

## Do's and Don'ts

- Do put the artwork, proof, and next action ahead of explanatory copy.
- Do let users review import and repair results before the slicer opens.
- Don't use a second competing accent, decorative badges, or redundant footer actions.
- Don't quietly change the crop, plate fit, or palette at handoff.
