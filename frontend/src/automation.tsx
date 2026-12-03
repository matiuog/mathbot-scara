import { ArrowRight, ArrowUpRight, CircleCheck, Download, FileUp, Flower2, Magnet, Play, Radar, RotateCcw, Settings2, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { download } from './api'
import type { Axes, Pick, PickReport, Point, Rose, RoseReport, Settings, Status, XY } from './types'
import { Card, Controls, fixed, motionAvailable, Notice, NumberField, Select, Task, type Command, type Run } from './ui'
import { RosePlot, Workspace } from './visuals'

export type Common = {s: Status; config: Settings; cmd: Command; run: Run; apply: (config: Settings)=>Promise<boolean>;
  page: (p:string)=>void}

function ToolRoute({s, config, tool, page}: {s:Status;config:Settings;page:(p:string)=>void} & {tool:'sharpie'|'magnet'}) {
  if (s.tool===tool && s.tcp_valid && s.reference==='valid') return null
  return <><Notice>Para ejecutar, valida la referencia y el TCP de {config.tools[tool].name}.</Notice>
    <button className="text-button" onClick={()=>page('calibracion')}>Ir a calibración <ArrowRight size={14}/></button></>
}

function scene(config:Settings, q:Axes): Point[] {
  const [a,b,c,z] = q.map((v,i)=>i===3?v:v*Math.PI/180)
  const [l1,l2] = config.geometry.links
  const profile = config.tools.sharpie
  const theta = a+b+c+profile.mounting_deg*Math.PI/180
  const y = z+config.geometry.wrist_height
  const elbow: Point = [l1*Math.cos(a),l1*Math.sin(a),y]
  const wrist: Point = [elbow[0]+l2*Math.cos(a+b),elbow[1]+l2*Math.sin(a+b),y]
  const [dx,dy,dz] = profile.tcp
  return [[0,0,y],elbow,wrist,[wrist[0]+dx*Math.cos(theta)-dy*Math.sin(theta),wrist[1]+dx*Math.sin(theta)+dy*Math.cos(theta),y+dz]]
}

export function Drawing({s,config,cmd,run,apply,page}: Common) {
  const [form,setForm] = useState<Rose>(config.rose)
  const [report,setReport] = useState<RoseReport>()
  const [proposed,setProposed] = useState<{params:Rose;preview:RoseReport}>()
  const [imported,setImported] = useState<{csv:string;units:'cm'|'mm'; name:string}>()
  const [comparison,setComparison] = useState<{count:number;rms:number;max:number;points:XY[]}>()
  const [anim,setAnim] = useState<number>()
  const [busy,setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const current = proposed?.preview ?? report
  const valid = motionAvailable(s) && s.reference==='valid' && s.tool==='sharpie' && s.tcp_valid && !s.busy && !s.fault
  const field = (key:keyof Rose,val:number) => {setForm(old=>({...old,[key]:val})); setProposed(undefined); setReport(undefined); setComparison(undefined); setAnim(undefined)}
  async function preview(params=form) {
    setBusy(true)
    const result = await run<RoseReport>('/rose/preview',params)
    setBusy(false)
    setReport(result)
  }
  useEffect(()=> {void preview(config.rose)}, [])
  useEffect(()=>{
    if(anim===undefined || !current?.q || anim>=current.q.length-1) return
    const tick=setTimeout(()=>setAnim(anim+1), 22)
    return ()=>clearTimeout(tick)
  },[anim,current])
  async function optimize() {
    setBusy(true)
    const result = await run<{params:Rose;preview:RoseReport}>('/rose/optimize',form)
    setBusy(false)
    setProposed(result)
    setAnim(undefined)
  }
  async function compare(file=imported) {
    if (!file) return
    setComparison(await run('/rose/compare',{params:form, csv:file.csv, units:file.units}))
  }
  function exportCSV(angles=false) {
    if(!report) return
    const header = angles?'j1_deg,j2_deg,j3_deg,z_mm,arco_mm,t_segmento_s':'x_mm,y_mm,z_tcp_mm,arco_mm,t_segmento_s'
    const z=(s.mode==='physical'?config.physical.paper_surface_mm??config.paper.surface:config.paper.surface)+config.paper.pen_down_height
    const lines=report.points.map((p,i)=>[...(angles?(report.q?.[i]??[]):[...p,z]),report.arc[i].toFixed(6),
      report.t === null ? '' : ((report.t[i]-(report.t[i-1]??0)).toFixed(5))].join(','))
    download(angles?'rosa_articulaciones.csv':'rosa_cartesiana.csv',[header,...lines].join('\n'),'text/csv;charset=utf-8')
  }
  const invalid = current?.error?.match(/Punto (\d+)/)
  const frames = !s.busy && anim!==undefined && current?.q ? scene(config,current.q[anim]) : undefined
  const plans = s.busy || s.activity==='Rosa polar' ? undefined : current?.approach
  return <div className="content-grid">
    <div className="stack"><Workspace config={config} status={s} rose={current?.points} extra={comparison?.points} invalid={invalid?Number(invalid[1])-1:undefined} plans={plans} frames={frames}/>
      <div className="split"><Card title="Rosa original" subtitle="A = 86.97 mm · B = 117.84 mm" icon={<Flower2 size={17}/>}>{current ? <RosePlot points={current.original}/> : <p className="muted">Valida para mostrar el modelo.</p>}</Card>
        <Card title="Validación" icon={<CircleCheck size={17}/>}>
          {current?.valid ? <><Notice tone="good">{s.mode==='physical'?'Trayectoria validada en el modelo físico configurado.':'Trayectoria validada en el modelo nominal.'}</Notice><dl className="data-list"><div><dt>Longitud de arco</dt><dd>{fixed(current.arc.at(-1))} mm</dd></div><div><dt>Tiempo del trazo</dt><dd>{fixed(current.duration)} s</dd></div><div><dt>Consignas</dt><dd>{current.points.length}</dd></div></dl></> :
            <Notice tone={current?'error':'info'}>{current?.error ?? 'Genera la vista previa para validar el recorrido.'}</Notice>}
          <div className="buttons"><button disabled={!current?.q || !current.valid || s.busy} onClick={()=>setAnim(0)}><Play size={14}/> Animar vista previa</button></div>
        </Card></div>
      <Card title="CSV y reporte" icon={<Download size={17}/>}>
        <div className="buttons"><button disabled={!report} onClick={()=>exportCSV()}>CSV cartesiano</button><button disabled={!report?.q} onClick={()=>exportCSV(true)}>CSV articular</button>
          <button disabled={!report} onClick={()=>download('validacion_rosa.json',JSON.stringify({parametros:form, papel:config.paper, validacion:report, ejecucion:s.activity==='Rosa polar'?{etapa:s.stage,progreso:s.progress,puntos:s.draw_count,tiempo_s:s.elapsed,fuente:s.source}:null},null,2),'application/json')}>Reporte JSON</button></div>
        <div className="buttons"><button onClick={async()=>{const data=await run<{csv:string;units:'cm'}>('/rose/reference'); if(data){const item={...data,name:'waypoints_rosa.csv'};setImported(item);await compare(item)}}}>Comparar CSV de MATLAB</button>
          <button onClick={()=>fileRef.current?.click()}><FileUp size={15}/> Importar CSV</button>
          <input ref={fileRef} type="file" accept=".csv,text/csv" hidden onChange={async e=>{const file=e.target.files?.[0];if(file){setImported({csv:await file.text(),units:'cm',name:file.name});setComparison(undefined)}e.target.value=''}}/></div>
        {imported && <div className="field-grid two"><Select label={imported.name} value={imported.units} items={ [['cm','Centímetros'],['mm','Milímetros']]} set={v=>{setImported({...imported,units:v as 'cm'|'mm'}); setComparison(undefined)}}/>
          <button className="align-end" onClick={()=>void compare()}>Comparar curvas</button></div>}
        {comparison && <p className="muted">{comparison.count} puntos · error RMS {fixed(comparison.rms,3)} mm · máximo {fixed(comparison.max,3)} mm.</p>}
      </Card></div>
    <div className="stack"><Card title="Parámetros de dibujo" subtitle="Rosa anisótropa · 3 pétalos" icon={<Flower2 size={17}/>}>
      <ToolRoute s={s} config={config} tool="sharpie" page={page}/>
      <div className="field-grid two">
        <NumberField label="Escala" value={form.scale} set={v=>field('scale',v)} min={0.01} step={.01}/>
        <Select label="Fase" value={String(form.phase)} set={v=>field('phase',Number(v))} items={ [['60','60° · Avance I'],['59.8','59.8° · MATLAB']]}/>
        <NumberField label="Centro X" unit="mm" value={form.x} set={v=>field('x',v)}/><NumberField label="Centro Y" unit="mm" value={form.y} set={v=>field('y',v)}/>
        <NumberField label="Rotación global" unit="°" value={form.rotation} set={v=>field('rotation',v)}/><NumberField label="Consignas" value={form.count} set={v=>field('count',v)} step={1} min={60} max={1800}/>
        <NumberField label="Velocidad" unit="mm/s" value={form.speed} set={v=>field('speed',v)}/><NumberField label="Aceleración" unit="mm/s²" value={form.acceleration} set={v=>field('acceleration',v)}/>
        <NumberField label="Orientación TCP" unit="°" value={form.orientation} set={v=>field('orientation',v)}/>
      </div>
      <div className="buttons"><button disabled={busy} onClick={()=>void preview()}><CircleCheck size={15}/> {busy?'Validando…':'Validar trayectoria'}</button>
        <button disabled={busy || s.busy} onClick={()=>void optimize()}><Sparkles size={15}/> Optimizar posición y escala</button></div>
      {proposed && <><Notice tone="good">Escala {fixed(proposed.params.scale,4)} · centro ({fixed(proposed.params.x)}, {fixed(proposed.params.y)}) mm.</Notice>
        <div className="buttons"><button className="primary" onClick={()=>{setForm(proposed.params);setReport(proposed.preview);setComparison(undefined);setProposed(undefined);setAnim(undefined)}}>Aplicar propuesta</button>
          <button onClick={()=>{setProposed(undefined);setAnim(undefined)}}>Descartar</button></div></>}
      <div className="buttons"><button disabled={s.busy || busy} onClick={()=>void apply({...config,rose:form})}>Guardar parámetros</button>
        <button disabled={s.busy || busy} onClick={async()=>{const defaults=await run<Settings>('/config/defaults');if(defaults){setForm(defaults.rose);setProposed(undefined);setComparison(undefined);setAnim(undefined);await preview(defaults.rose)}}}><RotateCcw size={14}/> Restaurar modelo original</button></div>
      <button className="primary" disabled={!valid || !report?.valid || !!proposed || busy} onClick={()=>void run('/rose/run',form)}><Play size={15}/> {s.mode==='physical'?'Ejecutar en el MathBot':'Ejecutar dibujo simulado'}</button>
      <button className="text-button" onClick={()=>page('calibracion')}>Ajustar papel y altura del Sharpie <ArrowUpRight size={14}/></button>
    </Card><Task s={s} cmd={cmd}/></div>
  </div>
}

export function Sorting({s,config,cmd,run,apply,page}: Common) {
  const [form,setForm] = useState<Pick>(config.pick)
  const [report,setReport] = useState<PickReport>()
  const [calculated,setCalculated] = useState<Point>()
  const [secs,setSecs] = useState(3)
  const [pending,setPending] = useState(false)
  const [release,setRelease] = useState(false)
  const ready=motionAvailable(s) && s.reference==='valid' && s.tool==='magnet' && s.tcp_valid && !s.busy && !s.fault && !s.magnet
  const edit = <K extends keyof Pick>(key:K,value:Pick[K])=>{setForm(x=>({...x,[key]:value}));setReport(undefined);setCalculated(undefined)}
  const numeric: [keyof Pick,string,string][] = [['angle','Ángulo de giro','°'],['detect_height','Altura de detección','mm'],['lift_height','Altura de traslado','mm'],
    ['release_height','Altura de liberación','mm'],['approach_speed','Velocidad de recogida','mm/s'],['transfer_speed','Velocidad de traslado','mm/s'],
    ['detection_s','Lectura estable','s'],['settle_s','Estabilización','s'],['release_s','Espera de liberación','s'],
    ['hold_s','Tiempo máximo del imán','s'],['sample_mass_g','Masa de la muestra','g'],['payload_radius','Radio de la carga','mm'],['payload_height','Altura de la carga','mm'],['cycles','Máximo de ciclos','']]
  const stations={detection:report?.detection??form.detection??undefined, drop:report?.drop??form.drop??calculated}
  async function preview() {
    setPending(true)
    setReport(await run<PickReport>('/pick/preview',form))
    setPending(false)
  }
  const sample = {steel:'Acero apto',nonferrous:'Metal no ferromagnético',clear:'Sin detección',unknown:'Sensor sin lectura'}
  return <div className="content-grid">
    <div className="stack"><Workspace config={{...config,pick:form}} status={s} plans={s.activity==='Clasificación'?undefined:report?.plans} stations={stations}/>
      <div className="split"><Card title="Inductivo" icon={<Radar size={17}/>} action={<span className={'chip '+(s.sensor===true?'green':s.sensor===null?'amber':'')}>{s.sensor===null?'Desconocido':s.sensor?'Metal detectado':'Sin detección'}</span>}>
        <dl className="data-list"><div><dt>Lectura digital</dt><dd>{s.sensor_raw==null?'—':s.sensor_raw?'1':'0'}</dd></div><div><dt>Fuente</dt><dd>{s.mode==='simulation'?'Simulador':'Monitor serial'}</dd></div></dl>
        {s.mode==='simulation' && <Select label="Muestra en la estación" value={s.sensor_case} set={scenario=>void cmd('scenario',{scenario})} items={Object.entries(sample)}/>}
        <div className="buttons"><button disabled={s.busy || (s.mode==='physical' && !s.motion_link)} onClick={()=>void cmd('sensor_test')}>Probar sensor</button></div>
      </Card><Card title="Electroimán" icon={<Magnet size={17}/>} action={<span className={'chip '+(s.magnet?'amber':'')}>{s.magnet===null?'No disponible':s.magnet?'Activo':'Apagado'}</span>}>
        <dl className="data-list"><div><dt>Restan</dt><dd>{fixed(s.magnet_remaining)} s</dd></div><div><dt>{s.mode==='physical'?'Traslados ordenados':'Traslados simulados'}</dt><dd>{s.sorted_count}</dd></div></dl>
        <NumberField label="Temporizador de prueba" value={secs} set={setSecs} unit="s" min={.1}/>
        {s.mode==='physical' && s.magnet && <label className="check"><input type="checkbox" checked={release}
          onChange={e=>setRelease(e.target.checked)}/> Confirmo que la pieza tiene apoyo</label>}
        <div className="buttons"><button disabled={!ready || (s.mode==='physical' && s.magnet===null)} onClick={()=>void cmd('magnet_on',{seconds:secs})}>Activar para prueba</button>
          <button disabled={!s.magnet || s.busy || (s.mode==='physical' && !release)} onClick={()=>void cmd('magnet_off',{confirmed:release})}>Desactivar</button></div>
      </Card></div>
      <Task s={s} cmd={cmd}/>
    </div>
    <div className="stack"><Card title="Recogida y traslado" subtitle="Detección, recogida y depósito" icon={<Settings2 size={17}/>}>
      <ToolRoute s={s} config={config} tool="magnet" page={page}/>
      <div className="field-grid two"><Select label="Sentido" value={form.direction} set={v=>edit('direction',v as Pick['direction'])} items={ [['ccw','Antihorario'],['cw','Horario']]}/>
        <Select label="Traslado" value={form.strategy} set={v=>edit('strategy',v as Pick['strategy'])} items={ [['arc','Arco cartesiano'],['j1','Solo J1 · J2 fijo']]}/></div>
      {(['pick','detection','drop'] as const).map((key,i)=><details key={key} open={i===0}>
        <summary>{['Posición de recogida','Posición de detección','Posición de depósito'][i]}</summary>
        <div className="field-grid three">{['X','Y','Z'].map((axis,n)=><NumberField key={axis} label={axis} unit="mm" value={form[key]?.[n]??NaN}
          set={v=>edit(key,(form[key]??form.pick).map((a,j)=>j===n?v:a) as Point)}/>)}</div>
        <div className="buttons"><button disabled={!s.pose} onClick={()=>{if(!s.pose)return;let point=s.pose;if(key==='detection'&&s.q&&s.tool==='magnet'){const profile=config.tools.magnet; const angle=(s.q[0]+s.q[1]+s.q[2]+profile.mounting_deg)*Math.PI/180;const delta=profile.sensor!.map((v,n)=>v-profile.tcp[n]);point=[point[0]+delta[0]*Math.cos(angle)-delta[1]*Math.sin(angle),point[1]+delta[0]*Math.sin(angle)+delta[1]*Math.cos(angle),point[2]+delta[2]]}edit(key,point)}}>Tomar posición actual</button>
          {key!=='pick' && <button onClick={()=>edit(key,null)}>Usar cálculo automático</button>}</div>
      </details>)}
      <div className="field-grid two">{(['X','Y'] as const).map((axis,i)=><NumberField key={axis} label={'Centro '+axis} unit="mm" value={form.center[i]}
        set={v=>edit('center',form.center.map((a,j)=>i===j?v:a) as XY)}/>)}</div>
      <details><summary>Velocidades, alturas y temporizadores</summary><div className="field-grid two">{numeric.map(([key,label,unit])=>
        <NumberField key={key} label={label} unit={unit} value={form[key] as number} set={v=>edit(key,v)}/>)}</div></details>
      <label className="check"><input type="checkbox" checked={form.qualified_sample} onChange={e=>edit('qualified_sample',e.target.checked)}/> Confirmo que la muestra es apta para agarre magnético</label>
      <div className="buttons"><button onClick={async()=>{const result=await run<{drop:Point}>('/pick/destination',form);setCalculated(result?.drop)}}>Calcular destino ({form.angle}°)</button>
        <button disabled={s.busy} onClick={()=>void apply({...config,pick:form})}>Guardar posiciones y ciclo</button></div>
      {(calculated ?? report?.drop) && <p className="muted">Depósito ({(calculated ?? report?.drop)?.map(v=>fixed(v)).join(', ')}) mm.</p>}
      <div className="buttons"><button disabled={pending || s.busy} onClick={()=>void preview()}><CircleCheck size={15}/> {pending?'Validando…':'Previsualizar ciclo'}</button></div>
      {report && <Notice tone="good">{s.mode==='physical'?'Plan físico validado':'Ciclo validado en simulación'} · {fixed(report.duration)} s · retención estimada {fixed(report.hold_required)} s.</Notice>}
      {!config.geometry.z_enabled && <Notice>El traslado necesita un mecanismo de elevación o separación verificado.</Notice>}
      <div className="buttons"><button className="primary" disabled={!ready || !report} onClick={()=>void run('/pick/run',{params:form,cycles:1})}><Play size={14}/>{s.mode==='physical'?' Ejecutar ciclo físico':' Ejecutar ciclo simulado'}</button>
        <button disabled={!ready || !report} onClick={()=>void run('/pick/run',{params:form,cycles:form.cycles})}>Repetir hasta {form.cycles}</button></div>
      {s.last_cycle && <p className="muted">{s.last_cycle}</p>}
      <Controls status={s} cmd={cmd}/>
    </Card></div>
  </div>
}
