import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Crosshair, Home, Move3d, Save, Settings2 } from 'lucide-react'
import { useState } from 'react'
import type { Axes, Point, Settings, Status } from './types'
import { Card, Controls, fixed, motionAvailable, Notice, NumberField, Select, type Command } from './ui'
import { Workspace } from './visuals'

export function Manual({s, config, cmd, refresh, page}: {s: Status; config: Settings; cmd: Command; refresh: () => void; page: (s:string)=>void}) {
  const [tab,setTab] = useState('joints')
  const [axes,setAxes] = useState<Axes>(s.q ?? config.geometry.rest)
  const [xyz,setXyz] = useState<Point>(s.pose?.map(v=>Number(v.toFixed(2))) as Point ?? [200,0,20])
  const [yaw,setYaw] = useState(s.yaw ?? -90)
  const [useYaw,setUseYaw] = useState(false)
  const [branch,setBranch] = useState('nearest')
  const [angleStep,setAngleStep] = useState('1')
  const [mmStep,setMmStep] = useState('2')
  const [speed,setSpeed] = useState(60)
  const [name,setName] = useState('')
  const [saved,setSaved] = useState('')
  const physical=s.mode==='physical'
  const limits=physical?config.physical.axis_limits??config.geometry.limits:config.geometry.limits
  const hasZ=physical||config.geometry.z_enabled
  const ready = motionAvailable(s) && s.reference === 'valid' && !s.busy && !s.fault && !s.magnet
  const send = (mode: string, values: Axes | Point) => cmd(mode === 'joints' ? 'joint' : 'cartesian', mode === 'joints'
    ? {axes:values,speed} : {xyz:values, yaw:useYaw?yaw:null, branch,speed})
  function axisJog(i:number, sign:number) {
    if (!s.q) return
    const next = s.q.slice() as Axes
    next[i] += sign * Number(i===3?mmStep:angleStep)
    setAxes(next.map(v=>Number(v.toFixed(3))) as Axes)
    void send('joints',next)
  }
  function cartJog(i:number, sign:number) {
    if (!s.pose) return
    const next = s.pose.slice() as Point
    next[i] += sign * Number(mmStep)
    setXyz(next.map(v=>Number(v.toFixed(3))) as Point)
    void send('cartesian',next)
  }
  return <div className="content-grid">
    <div className="stack"><Workspace config={config} status={s}/>
      <Card title="Posiciones guardadas" icon={<Save size={17}/>}>
        <div className="field-grid two"><label className="field"><span>Nombre de posición</span><input value={name} maxLength={50} onChange={e=>setName(e.target.value)}/></label>
          <Select label="Posición guardada" value={saved} set={setSaved} items={ [['','Selecciona una posición'],...Object.keys(config.saved).map(key=>[key,key] as [string,string])]}/></div>
        <div className="buttons"><button disabled={!ready || !name.trim()} onClick={async()=>{if(await cmd('save',{name})) {setSaved(name.trim()); refresh()}}}><Save size={15}/> Guardar posición actual</button>
          <button disabled={!ready || !saved} onClick={()=>void cmd('recall',{name:saved,speed})}>Ir a posición guardada</button></div>
      </Card>
    </div>
    <div className="stack"><Card title="Comandos de movimiento" icon={<Move3d size={17}/>}>
      {s.reference!=='valid' && <><Notice>Establece y valida la referencia para mover los ejes.</Notice><button className="text-button" onClick={()=>page('calibracion')}>Ir a calibración <ArrowRight size={14}/></button></>}
      <div className="segmented tabs"><button className={tab==='joints'?'active':''} onClick={()=>setTab('joints')}>Articulaciones</button><button className={tab==='cart'?'active':''} onClick={()=>setTab('cart')}>Cartesiano</button></div>
      {tab==='joints' ? <div className="axes">
        {(hasZ?['J1','J2','J3','Z']:['J1','J2','J3']).map((axis,i)=><div className="axis-control" key={axis}>
          <div><b>{axis}</b><span>{fixed(s.q?.[i])} {i===3?'mm':'°'}</span></div>
          <div className="axis-actions"><button aria-label={`Reducir ${axis}`} disabled={!ready} onClick={()=>axisJog(i,-1)}>−</button>
            <NumberField label={`Objetivo ${axis}`} value={axes[i]} set={v=>setAxes(old=>old.map((a,j)=>i===j?v:a) as Axes)}/>
            <button aria-label={`Aumentar ${axis}`} disabled={!ready} onClick={()=>axisJog(i,1)}>+</button></div>
          <small>{limits[0][i]} a {limits[1][i]} {i===3?'mm':'°'}</small>
        </div>)}
        <Select label="Incremento angular" value={angleStep} set={setAngleStep} items={['0.1','0.5','1','5','10'].map(n=>[n,n+'°'])}/>
      </div> : <div className="stack compact">
        <div className="field-grid three">{['X','Y','Z'].map((axis,i)=><NumberField key={axis} label={axis} unit="mm" value={xyz[i]} disabled={i===2&&!hasZ} set={v=>setXyz(old=>old.map((a,j)=>i===j?v:a) as Point)}/>)}</div>
        <div className="buttons direction" aria-label="Desplazamientos cartesianos">
          <button aria-label="X negativo" disabled={!ready} onClick={()=>cartJog(0,-1)}><ArrowLeft size={18}/>X−</button><button aria-label="X positivo" disabled={!ready} onClick={()=>cartJog(0,1)}><ArrowRight size={18}/>X+</button>
          <button aria-label="Y positivo" disabled={!ready} onClick={()=>cartJog(1,1)}><ArrowUp size={18}/>Y+</button><button aria-label="Y negativo" disabled={!ready} onClick={()=>cartJog(1,-1)}><ArrowDown size={18}/>Y−</button>
          {hasZ&&<><button disabled={!ready} onClick={()=>cartJog(2,1)}>Z+</button><button disabled={!ready} onClick={()=>cartJog(2,-1)}>Z−</button></>}
        </div>
        <Select label="Configuración del codo" value={branch} set={setBranch} items={ [['nearest','Conservar rama actual'],['up','Codo arriba'],['down','Codo abajo']]}/>
        <label className="check"><input type="checkbox" checked={useYaw} onChange={e=>setUseYaw(e.target.checked)}/> Controlar orientación del TCP</label>
        {useYaw&&<NumberField label="Orientación absoluta" value={yaw} unit="°" set={setYaw}/>}
      </div>}
      <div className="field-grid two"><Select label="Incremento lineal" value={mmStep} set={setMmStep} items={['0.5','1','2','5','10'].map(n=>[n,n+' mm'])}/>
        <NumberField label="Velocidad del movimiento" value={speed} set={setSpeed} unit="%" min={1} max={100}/></div>
      <div className="buttons"><button className="primary" disabled={!ready} onClick={()=>void send(tab,tab==='joints'?axes:xyz)}><Crosshair size={15}/> Mover al objetivo</button>
        <button disabled={s.busy || !s.q} onClick={()=>{if(s.q)setAxes(s.q.map(v=>Number(v.toFixed(2))) as Axes); if(s.pose)setXyz(s.pose.map(v=>Number(v.toFixed(2))) as Point)}}>Copiar posición actual</button></div>
      <div className="buttons"><button disabled={!ready} onClick={()=>void cmd('home',{speed})}><Home size={15}/> Ir al origen</button><button disabled={!ready} onClick={()=>void cmd('rest',{speed})}>Ir a reposo</button></div>
      <Controls status={s} cmd={cmd}/>
    </Card>
    <Card title="Velocidad global" icon={<Settings2 size={17}/>} action={<span className="chip">{s.speed}%</span>}>
      <input aria-label="Velocidad global" className="range" type="range" min="1" max="100" defaultValue={s.speed} disabled={s.busy || !motionAvailable(s)} onPointerUp={e=>void cmd('speed',{speed:Number(e.currentTarget.value)})} onKeyUp={e=>void cmd('speed',{speed:Number(e.currentTarget.value)})}/>
    </Card></div>
  </div>
}
