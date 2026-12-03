import { Activity, Cable, CircleCheck, ClipboardList, Download, FileUp, Gauge, HardDrive, Pencil, Power, RotateCcw, ShieldCheck, SlidersHorizontal, Terminal, Unplug, Wrench } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { download } from './api'
import type { Common } from './automation'
import type { Axes, Log, Paper, Physical, Point, Settings, Tool, ToolName, XY } from './types'
import { Card, Events, motionAvailable, Notice, NumberField, refLabel, Select, sensorLabel } from './ui'
import { ReferenceDrawing, SideView } from './visuals'

export function Calibration({s,config,cmd,apply}: Common) {
  const [reference,setReference] = useState<Axes>(s.q ?? (s.mode==='physical' ? [NaN,NaN,NaN,NaN] : config.geometry.home))
  const [aligned,setAligned] = useState(false)
  const [observed,setObserved] = useState(false)
  const [tool,setTool] = useState<ToolName>(s.tool)
  const [empty,setEmpty] = useState(false)
  const [profile,setProfile] = useState<Tool>(config.tools[s.tool])
  const [paper,setPaper] = useState<Paper>(config.paper)
  const [checked,setChecked] = useState(false)
  const simulation = s.mode==='simulation'
  const ready = motionAvailable(s)&&!s.busy&&!s.fault
  const physicalKey = s.tool==='sharpie'?'sharpie_tcp':'magnet_tcp'
  const p = config.physical
  const blank:Point=[NaN,NaN,NaN]
  const configuredTool = simulation ? config.tools[s.tool] : {...config.tools[s.tool], tcp:p[physicalKey]??blank,
    sensor:s.tool==='magnet'?(p.sensor_tcp??blank):null}
  const configuredPaper = simulation ? config.paper : {...config.paper,surface:p.paper_surface_mm??NaN}
  const safe = (s.pose?.[2] ?? -Infinity) >= configuredPaper.surface+config.tools[s.tool].safety_height
  const hasZ= !simulation || config.geometry.z_enabled
  useEffect(()=>{setProfile(configuredTool);setPaper(configuredPaper);setChecked(false)},[config,s.tool,s.mode])
  const validTcp = profile.tcp.every(Number.isFinite) && Number.isFinite(paper.surface) &&
    (!profile.sensor || profile.sensor.every(Number.isFinite))
  function draftTool():Settings {
    if (simulation) return {...config,paper,tools:{...config.tools,[s.tool]:profile}}
    const physical = {...p,[physicalKey]:profile.tcp,paper_surface_mm:paper.surface,
      ...(profile.sensor ? {sensor_tcp:profile.sensor} : {})}
    const tools = {...config.tools,[s.tool]:{...profile,tcp:config.tools[s.tool].tcp,sensor:config.tools[s.tool].sensor}}
    return {...config,physical,tools,paper:{...paper,surface:config.paper.surface}}
  }
  const setP = (key:keyof Paper,v:number)=>setPaper(p=>({...p,[key]:v}))
  const setT = (key:keyof Tool,v:number|Point)=>setProfile(p=>({...p,[key]:v}))
  async function testContact() {
    if (!s.pose) return
    if (!await apply(draftTool())) return
    await cmd('tcp_contact')
  }
  return <div className="content-grid balanced">
    <div className="stack"><Card title="Referencia manual" subtitle="Calibración de ejes sin finales de carrera" icon={<ClipboardList size={18}/>} action={<span className={'chip '+(s.reference==='valid'?'green':'amber')}>{refLabel(s)}</span>}>
      {!simulation && <Notice tone="info">Prepara una postura conocida con el área libre. El Arduino asigna esos valores a los contadores sin hacer homing. El origen registrado también se usa como reposo físico.</Notice>}
      <ReferenceDrawing/>
      <ol className="steps">
        <li><b>Identifica la postura de referencia</b><p>Introduce los ángulos relativos J1, J2 y J3, y la altura Z del carro. La vista muestra la postura nominal.</p></li>
        <li><b>Asigna los contadores</b><p>Establecer referencia asigna la postura actual. Ir al origen desde Control manual ejecuta un desplazamiento.</p></li>
      </ol>
      <div className="field-grid four">{['J1','J2','J3','Z'].slice(0,hasZ?4:3).map((label,i)=>
        <NumberField key={label} label={label} value={reference[i]} set={n=>setReference(old=>old.map((a,j)=>i===j?n:a) as Axes)} unit={i===3?'mm':'°'}/>)}</div>
      <label className="check"><input type="checkbox" checked={aligned} onChange={e=>setAligned(e.target.checked)}/> Confirmo la postura de referencia</label>
      <div className="buttons"><button className="primary" disabled={!ready || !aligned || !reference.every(Number.isFinite)} onClick={()=>void cmd('reference_set',{axes:reference,confirmed:aligned})}><RotateCcw size={15}/> Establecer referencia</button>
        <button disabled={!ready || s.reference!=='set'} onClick={()=>void cmd('reference_test')}><Gauge size={15}/> Probar con movimientos pequeños</button></div>
      <label className="check"><input type="checkbox" checked={observed} onChange={e=>setObserved(e.target.checked)}/> Confirmo los sentidos de los ejes y el retorno a la referencia</label>
      <button disabled={!ready || !observed || !s.calibration_test_done || s.reference!=='set'} onClick={()=>void cmd('reference_confirm',{confirmed:observed})}><CircleCheck size={16}/> Validar referencia</button>
      <Notice tone="info">Modo manual. Los límites dependen de la referencia vigente. {s.busy ? s.stage : 'Finales de carrera sin conectar.'}</Notice>
    </Card>
    <Card title="Cambio de herramienta" icon={<Wrench size={17}/>}>
      <Select label="Perfil a instalar" value={tool} set={v=>{setTool(v as ToolName);setEmpty(false)}} items={Object.entries(config.tools).map(([key,entry])=>[key,entry.name])}/>
      <p className="muted">1. Lleva el brazo a reposo. 2. Libera cualquier pieza y desactiva el imán. 3. Asienta la lengüeta contra el tope de J3, instala el pasador con clip y confirma el perfil.</p>
      <label className="check"><input type="checkbox" checked={empty} onChange={e=>setEmpty(e.target.checked)}/> Brazo libre de carga y cabezal instalado</label>
      <div className="buttons"><button disabled={!ready || !!s.magnet || s.reference!=='valid'} onClick={()=>void cmd('rest',{speed:18})}>Ir a reposo</button>
        <button className="primary" disabled={!ready || !empty || !safe || !!s.magnet} onClick={()=>void cmd('tool',{tool,confirmed:empty})}>Confirmar herramienta</button></div>
    </Card></div>
    <div className="stack"><Card title="TCP y altura de trabajo" subtitle={config.tools[s.tool].name} icon={<Pencil size={17}/>} action={<span className={'chip '+(s.tcp_valid?'green':'amber')}>{s.tcp_valid?'TCP validado':'TCP pendiente'}</span>}>
      <div className="side-inset"><SideView config={{...config, paper:{...paper,surface:Number.isFinite(paper.surface)?paper.surface:0}, geometry:{...config.geometry,wrist_height:simulation?config.geometry.wrist_height:p.wrist_height_mm??config.geometry.wrist_height}}} frames={s.frames}/></div>
      <p className="muted">Mide la punta o la cara activa respecto a la muñeca. La altura de la superficie y la de la muñeca comparten el mismo plano de referencia. El espesor de la tabla se registra por separado.</p>
      <div className="field-grid three">{['X','Y','Z'].map((axis,i)=><NumberField key={axis} label={'TCP '+axis} unit="mm" value={profile.tcp[i]} set={v=>setT('tcp',profile.tcp.map((n,j)=>i===j?v:n) as Point)}/>)}</div>
      {profile.sensor&&<div className="field-grid three">{['X','Y','Z'].map((axis,i)=><NumberField key={axis} label={'Sensor '+axis} unit="mm" value={profile.sensor![i]} set={v=>setT('sensor',profile.sensor!.map((n,j)=>i===j?v:n) as Point)}/>)}</div>}
      <div className="field-grid two">
        <NumberField label="Orientación de montaje" unit="°" value={profile.mounting_deg} set={v=>setT('mounting_deg',v)}/>
        <NumberField label="Altura de trabajo del TCP" unit="mm" value={profile.work_height} set={v=>setT('work_height',v)}/>
        <NumberField label="Separación de seguridad TCP" unit="mm" value={profile.safety_height} set={v=>setT('safety_height',v)}/>
        {s.tool==='sharpie' && <><NumberField label="Profundidad de inserción" unit="mm" value={profile.insertion_depth??NaN} set={v=>setProfile(p=>({...p,insertion_depth:Number.isFinite(v)?v:null}))}/>
          <NumberField label="Inclinación del Sharpie" unit="°" value={profile.sharpie_angle} set={v=>setT('sharpie_angle',v)}/></>}
        <NumberField label="Altura del papel" unit="mm" value={paper.surface} set={v=>setP('surface',v)}/>
        <NumberField label="Contacto sobre el papel" unit="mm" value={paper.pen_down_height} set={v=>setP('pen_down_height',v)}/>
        <NumberField label="Separación del Sharpie" unit="mm" value={paper.pen_up_height} set={v=>setP('pen_up_height',v)}/>
        <NumberField label="Separación mínima" unit="mm" value={paper.safe_clearance} set={v=>setP('safe_clearance',v)}/>
      </div>
      <details><summary>Geometría del papel y de la tabla</summary><div className="field-grid two">
        {([['x','Esquina X'],['y','Esquina Y'],['width','Ancho'],['height','Largo'],['margin','Margen']] as [keyof Paper,string][]).map(([k,label])=>
          <NumberField key={k} label={label} unit="mm" value={paper[k]??NaN} set={v=>setP(k,v)}/>)}
        <NumberField label="Altura de la base" unit="mm" value={paper.base_height??NaN} set={v=>setPaper(old=>({...old,base_height:Number.isFinite(v)?v:null}))}/>
        <NumberField label="Espesor de la tabla" unit="mm" value={paper.board_thickness??NaN} set={v=>setPaper(old=>({...old,board_thickness:Number.isFinite(v)?v:null}))}/>
      </div></details>
      <div className="buttons"><button disabled={s.busy || !validTcp} onClick={()=>void apply(draftTool())}>Guardar geometría y TCP</button>
        <button disabled={!ready || !hasZ || !validTcp || s.reference!=='valid'} onClick={()=>void testContact()}>Probar aproximación lenta</button></div>
      <label className="check"><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)}/> {simulation?'Confirmo que comprobé el TCP y el primer contacto en simulación':'Confirmo que medí el TCP y comprobé el contacto del cabezal instalado'}</label>
      <div className="buttons"><button className="primary" disabled={!ready || s.reference!=='valid' || !checked || !validTcp || JSON.stringify(profile)!==JSON.stringify(configuredTool) || JSON.stringify(paper)!==JSON.stringify(configuredPaper)}
        onClick={()=>void cmd('tcp_confirm',{confirmed:checked})}><CircleCheck size={16}/> Validar TCP</button>
        {s.tool==='sharpie' && <button disabled={!ready || !s.tcp_valid || !hasZ} onClick={()=>void cmd('tcp_stroke')}>Probar línea corta</button>}
        <button disabled={!ready || s.reference!=='valid'} onClick={()=>void cmd('rest',{speed:14})}>Retirar a reposo</button></div>
    </Card></div>
  </div>
}

