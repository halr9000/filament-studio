# Filament Studio

**Turn pictures into 3D-printed art.**

Try different filament colors and frames on a photo or illustration. See the result before you print.

Built for Bambu Studio and Bambu Lab printers. For other printers, use the model and color-change guide in a compatible slicer.

[Install with Pinokio](#install-with-pinokio) · [Printer compatibility](#compatibility)

## From image to print

| Source crop | Finished print |
| :---: | :---: |
| <img src="docs/example-source.jpg" alt="Cropped illustration of sci-fi troopers at sunset" width="420"> | <img src="docs/example-print.jpg" alt="Photo of the same scene printed in red, navy, black, and white filament" width="420"> |

## Compatibility

Filament Studio runs locally in your browser. You don’t need a printer to edit or preview a design.

Bambu Studio handoff uses installed P1S, X1 Carbon, A1, or A1 mini presets with a 0.4 mm nozzle, PLA, and Textured PEI. The P1S was tested in Bambu Studio on Windows, and the A1 mini preset passed a slicer check. A1 and X1 Carbon hardware and macOS and Linux handoff haven’t been tested.

Use an AMS or AMS Lite for automatic color swaps. For manual swaps, add pauses from the layer schedule and check them in your slicer’s preview. If Bambu Studio or a supported preset is missing, the handoff offers a recovery ZIP with the model and schedule.

## Install with Pinokio

1. [Download Pinokio](https://desktop.pinokio.co/download.html), open it, and complete first-run setup.
2. Click **Install** on the [Filament Studio listing](https://pinokio.co/apps/github-com-halr9000-filament-studio). Allow the link to open in Pinokio if prompted.
3. Open **Filament Studio** under **My Apps**. If you see **Install**, click it and wait for setup to finish.
4. Click **Start**, then **Open Studio**.

![Welcome screen with Delicate Arch and Mona Lisa, each shown beside its print proof](docs/welcome.jpg)

If Pinokio offers **Download from URL**, you can paste `https://github.com/halr9000/filament-studio.git` there instead of step 2.

<details>
<summary>Run without Pinokio</summary>

Clone this repository and use Node.js 22.13 or newer. From `app`, run `npm ci --include=dev`, `npm run build`, then `npm start`. Open the URL printed in the terminal.

</details>

## Make your first print

1. Open Delicate Arch or Mona Lisa, or load a PNG or JPEG. Paste with Ctrl+V or Cmd+V in the editor. A new image picks the closest canvas ratio by default. **Custom** lets you set width and height.
2. Pan and zoom the image on the left to crop it. On the right, use **Canvas** for shape, mat, and frame, **Tone** for exposure and contrast, or **Decal** for a transparent PNG. **Photo only** prints the crop without styling; **Styled** restores it.
3. Click a swatch to change one color. **Palette → Read AMS** previews the trays on a P1S with one AMS and ignores the external roll. If discovery misses the printer, enter its local IP. **Import 3MF** walks you through syncing and saving a Bambu Studio project, then reads its first four entries. **Restore previous palette** is available once after swapping palettes.
4. Under **Print**, choose a detail level and let **Auto** pick colors or choose **Use all**. The swatches show which colors the proof uses.
5. Click **Open in Bambu Studio**. If **Fit to … mm** appears, use it and check the updated proof first. The handoff won’t resize your design. If **Print check** finds a crop gap, select **Fill gap** and review the new proof. **Undo** restores the original crop.
6. In Bambu Studio, click **Slice plate**, inspect the slice, then click **Print plate**. Check the printer, plate, nozzle, and AMS mapping before you click **Send**.

![Filament Studio editor showing the original photo, print proof, and Print panel](docs/editor.jpg)

The first handoff shows a walkthrough. Use **Print** to change the printer preset or reopen the guide.

<details>
<summary>Bambu Studio detection and preflight</summary>

Filament Studio looks for a local Bambu Studio installation and its last selected printer preset. For a nonstandard installation, set `FILAMENT_STUDIO_BAMBU_EXE` and `FILAMENT_STUDIO_BAMBU_PROFILES` to absolute paths. The latter is the `BBL` folder containing the machine, process, and filament folders.

The app creates an editable 3MF and runs a trial slice to check the model and prime tower footprint and the planned color changes. It doesn’t deliver the trial G-code.

</details>

## Compare print options

When an alternate proof is ready, **Compare options** shows it next to the current design. **Use this option** applies one undoable edit. **Keep current** leaves the design unchanged.

## Local API

Use the loopback URL printed at startup. Read [the OpenAPI contract](app/openapi.yaml) at `/openapi.json` on the running app. There’s one project. Start with `GET /v1/project` and use its revision ID as `base` when changing it.

- **Propose a design:** Submit `{base, project, note}` to `POST /v1/design-drafts`. The proof appears under **Compare options** when ready.
- **Import directly:** Upload raw PNG or JPEG bytes to `POST /v1/assets`. Set `project.asset` to the returned ID, update the title, and send the full project with `base` and `"action": "Imported artwork"` to `PUT /v1/project`.
- **Undo or reset:** Send `{base}` to `POST /v1/project/undo` or `POST /v1/project/reset`.
- **Open in Bambu Studio:** Get an installed target from `GET /v1/bambu`. Queue a `bambu` job for that target and the current revision, then send `{jobId}` to `POST /v1/bambu/open` after it succeeds.

<details>
<summary>Download a recovery ZIP with JavaScript, Python, or curl</summary>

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

</details>

Revisions, originals, and job files live under `app/data`. In Pinokio, **Reset dependencies** clears installed packages and the client build. **Update** pulls from the configured upstream and rebuilds the app.

## Credits

- [Kromacut](https://github.com/vycdev/Kromacut) for calibration, color conversion, and color-difference code.
- [Delicate Arch](https://npgallery.nps.gov/AssetDetail/26804909-155d-451f-671d-047b2f70d54b) by Neal Herbert / National Park Service (public domain).
- [Mona Lisa](https://commons.wikimedia.org/wiki/File:Mona_Lisa.jpg) by Leonardo da Vinci, Musée du Louvre reproduction via Wikimedia Commons (PD-Art).
- [DM Sans](https://github.com/googlefonts/dm-fonts) and [Fraunces](https://github.com/undercasetype/Fraunces) (SIL Open Font License).
- Bambu Lab for the Bambu Studio interface shown in the walkthrough. Filament Studio is independent.

[AGPL-3.0 license](LICENSE) · [Third-party notices](app/THIRD_PARTY.md)

<details>
<summary>Estimates and development checks</summary>

The app estimates optical blending and density from reference values. Cost covers part material; the time range includes estimated filament swaps. [Bambu PLA Basic swatches](https://store.bblcdn.eu/s8/default/903b60b06ac142e9b1b49ad53cfa4c82/Bambu_PLA_Basic_Hex_Code.pdf) · [Bambu PLA Matte swatches](https://store.bblcdn.eu/s8/default/f131f643495b417197832b291fc7b068/Bambu_PLA_Matte_Hex_Code.pdf)

From `app`, run `npm run build`, then `node --import tsx --test test/*.test.mjs`. The handoff test uses the local slicer when available and does not send a print.

</details>
