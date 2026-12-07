import { ArrowRight, ClipboardPaste, ImagePlus, Layers3 } from 'lucide-react'
import { exampleIds, examples, type ExampleId } from '../shared/examples'
import './welcome.css'

export function Welcome({ready,busy,opening,error,onExample,onUpload,onPaste,onContinue}:{
  ready:boolean;busy:boolean;opening?:ExampleId;error:string;onExample:(id:ExampleId)=>void;
  onUpload:()=>void;onPaste:()=>void;onContinue:()=>void
}) {
  return <>
    <header className="toolbar welcome-toolbar">
      <div className="app-title"><Layers3 size={20} aria-hidden="true"/> Filament Studio</div>
      <button type="button" className="quiet" onClick={onContinue} disabled={!ready || busy}>
        Continue to editor <ArrowRight size={15} aria-hidden="true"/>
      </button>
    </header>
    <main className="welcome">
      <div className="welcome-content">
        <header className="welcome-lead">
          <h1>Filament painting</h1>
          <p>Stack thin layers of colored filament to turn an image into a flat relief. The thickness of each color changes how much of the layers below show through.</p>
          <div className="welcome-actions">
            <button type="button" className="button primary" disabled={!ready || busy} onClick={onUpload}>
              <ImagePlus size={17} aria-hidden="true"/> Upload image
            </button>
            <button type="button" className="button ghost" disabled={!ready || busy} onClick={onPaste}>
              <ClipboardPaste size={17} aria-hidden="true"/> Paste image
            </button>
          </div>
          {error && <p className="welcome-error" role="alert">{error}</p>}
        </header>
        <section className="welcome-samples" aria-label="Examples">
          {exampleIds.map(id=>{
            const item=examples[id]
            return <button type="button" key={id} className="welcome-example" disabled={!ready || busy} onClick={()=>onExample(id)}
              aria-label={'Try '+item.title+' '+item.kind.toLowerCase()+' example'}>
              <span className="welcome-pair">
                <span><img src={'/examples/'+id+'-source.webp'} alt="" /><span>Original</span></span>
                <span><img src={'/examples/'+id+'-proof.webp'} alt="" /><span>Print proof</span></span>
              </span>
              <span className="welcome-caption"><span><strong>{item.title}</strong><small>{item.kind}</small></span>
                <span className="welcome-try">{opening===id?'Opening…':'Try example'} <ArrowRight size={17} aria-hidden="true"/></span>
              </span>
            </button>
          })}
        </section>
        <p className="welcome-compat"><strong>Compatibility.</strong> Runs locally in your browser. The Bambu Studio handoff targets P1S, X1 Carbon, A1, and A1 mini with a 0.4 mm nozzle, PLA, and Textured PEI. Tested on Windows; macOS and Linux handoff are unverified.</p>
      </div>
    </main>
  </>
}