export function Hardware({s,config,run,apply}: Common) {
  const [draft,setDraft] = useState<Settings>(config)
  const [raw,setRaw] = useState(JSON.stringify(config,null,2))
  const [parseError,setParseError] = useState('')
  const [restore,setRestore] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(()=>{setDraft(config);setRaw(JSON.stringify(config,null,2));setParseError('')},[config])
  function update(next:Settings) {
    setDraft(next)
    setRaw(JSON.stringify(next,null,2))
    setParseError('')
  }
  async function saveJSON() {
    try {
      const json = JSON.parse(raw) as Settings
      if(await apply(json)) setParseError('')
    } catch {
      setParseError('El archivo debe contener un objeto JSON válido.')
    }
  }
  const g = draft.geometry
  return <div className="content-grid balanced">
    <div className="stack"><Card title="Geometría del simulador" subtitle="Configuración nominal SCARA · grados y milímetros" icon={<SlidersHorizontal size={18}/>}>
      <div className="field-grid two">{['Eslabón L1','Eslabón L2'].map((label,i)=><NumberField key={label} label={label} unit="mm" value={g.links[i]} set={v=>update({...draft, geometry:{...g,links:g.links.map((n,j)=>i===j?v:n) as typeof g.links}})}/>)}
        <NumberField label="Altura de muñeca con Z = 0" value={g.wrist_height} set={v=>update({...draft,geometry:{...g,wrist_height:v}})} unit="mm"/>
        <NumberField label="Margen de singularidad" value={g.singularity_deg} set={v=>update({...draft,geometry:{...g,singularity_deg:v}})} unit="°"/></div>
      <label className="check"><input type="checkbox" checked={g.z_enabled} onChange={e=>update({...draft,geometry:{...g,z_enabled:e.target.checked}})}/> Eje Z habilitado en el simulador</label>
      {['J1','J2','J3','Z'].map((axis,i)=><details key={axis}><summary>{axis} · {g.limits[0][i]} a {g.limits[1][i]} {i===3?'mm':'°'}</summary>
        <div className="field-grid two">{[0,1].map(k=><NumberField key={k} label={k===0?'Límite inferior':'Límite superior'} value={g.limits[k][i]} set={v=>update({...draft,geometry:{...g,limits:g.limits.map((bound,j)=>j===k?bound.map((a,n)=>n===i?v:a):bound) as typeof g.limits}})}/>)}
          {(['speeds','accelerations'] as const).map((key,n)=><NumberField key={key} label={n===0?'Velocidad máxima':'Aceleración máxima'} value={g[key][i]} set={v=>update({...draft,geometry:{...g,[key]:g[key].map((a,j)=>j===i?v:a)}})} unit={i===3?(n===0?'mm/s':'mm/s²'):(n===0?'°/s':'°/s²')}/>)}
        </div></details>)}
      <div className="buttons"><button className="primary" disabled={s.busy} onClick={()=>void apply(draft)}>Guardar geometría</button></div>
    </Card><PhysicalSetup s={s} config={draft} apply={apply} edit={physical=>update({...draft,physical})}/></div>
    <div className="stack"><Card title="Configuración persistente" subtitle="Perfiles, transmisión, zonas, papel y comunicación" icon={<ClipboardList size={17}/>}>
      <label className="field"><span>Editor JSON</span><textarea className="json" aria-label="Editor JSON" spellCheck={false} value={raw} onChange={e=>{setRaw(e.target.value);setParseError('')}}/></label>
      {parseError&&<Notice tone="error">{parseError}</Notice>}
      <div className="buttons"><button className="primary" disabled={s.busy} onClick={()=>void saveJSON()}>Validar y guardar JSON</button>
        <button onClick={()=>download('mathbot_config.json',JSON.stringify(config,null,2),'application/json')}><Download size={15}/> Exportar</button>
        <button onClick={()=>input.current?.click()}><FileUp size={15}/> Importar</button>
        <input ref={input} type="file" accept="application/json,.json" hidden onChange={async e=>{const file=e.target.files?.[0];if(file){setRaw(await file.text());setParseError('')}e.target.value=''}}/></div>
      <p className="muted">En geometría, los obstáculos son cajas 3D con esquinas mínimas y máximas en milímetros. Importar abre una vista editable antes de guardar.</p>
      <label className="check"><input type="checkbox" checked={restore} onChange={e=>setRestore(e.target.checked)}/> Confirmo restaurar el perfil nominal</label>
      <button disabled={!restore || s.busy} onClick={async()=>{const result=await run<Settings>('/config/defaults');if(result&&await apply(result))setRestore(false)}}><RotateCcw size={15}/> Restaurar configuración</button>
    </Card></div>
  </div>
}

