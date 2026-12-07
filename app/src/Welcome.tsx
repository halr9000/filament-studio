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
          <h1>Turn pictures into 3D-printed art</h1>
          <p>Start with a favorite photo or illustration. Try different filament colors and framing, and see how they look before you print.</p>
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
        <p className="welcome-compat">Built for Bambu Studio and Bambu Lab printers. For other printers, use the model and color-change guide in a compatible slicer.</p>
      </div>
    </main>
  </>
}
