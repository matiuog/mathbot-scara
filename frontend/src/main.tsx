import { Activity, ArrowRight, ChevronRight, CircleStop, Crosshair, Flower2, Gauge, LayoutDashboard, Magnet, PanelLeft, PenLine, PlugZap, Radar, Radio, Settings2, SlidersHorizontal, Terminal, Unplug } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { request } from './api'
import { Drawing, Sorting } from './automation'
import { Manual } from './manual'
import { Calibration, Diagnostics, Hardware } from './setup'
import type { Log, Point, Settings, Status, XY } from './types'
import { Card, Dashboard, Notice, refLabel, sensorLabel, Task, type Command, type Run } from './ui'
import { Workspace } from './visuals'
import './styles.css'

const routes = [
  {id:'dashboard', title:'Dashboard', icon:LayoutDashboard, heading:'Panel de control', description:'Posición, actividad y espacio de trabajo del SCARA.'},
  {id:'manual', title:'Control manual', icon:Crosshair, heading:'Control manual', description:'Posiciona las articulaciones o mueve la herramienta en coordenadas cartesianas.'},
  {id:'metales', title:'Clasificación de metales', icon:Magnet, heading:'Clasificación de metales', description:'Inspección inductiva y traslado alrededor de la base.'},
  {id:'rosa', title:'Rosa polar', icon:Flower2, heading:'Dibujo de rosa polar', description:'Planifica la curva del Avance I sobre la superficie del papel.'},
  {id:'calibracion', title:'Calibración', icon:SlidersHorizontal, heading:'Calibración', description:'Establece una referencia manual y calibra la herramienta activa.'},
  {id:'hardware', title:'Hardware', icon:Settings2, heading:'Configuración del hardware', description:'Geometría, límites, herramientas y parámetros de comunicación.'},
  {id:'diagnostico', title:'Diagnóstico', icon:Terminal, heading:'Diagnóstico', description:'Conexión local, monitor serial y recuperación ante fallos.'},
]
const fromHash = () => routes.find(p=>p.id===location.hash.slice(1))?.id ?? 'dashboard'

function Logo() {
  return <div className="logo"><div className="logo-mark"><svg viewBox="0 0 32 32" aria-hidden="true"><path d="M6 24V9l10 8 10-8v15" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"/><circle cx="6" cy="9" r="2.4" fill="currentColor"/><circle cx="16" cy="17" r="2.6" fill="currentColor"/><circle cx="26" cy="9" r="2.4" fill="currentColor"/></svg></div><div><strong>MathBot</strong><span>CONTROL STUDIO</span></div></div>
}