const axesLabels = ['J1 · base','J2 · codo','J3 · muñeca','Z · altura']
const pendingAxes:Axes=[NaN,NaN,NaN,NaN]
function PhysicalSetup({s,config,edit,apply}:{s:Common['s'];config:Settings;edit:(p:Physical)=>void;apply:Common['apply']}) {
  const p=config.physical
  const [verified,setVerified]=useState(false)
  const put = <K extends keyof Physical>(key:K,value:Physical[K])=>{edit({...p,[key]:value});setVerified(false)}
  const setAxis=(axis:Axes,index:number,value:number)=>axis.map((old,i)=>i===index?value:old) as Axes
  const span=p.axis_limits??[pendingAxes,pendingAxes]
  const links=p.verified_links??[NaN,NaN]
  const incomplete=[...(p.axis_scale??pendingAxes),...span[0],...span[1],...links,p.wrist_height_mm,p.paper_surface_mm]
    .some(v=>v==null || !Number.isFinite(v))
  return <Card title="Perfil físico del MathBot" subtitle="UNO · CNC Shield V3 · X/Y/A/Z" icon={<HardDrive size={18}/>}>
    <dl className="data-list"><div><dt>STEP / DIR</dt><dd>J1 2/5 · J2 3/6 · J3 12/13 · Z 4/7</dd></div><div><dt>ENABLE común</dt><dd>D8 · activo bajo</dd></div><div><dt>Referencia</dt><dd>Manual</dd></div></dl>
    <p className="muted">Desde Diagnóstico puedes probar de 1 a 50 pulsos. Divide los pulsos enviados entre el desplazamiento medido e incluye el signo. Guarda un margen antes de los topes reales.</p>
    {axesLabels.map((axis,i)=><details key={axis}><summary>{axis}</summary>
      <div className="field-grid two">
        <NumberField label="Pulsos por unidad con signo" unit={i===3?'pulso/mm':'pulso/°'} value={p.axis_scale?.[i]??NaN} set={v=>put('axis_scale',setAxis(p.axis_scale??pendingAxes,i,v))}/>
        <NumberField label="Velocidad máxima física" unit={i===3?'mm/s':'°/s'} value={(p.axis_speeds??[6,8,10,4])[i]} set={v=>put('axis_speeds',setAxis(p.axis_speeds??[6,8,10,4],i,v))}/>
        <NumberField label="Límite físico inferior" value={span[0][i]} set={v=>put('axis_limits',[setAxis(span[0],i,v),span[1]])}/>
        <NumberField label="Límite físico superior" value={span[1][i]} set={v=>put('axis_limits',[span[0],setAxis(span[1],i,v)])}/>
      </div></details>)}
    <div className="field-grid two">{links.map((value,i)=><NumberField key={i} label={`L${i+1} medido`} unit="mm" value={value} set={v=>put('verified_links',links.map((old,j)=>i===j?v:old) as XY)}/>)}
      <NumberField label="Altura de muñeca en Z = 0" unit="mm" value={p.wrist_height_mm??NaN} set={v=>put('wrist_height_mm',Number.isFinite(v)?v:null)}/>
      <NumberField label="Plano del papel físico" unit="mm" value={p.paper_surface_mm??NaN} set={v=>put('paper_surface_mm',Number.isFinite(v)?v:null)}/>
    </div>
    <details><summary>Sensor y electroimán opcionales</summary><div className="stack compact">
      <p className="muted">Activa tras verificar el circuito y el nivel activo. Para el electroimán, mide el tiempo máximo y el descanso con el soporte montado.</p>
      <Select label="Inductivo acondicionado · A2" value={p.sensor_active??''} items={[['','Deshabilitado'],['low','LOW indica metal'],['high','HIGH indica metal']]} set={v=>{edit({...p,sensor_pin:v?16:null,sensor_active:(v||null) as Physical['sensor_active']});setVerified(false)}}/>
      <Select label="Módulo de electroimán · A1" value={p.magnet_active??''} items={[['','Deshabilitado'],['high','HIGH activa'],['low','LOW activa']]} set={v=>{edit({...p,magnet_pin:v?15:null,magnet_active:(v||null) as Physical['magnet_active']});setVerified(false)}}/>
      {p.magnet_active&&<div className="field-grid two">
        <NumberField label="Máximo encendido" unit="s" value={p.magnet_max_on_s??NaN} set={v=>put('magnet_max_on_s',Number.isFinite(v)?v:null)}/>
        <NumberField label="Descanso mínimo" unit="s" value={p.magnet_cooldown_s??NaN} set={v=>put('magnet_cooldown_s',Number.isFinite(v)?v:null)}/>
      </div>}
    </div></details>
    <label className="check"><input type="checkbox" checked={verified} onChange={e=>setVerified(e.target.checked)}/> Confirmo que los valores corresponden al montaje</label>
    <button className="primary" disabled={s.armed || s.busy || !verified || incomplete || (!!p.magnet_active && (!p.magnet_max_on_s || !p.magnet_cooldown_s))}
       onClick={async()=>{if(await apply(config))setVerified(false)}}>Guardar perfil físico</button>
  </Card>
}

