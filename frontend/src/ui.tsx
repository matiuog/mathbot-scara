import { Activity, ArrowRight, CircleAlert, CircleCheck, Clock3, Pause, Play, Square, Terminal, Workflow } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Log, Settings, Status } from './types'

export type Run = <T>(path: string, data?: unknown, method?: string) => Promise<T | undefined>
export type Command = (action: string, options?: Record<string, unknown>) => Promise<Status | undefined>

export function Card({title, subtitle, icon, action, children, className=''}:
  {title: string; subtitle?: string; icon?: ReactNode; action?: ReactNode; children: ReactNode; className?: string}) {
  return <section className={'card '+className}><div className="card-head"><div className="head-label">{icon}<div><h2>{title}</h2>{subtitle&&<p>{subtitle}</p>}</div></div>{action}</div><div className="card-body">{children}</div></section>
}

export function Notice({children, tone='warning'}: {children: ReactNode; tone?: 'warning'|'error'|'good'|'info'}) {
  return <div className={'notice '+tone}>{tone === 'good' ? <CircleCheck size={17}/> : <CircleAlert size={17}/>}<span>{children}</span></div>
}

export function NumberField({label, value, set, unit, step='any', min, max, disabled=false}:
  {label: string; value: number; set: (n: number) => void; unit?: string; step?: 'any' | number; min?: number; max?: number; disabled?: boolean}) {
  return <label className="field"><span>{label}</span><div><input type="number" aria-label={label} step={step} min={min} max={max} disabled={disabled} value={Number.isFinite(value) ? value : ''} onChange={e => set(e.target.value === '' ? NaN : Number(e.target.value))}/>{unit && <small>{unit}</small>}</div></label>
}

export function Select({label, value, set, items}: {label: string; value: string; set: (s: string) => void; items: [string, string][]}) {
  return <label className="field"><span>{label}</span><select value={value} onChange={e => set(e.target.value)}>{items.map(([v, text]) => <option key={v} value={v}>{text}</option>)}</select></label>
}

export function Controls({status: s, cmd}: {status: Status; cmd: Command}) {
  return <div className="buttons">
    <button disabled={!s.busy || !!s.gate || !!s.carrying} onClick={() => void cmd(s.pause?'resume':'pause')}>
      {s.pause ? <Play size={15}/> : <Pause size={15}/>} {s.pause ? 'Reanudar' : s.mode==='physical' ? 'Pausa segura' : 'Pausar'}</button>
    <button disabled={!s.busy} onClick={() => void cmd('cancel')}><Square size={14}/> Cancelar</button>
    {s.gate && <button className="primary" onClick={() => void cmd('pen_confirm', {confirmed: true})}><CircleCheck size={16}/> Confirmar maniobra del Sharpie</button>}
  </div>
}

export const motionAvailable = (s:Status) => s.connected && (s.mode==='simulation' || s.armed)
export const fixed = (v: number | null | undefined, digits = 1) => v == null ? '—' : v.toFixed(digits)
export const refLabel = (s: Status) => s.reference === 'valid' ? 'Validada' : s.reference === 'set' ? 'Por validar' : 'Pendiente'
export const sensorLabel = (s: Status) => s.sensor === null ? 'Sin lectura' : s.sensor ? 'Metal detectado' : 'Sin detección'

export function Events({events, max=7}: {events: Log[]; max?: number}) {
  return <div className="event-list">{events.length ? events.slice(0,max).map((e, i) =>
    <div className="event" key={e.t+e.message+i}><time>{new Date(e.t).toLocaleTimeString('es-SV',{hour12:false,timeZone:'America/El_Salvador'})}</time><i className={e.level}/><span>{e.message}</span></div>) :
    <p className="muted">A la espera de eventos del controlador.</p>}</div>
}

export function Task({s, cmd}: {s: Status; cmd: Command}) {
  return <Card title="Actividad" icon={<Workflow size={17}/>} action={<span className={'chip '+(s.busy?'green':'')}>{s.busy ? s.pause ? 'En pausa' : 'En curso' : 'En espera'}</span>}>
    <div className="task-row"><p>{s.activity ?? 'Sin tarea activa'}</p><strong>{Math.round(s.progress*100)}%</strong></div>
    <div className="progress" role="progressbar" aria-label="Progreso" aria-valuenow={Math.round(s.progress*100)}><i style={{width:s.progress*100+'%'}}/></div>
    <p className="muted stage">{s.stage}</p>
    <div className="task-time"><Clock3 size={14}/>{fixed(s.elapsed)} s transcurridos{ s.remaining != null && <> · {fixed(s.remaining)} s restantes</>}</div>
    {s.draw_total > 0 && <div className="task-time">Punto {s.draw_count} de {s.draw_total}</div>}
    <Controls status={s} cmd={cmd}/>
  </Card>
}

export function Dashboard({s, config, events, page, children}: {s: Status; config: Settings; events: Log[]; page: (p: string) => void; children:ReactNode}) {
  return <>
    <div className="metric-strip">
      <div className="card metric-card"><div className="metric-title"><Activity size={17}/> POSICIÓN TCP <span className="chip">{s.source}</span></div><div className="metric-values">
        {['X','Y','Z'].map((axis,i)=><div key={axis}><small>{axis}</small><strong>{fixed(s.pose?.[i])}</strong><span>mm</span></div>)}</div></div>
      <div className="card metric-card"><div className="metric-title"><Workflow size={17}/> ARTICULACIONES</div><div className="metric-values">
        {['J1','J2','J3','Z'].map((axis,i)=><div key={axis}><small>{axis}</small><strong>{fixed(s.q?.[i])}</strong><span>{i===3?'mm':'°'}</span></div>)}</div></div>
    </div>
    {children}
    <div className="dashboard-info">
      <Card title="Resumen del sistema" icon={<Activity size={17}/>}>
        <dl className="data-list"><div><dt>Velocidad global</dt><dd>{s.speed}%</dd></div><div><dt>Límites de software</dt><dd>{s.reference === 'valid' ? s.mode==='simulation'?'Activos en simulación':'Activos en el Arduino' : 'Referencia pendiente'}</dd></div><div><dt>Finales de carrera</dt><dd>{s.endstops}</dd></div><div><dt>Herramienta / TCP</dt><dd>{config.tools[s.tool].name} / {s.tcp_valid ? 'validado' : 'pendiente'}</dd></div></dl>
      </Card>
      <Card title="Eventos recientes" icon={<Terminal size={17}/>} action={<button className="text-button" onClick={() => page('diagnostico')}>Ver monitor <ArrowRight size={14}/></button>}>
        <Events events={events} max={3}/>
      </Card>
    </div>
  </>
}