function App() {
  const [route,setRoute] = useState(fromHash)
  const [config,setConfig] = useState<Settings>()
  const [status,setStatus] = useState<Status>()
  const [events,setEvents] = useState<Log[]>([])
  const [error,setError] = useState('')
  const [success,setSuccess] = useState('')
  const [connected,setConnected] = useState(false)
  const [navOpen,setNavOpen] = useState(false)
  const [rose,setRose] = useState<XY[]>()
  const [drop,setDrop] = useState<Point>()
  const active=routes.find(p=>p.id===route)!
  function page(id:string) {location.hash=id;setRoute(id);window.scrollTo(0,0);setNavOpen(false);setError('');setSuccess('')}
  useEffect(()=>{const handler=()=>setRoute(fromHash());window.addEventListener('hashchange',handler);return()=>window.removeEventListener('hashchange',handler)},[])
  const run:Run = useCallback(async <T,>(path:string,data?:unknown,method?:string) => {
    setError('');setSuccess('')
    try {return await request<T>(path,data,method)}
    catch(error) {setError(error instanceof Error?error.message:'No se pudo completar la solicitud.');return undefined}
  },[])
  const refresh = useCallback(()=>{void request<Settings>('/config').then(setConfig).catch(e=>setError(e.message))},[])
  const cmd:Command = useCallback(async (action,opts={})=> {
    const result=await run<Status>('/command',{action,...opts})
    if(result)setStatus(result)
    return result
  },[run])
  async function apply(next:Settings) {
    const saved=await run<Settings>('/config',next,'PUT')
    if(saved){setConfig(saved);setSuccess('Configuración guardada.');return true}
    return false
  }
  useEffect(()=>{
    refresh()
    void request<Status>('/status').then(setStatus).catch(e=>setError(e.message))
    let socket:WebSocket|undefined
    let retry:number|undefined
    let disposed=false
    function connect() {
      socket=new WebSocket(`${location.protocol==='https:'?'wss':'ws'}://${location.host}/ws`)
      socket.onopen=()=>setConnected(true)
      socket.onmessage=e=>{const data=JSON.parse(e.data) as {status:Status;events:Log[]};setStatus(data.status);setEvents(data.events)}
      socket.onclose=()=>{setConnected(false);if(!disposed)retry=window.setTimeout(connect,1300)}
    }
    connect()
    return ()=>{disposed=true;clearTimeout(retry);socket?.close()}
  },[refresh])
  useEffect(()=>{
    if(!config)return
    let current=true
    void request<{points:XY[]}>('/rose/preview',config.rose).then(data=>{if(current)setRose(data.points)}).catch(()=>{})
    void request<{drop:Point}>('/pick/destination',config.pick).then(data=>{if(current)setDrop(data.drop)}).catch(()=>{})
    return ()=>{current=false}
  },[config])
  useEffect(()=>{if(!success)return;const timer=setTimeout(()=>setSuccess(''),4000);return()=>clearTimeout(timer)},[success])
  return <div className="app-shell">
    <header className="topbar">
      <button className="menu-button" aria-label="Abrir navegación" aria-expanded={navOpen} onClick={()=>setNavOpen(!navOpen)}><PanelLeft size={20}/></button>
      <button className="brand" onClick={()=>page('dashboard')} aria-label="MathBot, ir al panel"><Logo/></button>
      <div className="status-strip" aria-label="Estado del robot">
        <div className="status-item mode-status"><Radio size={17}/><div><small>MODO</small><b>{status?.mode==='physical'?'Físico':'Simulación'}</b></div></div>
        <div className="status-item"><i className={status?.connected&&connected?'green-dot':'amber-dot'}/><div><small>CONEXIÓN</small><b>{!connected?'Sin enlace':status?.connected?'Conectado':'Desconectado'}</b></div></div>
        <div className="status-item"><i className={status?.reference==='valid'?'green-dot':'amber-dot'}/><div><small>CALIBRACIÓN</small><b>{status?refLabel(status):'—'}</b></div></div>
        <div className="status-item"><Gauge size={15}/><div><small>MOTORES</small><b>{status?.motors??'—'}</b></div></div>
        <div className="status-item"><PenLine size={15}/><div><small>HERRAMIENTA</small><b>{status?.tool==='magnet'?'Electroimán':'Sharpie'}</b></div></div>
        <div className="status-item"><Magnet size={15}/><div><small>IMÁN</small><b>{status?.magnet==null?'Sin lectura':status.magnet?'Activo':'Apagado'}</b></div></div>
        <div className="status-item"><Radar size={15}/><div><small>SENSOR</small><b>{status?sensorLabel(status):'—'}</b></div></div>
      </div>
      <button className="stop" onClick={()=>void cmd('stop')} title="Parada por software" aria-label="Parada por software"><CircleStop size={20}/><span>Parar</span></button>
    </header>
    <aside className={'sidebar '+(navOpen?'open':'')}>
      <nav aria-label="Navegación principal">
        <p>OPERACIÓN</p>
        {routes.slice(0,4).map(item=><button key={item.id} aria-current={route===item.id?'page':undefined} className={route===item.id?'selected':''} onClick={()=>page(item.id)}>
          <item.icon size={18}/><span>{item.title}</span>{route===item.id&&<ChevronRight size={14}/>}</button>)}
        <p className="nav-section">SISTEMA</p>
        {routes.slice(4).map(item=><button key={item.id} aria-current={route===item.id?'page':undefined} className={route===item.id?'selected':''} onClick={()=>page(item.id)}>
          <item.icon size={18}/><span>{item.title}</span>{route===item.id&&<ChevronRight size={14}/>}</button>)}
      </nav>
      <button className="link-card" onClick={()=>page('diagnostico')}><span className="link-icon">{status?.mode==='simulation'?<Activity size={18}/>:<Unplug size={18}/>}</span><span>
        <b>{status?.mode==='physical'?'Puerto serial':'Simulador local'}</b><small>{status?.mode==='physical'?(status.armed?'Drivers armados':'Modo desarmado'):'Modo sin hardware'}</small></span><ChevronRight size={15}/></button>
    </aside>
    {navOpen&&<button className="nav-overlay" aria-label="Cerrar navegación" onClick={()=>setNavOpen(false)}/>}
    <main>
      <div className="page-top"><div><h1>{active.heading}</h1><p>{active.description}</p></div>{route==='dashboard'&&<button className="outline-accent" onClick={()=>page('manual')}>Abrir control manual <ArrowRight size={16}/></button>}</div>
      {error&&<div className="feedback" role="alert"><Notice tone="error">{error}</Notice><button onClick={()=>setError('')} aria-label="Cerrar aviso">×</button></div>}
      {success&&<div className="feedback" role="status"><Notice tone="good">{success}</Notice></div>}
      {(!status || !config) ? <Notice tone="info">Conectando con el servicio local…</Notice> : <>
        {!connected && <Notice>La interfaz perdió el enlace de telemetría con el servicio local.</Notice>}
        {status.fault && route!=='diagnostico' && <div className="fault-bar"><Notice tone="error">{status.fault}</Notice><button className="text-button" onClick={()=>page('diagnostico')}>Abrir recuperación <ArrowRight size={15}/></button></div>}
        {route==='dashboard'&&<>
          <Dashboard s={status} config={config} events={events} page={page}>
          <div className="content-grid dashboard-main">
            <Workspace config={config} status={status} rose={rose} stations={{drop:config.pick.drop??drop}}/>
            <div className="stack">
              <Task s={status} cmd={cmd}/>
              <Card title="Puesta en marcha" icon={<PlugZap size={17}/>}>
                <div className="onboard-row"><i className="green-dot"/><div><b>Conexión local</b><small>Interfaz y servicio en este equipo</small></div></div>
                <div className="onboard-row"><i className={status.reference==='valid'?'green-dot':'amber-dot'}/><div><b>Referencia articular</b><small>{status.reference==='valid'?(status.mode==='physical'?'Validada en el Arduino':'Validada en simulación'):'Calibración manual pendiente'}</small></div></div>
                <div className="onboard-row"><i className={status.tcp_valid?'green-dot':'amber-dot'}/><div><b>Punto de herramienta</b><small>{status.tcp_valid?'TCP confirmado':'TCP por verificar'}</small></div></div>
                <button className="outline-accent" onClick={()=>page('calibracion')}>Abrir calibración <ArrowRight size={15}/></button>
              </Card>
            </div>
          </div>
          </Dashboard>
        </>}
        {route==='manual'&&<Manual s={status} config={config} cmd={cmd} refresh={refresh} page={page}/>}
        {route==='rosa'&&<Drawing s={status} config={config} cmd={cmd} run={run} apply={apply} page={page}/>}
        {route==='metales'&&<Sorting s={status} config={config} cmd={cmd} run={run} apply={apply} page={page}/>}
        {route==='calibracion'&&<Calibration s={status} config={config} cmd={cmd} run={run} apply={apply} page={page}/>}
        {route==='hardware'&&<Hardware s={status} config={config} cmd={cmd} run={run} apply={apply} page={page}/>}
        {route==='diagnostico'&&<Diagnostics s={status} config={config} cmd={cmd} run={run} apply={apply} page={page} events={events}/>}
      </>}
    </main>
  </div>
}

createRoot(document.getElementById('root')!).render(<App/>)