export function Diagnostics({s,config,cmd,run,events}: Common & {events:Log[]}) {
  const [ports,setPorts] = useState<{device:string;description:string}[]>([])
  const [port,setPort] = useState(typeof config.physical.port==='string'?config.physical.port:'')
  const [baud,setBaud] = useState(typeof config.physical.baud==='number'?config.physical.baud:115200)
  const [confirmed,setConfirmed] = useState(false)
  const [passive,setPassive] = useState(false)
  const [power,setPower] = useState(false)
  const [supported,setSupported] = useState(false)
  const [probe,setProbe] = useState(false)
  const [axis,setAxis] = useState('0')
  const [pulses,setPulses] = useState(10)
  const [rearm,setRearm] = useState(false)
  const [tab,setTab] = useState('all')
  const physical = s.mode==='physical'
  async function scan() {
    const found=(await run<typeof ports>('/serial/ports'))??[]
    setPorts(found)
    const usb=found.filter(item=>/usbmodem|usbserial|ttyACM|ttyUSB/.test(item.device))
    if(!port && usb.length===1)setPort(usb[0].device)
  }
  return <div className="content-grid">
    <div className="stack"><Card title="Monitor de comunicación" icon={<Terminal size={17}/>} subtitle="Eventos y tramas recibidas" action={<div className="segmented"><button className={tab==='all'?'active':''} onClick={()=>setTab('all')}>Todos</button><button className={tab==='rx'?'active':''} onClick={()=>setTab('rx')}>Serial RX</button></div>}>
      <div className="console"><Events max={40} events={tab==='rx'?events.filter(e=>e.level==='rx'):events}/></div>
      <div className="buttons"><button onClick={async()=>{const log=await run<Log[]>('/events');if(log)download('mathbot_eventos.json',JSON.stringify(log,null,2),'application/json')}}><Download size={15}/> Exportar eventos</button></div>
    </Card></div>
    <div className="stack"><Card title="Modo de operación" icon={<Cable size={17}/>} action={<span className={'chip '+(s.connected?'green':'amber')}>{s.link}</span>}>
      <div className="segmented tabs"><button className={!physical?'active':''} disabled={s.busy} onClick={()=>void cmd('mode',{mode:'simulation'})}>Simulación</button><button className={physical?'active':''} disabled={s.busy} onClick={()=>void cmd('mode',{mode:'physical'})}>MathBot físico</button></div>
      {physical ? <>
        <Notice tone="info">Abrir un USB puede reiniciar ciertos controladores. Aísla la potencia de motores y electroimán antes de abrir el puerto.</Notice>
        <div className="buttons"><button onClick={()=>void scan()}>Buscar puertos</button></div>
        <Select label="Puerto serial" value={port} set={setPort} items={ [['','Seleccionar'],...ports.map(p=>[p.device,`${p.device} · ${p.description}`] as [string,string])]}/>
        <label className="check"><input type="checkbox" checked={passive} onChange={e=>setPassive(e.target.checked)}/> Abrir solo para diagnóstico</label>
        <NumberField label="Velocidad serial" value={passive?baud:115200} disabled={!passive} step={1} set={setBaud} unit="baudios"/>
        <label className="check"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> Potencia de actuadores aislada</label>
        <div className="buttons"><button className="primary" disabled={!port || !confirmed || s.link!=='desconectado'} onClick={()=>void run('/serial/connect',{port,baud:passive?baud:115200,confirmed,active:!passive})}><Cable size={15}/> {passive?'Abrir monitor':'Conectar Arduino'}</button>
          <button disabled={s.link==='desconectado' || s.energized || s.busy || !!s.magnet} onClick={()=>void cmd('disconnect')}><Unplug size={15}/> Desconectar</button></div>
        <dl className="data-list"><div><dt>Lectura digital</dt><dd>{s.sensor_raw===null?'—':Number(s.sensor_raw)}</dd></div><div><dt>Detección filtrada</dt><dd>{sensorLabel(s)}</dd></div>
          {s.counters && <div><dt>Pulsos J1 / J2 / J3 / Z</dt><dd>{s.counters.join(' / ')}</dd></div>}</dl>
        {s.motion_link&&<div className="stack compact">
          {s.energized && !s.armed && <Notice>El movimiento está bloqueado y los drivers conservan la retención. Asegura Z antes de desarmar.</Notice>}
          {!s.armed && <label className="check"><input type="checkbox" checked={power} onChange={e=>setPower(e.target.checked)}/> Alimentación lista, zona despejada y carro Z asegurado</label>}
          <button className="primary" disabled={!power || s.armed || s.busy || !!s.magnet}
            onClick={async()=>{if(await cmd('physical_arm',{confirmed:power}))setPower(false)}}><Power size={15}/> Armar motores</button>
          {s.energized && <><label className="check"><input type="checkbox" checked={supported} onChange={e=>setSupported(e.target.checked)}/> Z apoyado antes de quitar la retención</label>
            <button disabled={!supported || s.busy || !!s.magnet} onClick={async()=>{if(await cmd('physical_disarm',{confirmed:supported}))setSupported(false)}}>Desarmar motores</button></>}
        </div>}
        {s.connected && !s.motion_link && <Notice>La sesión está en diagnóstico. Para armar utiliza el sketch MathBotMotion y conecta sin activar «solo diagnóstico».</Notice>}
      </> : <>
        <p className="muted">Genera fallos de enlace y retrasos para comprobar la recuperación del simulador.</p>
        <div className="buttons"><button disabled={!s.connected} onClick={()=>void cmd('scenario',{scenario:'disconnect'})}><Unplug size={15}/> Simular desconexión</button>
          <button disabled={s.connected} onClick={()=>void cmd('scenario',{scenario:'reconnect'})}>Reconectar</button>
          <button onClick={()=>void cmd('scenario',{scenario:'delay'})}><Activity size={15}/>{s.sim_delay?'Quitar latencia':'Simular latencia'}</button></div>
      </>}
    </Card>{physical && s.motion_link && <Card title="Prueba corta por pulsos" subtitle="50 pulsos/s · un solo eje por orden" icon={<Gauge size={17}/>}>
      <p className="muted">La prueba borra la referencia. Usa pocos pulsos, con el cabezal retirado y lejos de topes.</p>
      <Select label="Eje a probar" value={axis} set={v=>{setAxis(v);setProbe(false)}} items={axesLabels.map((item,i)=>[String(i),item])}/>
      <NumberField label="Pulsos" value={pulses} unit="pulsos" step={1} min={1} max={50} set={v=>{setPulses(v);setProbe(false)}}/>
      <label className="check"><input type="checkbox" checked={probe} onChange={e=>setProbe(e.target.checked)}/> Confirmo que el eje tiene recorrido libre</label>
      <div className="buttons">{[-1,1].map(sign=><button key={sign} disabled={!probe || !s.armed || s.busy || !!s.magnet || !Number.isInteger(pulses) || pulses<1 || pulses>50}
        onClick={()=>{setProbe(false);void cmd('physical_jog',{axis:Number(axis),pulses:sign*pulses,confirmed:probe})}}>{sign>0?'Enviar + pulsos':'Enviar − pulsos'}</button>)}</div>
    </Card>}<Card title="Parada y recuperación" icon={<ShieldCheck size={17}/>}>
      {s.fault ? <Notice tone="error">{s.fault}</Notice> : <Notice tone="good">Sin fallo bloqueante.</Notice>}
      <p className="muted">{physical?'Parar o pausar corta los pulsos e invalida la referencia. El Arduino conserva la retención y limita el electroimán por tiempo. Usa el corte físico si pierdes el control.':'La parada cancela el recorrido. Libera la pieza y vuelve a establecer la referencia tras un fallo.'}</p>
      {!physical && <><label className="check"><input type="checkbox" checked={rearm} onChange={e=>setRearm(e.target.checked)}/> Confirmo que la zona está despejada</label>
      <button disabled={!s.fault || !rearm || !!s.magnet} onClick={async()=>{if(await cmd('rearm',{confirmed:rearm}))setRearm(false)}}><Power size={15}/> Rearmar parada</button></>}
    </Card></div>
  </div>
}
