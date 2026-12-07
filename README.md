# Filament Studio

**Turn pictures into 3D-printed art.**

Start with a favorite photo or illustration. Try different filament colors and framing, and see how they look before you print.

Built for Bambu Studio and Bambu Lab printers. For other printers, use the model and color-change guide in a compatible slicer.

[Install with Pinokio](#install-with-pinokio) · [Printer compatibility](#compatibility)

## From image to print

| Original artwork, cropped in Filament Studio | Finished print |
| :---: | :---: |
| <img src="docs/example-source.jpg" alt="Cropped illustration of sci-fi troopers at sunset" width="420"> | <img src="docs/example-print.jpg" alt="Photo of the same scene printed in red, navy, black, and white filament" width="420"> |

## Compatibility

Runs locally in your browser. The Bambu Studio handoff targets P1S, X1 Carbon, A1, and A1 mini with a 0.4 mm nozzle, PLA, and Textured PEI. Tested on Windows; macOS and Linux handoff are unverified.

You can try the examples, edit artwork, and preview a print without a printer connected. Use an AMS or AMS Lite for automatic color swaps. Without one, use the manual layer schedule in a compatible slicer.

## Install with Pinokio

1. [Download Pinokio](https://desktop.pinokio.co/download.html) for your computer, install it, and open it. Complete Pinokio's first-run setup if prompted.
2. Visit [Filament Studio on Pinokio](https://pinokio.co/apps/github-com-halr9000-filament-studio) and click **Install**. Let your browser open the link in Pinokio if prompted.
3. In Pinokio, open **Filament Studio** from **My Apps**. If you see **Install**, click it and wait for setup to finish.
4. Click **Start**, then **Open Studio**. Pick Delicate Arch or Mona Lisa, or upload or paste a PNG or JPEG. You can try the editor without a printer connected.

![Welcome screen with Delicate Arch and Mona Lisa, each shown beside its print proof](docs/welcome.jpg)

If your Pinokio version offers **Download from URL**, you can also paste `https://github.com/halr9000/filament-studio.git` there, then follow steps 3–4.

<details>
<summary>Run without Pinokio</summary>

Clone this repository and use Node.js 22.13 or newer. From the `app` directory, run `npm ci --include=dev`, `npm run build`, then `npm start`. Open the URL printed in the terminal.

</details>

## Make your first print

1. Open an example or upload or paste a PNG or JPEG.
2. Click a **Palette** swatch to pick a reference PLA color, enter a custom color, or leave it out. These are design colors, not an inventory or AMS slot assignments. Bambu Studio handles the physical spools. Mat background, patterned accent, and frame use the same palette and follow changes to their selected colors.
3. Drag the original photo on the left to pan it. Scroll, pinch or use the zoom slider to crop; arrow keys pan when the photo is focused. Fill, Fit, Rotate and Reset crop are under the photo. The right-hand proof works from that crop. Use the visual **Canvas** controls for print shape, mat, and frame, **Tone** for print exposure and contrast, and **Decal** for a transparent PNG. Pick a mat pattern tile to update the proof directly. Switch to **Photo only** for a rectangular print from the crop, with no border or tone edits. **Styled** restores those settings.
4. Click **Open in Bambu Studio**. The first handoff walks through slicing, matching AMS spools, and sending in Bambu Studio. Check **Don’t show again** to open directly next time. To change the preset or show the guide again, open **Print**.
5. In Bambu Studio click **Slice plate**, inspect the slice, then click **Print plate**. Confirm printer, plate, nozzle and AMS color mapping before **Send**. Filament Studio never sends a job to the printer.

**Examples** reopens the welcome screen. Try Delicate Arch or Mona Lisa to load its design and palette as an undoable edit. Upload or paste a PNG or JPEG; Ctrl+V / Cmd+V also works in the editor. Replacing the image keeps the current canvas and spools and regenerates the proof. To remove a palette color, click its swatch and choose **Leave this color out**. Auto colors can skip palette colors when fewer colors are a good match. The proof shows how many are used; choose **Use all** or **Print → Colors → Use all palette colors** to make a new proof and handoff with every enabled spool. If Bambu Studio is not detected, the handoff dialog offers a manual recovery ZIP.

![Filament Studio editor showing the original photo, print proof, and Print panel](docs/editor.jpg)

### Bambu Studio handoff

The app detects common local Bambu Studio installations and the last selected supported printer preset. The beta targets stock P1S, X1 Carbon, A1 and A1 mini 0.4 mm presets when their profile files are installed. Native handoff uses PLA and Textured PEI. Verify hardware in Studio; the app does not query the printer or read its AMS.

The P1S was tested in Bambu Studio on Windows. The A1 mini preset passed the local slicer check. A1 and X1 Carbon presets are supported but have not been hardware-tested.

The app uses the locally installed slicer to create an editable 3MF and check a trial slice. Preflight checks the actual model and prime tower footprint, and that the sliced color changes match the plan. The trial G-code is not delivered. For a nonstandard installation, set absolute paths in **FILAMENT_STUDIO_BAMBU_EXE** and **FILAMENT_STUDIO_BAMBU_PROFILES** (the BBL folder containing machine/process/filament subfolders). If local Studio or supported presets are unavailable, download the recovery ZIP with geometry and the manual layer schedule. For printing without an AMS, use a manual pause-and-swap workflow in Studio and inspect the layer preview; the native project uses tool changes.

Revisions, imported originals, and job artifacts live under `app/data`. Pinokio **Reset dependencies** clears installed packages and the client build. **Update** fast-forwards a configured Git upstream and rebuilds the app.

## Compare print options

The editor shows **Compare options** only when a finished alternative exists for your current design. It puts the current print and one option side by side. **Keep current** returns to editing without changing anything. **Use this option** applies it as one undoable edit. Use **Open image** to start with different artwork.

For agent collaboration, read GET /v1/project, optionally upload an image to POST /v1/assets, then submit the proposed project with the current base revision and a short note to POST /v1/design-drafts. The comparison button appears as soon as the proof renders. The service remains loopback-only.

## Local API

The running service serves `/openapi.json` from [the OpenAPI contract](app/openapi.yaml). Use the URL printed at startup. The prototype exposes one local project. Changes are compare-and-set against its current revision. Upload raw PNG or JPEG bytes to `POST /v1/assets`, then update `project.asset` and the title using `PUT /v1/project` with the previous revision ID as `base`.

Send the current revision ID as `base` to `POST /v1/project/reset` to restore the defaults, or to `POST /v1/project/undo` to undo the last change.

Queue preview, shuffle, export, or bambu with the same job interface. A bambu job takes an installed target from GET /v1/bambu and the current revision. Its result contains the editable 3MF download and preflight totals. POST /v1/bambu/open with the completed job ID opens the local Studio; it never sends a job to the printer.

The catalog uses published reference colors. Optical blending and density defaults are estimates. [Bambu PLA Basic swatches](https://store.bblcdn.eu/s8/default/903b60b06ac142e9b1b49ad53cfa4c82/Bambu_PLA_Basic_Hex_Code.pdf) · [Bambu PLA Matte swatches](https://store.bblcdn.eu/s8/default/f131f643495b417197832b291fc7b068/Bambu_PLA_Matte_Hex_Code.pdf)

### JavaScript

```js
const base = "http://127.0.0.1:42021" // Replace the port with the printed one.
const api = async (path, init) => {
  const response = await fetch(base + path, init)
  if (!response.ok) throw new Error(await response.text())
  return response.json()
}
const { id: revision } = await api("/v1/project")
let job = await api("/v1/jobs", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ revision, kind: "export" })
})
while (["queued", "running"].includes(job.state)) {
  await new Promise(resolve => setTimeout(resolve, 500))
  job = await api("/v1/jobs/" + job.id)
}
if (job.state !== "succeeded") throw new Error(job.error || job.state)
const download = new URL(job.result.download, base)
console.log(download.href)
```

### Python

```python
import json
import time
from urllib.request import Request, urlopen, urlretrieve

base = "http://127.0.0.1:42021"  # Replace the port with the printed one.
with urlopen(base + "/v1/project") as response:
    revision = json.load(response)["id"]
body = json.dumps({"revision": revision, "kind": "export"}).encode()
with urlopen(Request(base + "/v1/jobs", data=body,
                     headers={"Content-Type": "application/json"})) as response:
    job = json.load(response)
while job["state"] in {"queued", "running"}:
    time.sleep(.5)
    with urlopen(base + "/v1/jobs/" + job["id"]) as response:
        job = json.load(response)
if job["state"] != "succeeded":
    raise RuntimeError(job.get("error", job["state"]))
urlretrieve(base + job["result"]["download"], "relief-recovery.zip")
```

### Curl

```sh
curl http://127.0.0.1:42021/v1/project
curl -i http://127.0.0.1:42021/v1/jobs -H 'Content-Type: application/json' -d '{"revision":1,"kind":"export"}'
curl http://127.0.0.1:42021/v1/jobs/JOB_ID
curl -o relief-recovery.zip http://127.0.0.1:42021/v1/artifacts/ARTIFACT_NAME
```

Replace the port, revision, and IDs with values from the running service.

## Prototype boundaries

The CPU optimizer uses pinned Kromacut frontlit prediction and color-difference routines with a local contiguous-band schedule search. Stock sample optics are estimates. Draft costs cover part material, and the time range includes heuristic swap overhead. Calibrated optics, physical coupons, broader stock profiles and plate types, MCP, live AMS discovery, workflow execution through ComfyUI, and advanced decal topology controls are release work.

## Credits

- **Filament Studio:** [Hal Rottenberg](https://github.com/halr9000).
- **Printed example:** artwork and print photo supplied by Hal Rottenberg.
- **Color prediction and calibration:** [Kromacut](https://github.com/vycdev/Kromacut). Filament Studio uses its AGPL-3.0 calibration, color conversion, and color-difference code.
- **Delicate Arch:** [Neal Herbert / National Park Service](https://npgallery.nps.gov/AssetDetail/26804909-155d-451f-671d-047b2f70d54b), public domain.
- **Mona Lisa:** Leonardo da Vinci; [Musée du Louvre reproduction via Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Mona_Lisa.jpg), PD-Art.
- **Type:** [DM Sans](https://github.com/googlefonts/dm-fonts) and [Fraunces](https://github.com/undercasetype/Fraunces), licensed under the SIL Open Font License.
- **Bambu Studio:** the walkthrough shows Bambu Lab's interface. Filament Studio is an independent project.

Source is under AGPL-3.0. See [LICENSE](LICENSE) and [third-party notices](app/THIRD_PARTY.md).

### Checks

From app, run npm run build, then node --test test/photo-crop.test.mjs test/bambu-handoff.test.mjs test/design-review.test.mjs. The handoff test uses the local slicer when available and checks Delicate Arch, replacement artwork, and the recovery path without sending a print.

Canvas reserves room for a prime tower while multiple palette colors are enabled. If you select a smaller printer or open an oversized saved design, use **Fit to … mm** to update the design and see a new proof. Bambu Studio handoff never resizes an export.
