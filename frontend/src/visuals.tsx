import { Crosshair, LocateFixed, Minus, Plus, RotateCcw } from 'lucide-react'
import { useId, useState } from 'react'
import type { Path, Point, Settings, Status, XY } from './types'

const polypoints = (p: (XY | Point)[]) => p.map(([x, y]) => `${x},${-y}`).join(' ')

export function Workspace({ config, status, rose, plans, stations, extra, invalid, frames }:
  {config: Settings; status: Status; rose?: XY[]; plans?: Path[]; stations?: {detection?: Point; drop?: Point};
   extra?: XY[]; invalid?: number; frames?: Point[]}) {
  const id = useId()
  const [zoom, setZoom] = useState(1)
  const [view, setView] = useState<'top' | 'side'>('top')
  const {pick} = config
  const physical=status.mode==='physical'?config.physical:null
  const g = {...config.geometry, links:physical?.verified_links??config.geometry.links}
  const p = {...config.paper,surface:physical?.paper_surface_mm??config.paper.surface}
  const r = g.links[0] + g.links[1]
  const inner = Math.abs(g.links[0] - g.links[1])
  const scale = r / 364.5
  const width = 850 * scale / zoom, height = 510 * scale / zoom
  const cx = 66 * scale, cy = -12 * scale
  const joints = frames ?? status.frames
  const xy = (point: Point) => ({cx: point[0], cy: -point[1]})
  const trace = status.executed
  const planned = plans ?? status.planned
  const rawDrop = stations?.drop ?? pick.drop
  return <section className="card work-card">
    <div className="card-head work-head">
      <div className="head-label"><Crosshair size={17}/><div><h2>Espacio de trabajo</h2><p>{view === 'top' ? 'Plano XY · coordenadas en mm' : 'Altura de la herramienta · coordenadas en mm'}</p></div></div>
      <div className="segmented" aria-label="Vista del robot">
        <button className={view === 'top' ? 'active' : ''} onClick={() => setView('top')}>Superior</button>
        <button className={view === 'side' ? 'active' : ''} onClick={() => setView('side')}>Lateral</button>
      </div>
    </div>
    <div className="work-canvas">
      <div className="canvas-tag"><i/>{status.mode === 'simulation' ? 'MODELO NOMINAL' : 'GEOMETRÍA DE REFERENCIA'}</div>
      {view === 'top' ? <svg className="workspace-svg" viewBox={`${cx-width/2} ${cy-height/2} ${width} ${height}`} role="img" aria-label="Vista superior del SCARA, papel, alcance y trayectoria">
        <defs>
          <pattern id={id+'small'} width="25" height="25" patternUnits="userSpaceOnUse"><path d="M 25 0 L 0 0 0 25" fill="none" stroke="#1d2c3e" strokeWidth="1"/></pattern>
          <pattern id={id+'grid'} width="100" height="100" patternUnits="userSpaceOnUse"><rect width="100" height="100" fill={`url(#${id}small)`}/><path d="M 100 0 L 0 0 0 100" fill="none" stroke="#2a3d51" strokeWidth="1"/></pattern>
          <pattern id={id+'hatch'} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M 0 0 V 7" stroke="#253a51" strokeWidth="2"/></pattern>
          <pattern id={id+'paper'} width="12.5" height="12.5" patternUnits="userSpaceOnUse"><path d="M 12.5 0 H 0 V 12.5" fill="none" stroke="#2c445b" strokeWidth=".65"/></pattern>
          <linearGradient id={id+'arm'} x1="0%" y1="0%" x2="100%" y2="100%"><stop stopColor="#8dcdef"/><stop offset="100%" stopColor="#427eaa"/></linearGradient>
        </defs>
        <rect x="-5000" y="-5000" width="10000" height="10000" fill={`url(#${id}grid)`}/>
        <circle r={r} fill="#1b416022" stroke="#557692" strokeWidth="1.35" strokeDasharray="6 7"/>
        <circle r={inner} fill={`url(#${id}hatch)`} stroke="#58758c" strokeDasharray="4 5"/>
        <path d={`M ${cx-width} 0 H ${cx+width} M 0 ${cy-height} V ${cy+height}`} stroke="#3c5972" strokeWidth="1.2" strokeDasharray="5 5"/>
        {[-300,-200,-100,100,200,300,400].map(x => <text key={x} x={x+4} y="16" className="axis-number">{x}</text>)}
        {[-200,-100,100,200].map(y => <text key={y} x="9" y={-y-5} className="axis-number">{y}</text>)}
        <text x={cx+width/2-22} y="-9" className="axis-base">+X</text><text x="10" y={cy-height/2+38} className="axis-base">+Y</text>
        <rect x={p.x} y={-(p.y+p.height)} width={p.width} height={p.height} fill="#142d41" fillOpacity=".73" stroke="#517b98" strokeWidth="1.3" strokeDasharray="5 4"/>
        <rect x={p.x} y={-(p.y+p.height)} width={p.width} height={p.height} fill={`url(#${id}paper)`}/>
        <text className="plot-label" x={p.x+10} y={-(p.y+p.height)+19}>PAPEL</text>
        {g.obstacles.map((box, n) => <rect key={n} x={box.min[0]} y={-box.max[1]} width={box.max[0]-box.min[0]} height={box.max[1]-box.min[1]} fill="#dd696638" stroke="#d77e7b"/>)}
        {rose && <polyline points={polypoints(rose)} fill="none" stroke="#62dfc4" strokeWidth="2.15" strokeDasharray="3 4" opacity=".9"/>}
        {rose && invalid !== undefined && rose[invalid] && <circle cx={rose[invalid][0]} cy={-rose[invalid][1]} r="5" fill="#f67f82" stroke="#ffd4d4"/>}
        {extra && <polyline points={polypoints(extra)} fill="none" stroke="#eaa866" strokeWidth="1.4" opacity=".8"/>}
        {planned.map((p, i) => <polyline key={i} points={polypoints(p.points)} fill="none" stroke={p.label.includes('Dibujando') ? '#64deca' : '#759bd4'} strokeWidth="1.5" strokeDasharray="5 4"/>)}
        {trace.slice(1).map((v, i) => <line key={i} x1={trace[i][0]} y1={-trace[i][1]} x2={v[0]} y2={-v[1]} stroke={v[3] ? '#65e7bc' : '#759bd4'} opacity={v[3] ? 1 : .55} strokeWidth={v[3] ? 2 : 1.25}/>)}
        {[[pick.pick, 'RECOGIDA'], [rawDrop, 'DEPÓSITO'], [stations?.detection, 'SENSOR']].map(([point, label]) => {
          if (!point) return null
          const q = point as Point
          return <g key={label as string}><circle {...xy(q)} r="5.5" fill="#152538" stroke="#ebb775" strokeWidth="1.3"/><text x={q[0]+10} y={-q[1]+4} className="station-label">{label}</text></g>
        })}
        {joints && <g>
          <polyline points={polypoints(joints.slice(0,3))} fill="none" stroke="#0b1521" strokeWidth="24" strokeLinejoin="round" strokeLinecap="round"/>
          <polyline points={polypoints(joints.slice(0,3))} fill="none" stroke={`url(#${id}arm)`} strokeWidth="15" strokeLinejoin="round" strokeLinecap="round"/>
          <polyline points={polypoints(joints.slice(0,3))} fill="none" stroke="#c2e9fc" strokeOpacity=".55" strokeWidth="1.6"/>
          <line x1={joints[2][0]} y1={-joints[2][1]} x2={joints[3][0]} y2={-joints[3][1]} stroke="#84f0dc" strokeWidth="4"/>
          {joints.slice(0,3).map((q, i) => <g key={i}><circle {...xy(q)} r={i===0 ? 22 : 12} fill="#112234" stroke="#8dbfdf" strokeWidth="2"/><circle {...xy(q)} r={i===0 ? 9 : 4} fill="#5c9fc8"/><text x={q[0]-8} y={-q[1]+(i===0?38:28)} className="plot-label">J{i+1}</text></g>)}
          <circle {...xy(joints[3])} r="7" fill="#9af6e1" stroke="#1b4b52" strokeWidth="2"/><circle {...xy(joints[3])} r="15" fill="none" stroke="#79e7d8" opacity=".55"/>
          <text x={joints[3][0]+21} y={-joints[3][1]-7} className="tcp-label">TCP</text>
        </g>}
        <path d={`M ${cx-width/2+22} ${cy+height/2-24} h 50 m -50 -4 v 8 m 50 -8 v 8`} stroke="#7e9ab2" strokeWidth="1.4"/>
        <text x={cx-width/2+24} y={cy+height/2-31} className="axis-number">50 mm</text>
      </svg> : <SideView config={{...config,paper:p,geometry:{...g, wrist_height:physical?.wrist_height_mm??g.wrist_height,
          limits:physical?.axis_limits??g.limits}}} frames={joints}/>}
      {view === 'top' && <div className="zoom" aria-label="Zoom del plano"><button aria-label="Acercar" onClick={() => setZoom(z => Math.min(2,z+.2))}><Plus size={17}/></button><button aria-label="Alejar" onClick={() => setZoom(z => Math.max(.65,z-.2))}><Minus size={17}/></button><button aria-label="Restaurar zoom" onClick={() => setZoom(1)}><LocateFixed size={16}/></button></div>}
    </div>
    <div className="legend"><span><i className="legend-dot"/> TCP</span><span><i className="legend-line"/> Alcance nominal</span><span><i className="legend-dash"/> Planificada</span><span><i className="legend-trace"/> Trazo ejecutado</span><span><i className="legend-paper"/> Papel</span></div>
  </section>
}

export function SideView({config, frames}: {config: Settings; frames: Point[] | null}) {
  const p = config.paper
  const z = frames?.[3][2], wz = frames?.[2][2]
  const floor = 226
  const height = Math.max(200, config.geometry.wrist_height + config.geometry.limits[1][3] - p.surface)
  const zy = (value: number) => floor - ((value-p.surface)/height)*184
  return <svg className="workspace-svg side-view" viewBox="0 0 550 270" role="img" aria-label="Altura de muñeca, herramienta y papel">
    {[0,50,100,150,200].map(v => <g key={v}><line x1="50" x2="515" y1={zy(p.surface+v)} y2={zy(p.surface+v)} stroke="#263b4d"/><text x="8" y={zy(p.surface+v)+4} className="axis-number">{v} mm</text></g>)}
    <rect x="82" y="31" width="22" height={floor-31} fill="#25475e" stroke="#6387a0"/>
    <rect x="62" y={floor} width="70" height="12" rx="3" fill="#45657e"/>
    <path d={`M 56 ${floor} H 510`} stroke="#41627b" strokeWidth="2"/>
    <path d={`M 210 ${floor} H 468`} stroke="#82d6ed" strokeWidth="4"/>
    <text x="434" y={floor+22} className="plot-label">PAPEL</text>
    <text x="111" y="49" className="plot-label">EJE Z</text>
    {z !== undefined && wz !== undefined && <g><line x1="104" x2="326" y1={zy(wz)} y2={zy(wz)} stroke="#79b5db" strokeWidth="13"/>
      <circle cx="326" cy={zy(wz)} r="8" fill="#c6e9fc"/><line x1="326" x2="326" y1={zy(wz)} y2={zy(z)} stroke="#a3e8df" strokeWidth="8"/>
      <circle cx="326" cy={zy(z)} r="6" fill="#8df0d8"/><text x="343" y={zy(z)+5} className="tcp-label">TCP · {z.toFixed(1)} mm</text></g>}
  </svg>
}

export function RosePlot({points}: {points: XY[]}) {
  const loX = Math.min(...points.map(p => p[0])), hiX = Math.max(...points.map(p => p[0]))
  const loY = Math.min(...points.map(p => p[1])), hiY = Math.max(...points.map(p => p[1]))
  return <svg className="mini-plot" viewBox={`${loX-14} ${-hiY-14} ${hiX-loX+28} ${hiY-loY+28}`} role="img" aria-label="Curva anisótropa de tres pétalos">
    <line x1={loX-10} x2={hiX+10} y1="0" y2="0" stroke="#355169" strokeWidth=".6"/>
    <line x1="0" x2="0" y1={-hiY-10} y2={-loY+10} stroke="#355169" strokeWidth=".6"/>
    <polyline points={polypoints(points)} fill="none" stroke="#73e7cf" strokeWidth="2" vectorEffect="non-scaling-stroke"/>
  </svg>
}

export function ReferenceDrawing() {
  return <div className="reference-drawing"><svg viewBox="-100 -83 200 160" role="img" aria-label="Referencia de J1 a 0 grados y J2 a menos 90 grados">
    <path d="M -100 0 H 100 M 0 -80 V 80" stroke="#30495f" strokeDasharray="4 4"/>
    <path d="M -50 -30 H 47 V 34" stroke="#81c7e9" strokeWidth="10" fill="none" strokeLinejoin="round"/>
    <circle cx="-50" cy="-30" r="14" stroke="#80bfe2" fill="#122c40" strokeWidth="2"/>
    <circle cx="47" cy="-30" r="8" fill="#122c40" stroke="#80bfe2" strokeWidth="2"/>
    <circle cx="47" cy="34" r="6" fill="#80e7d1"/>
    <text x="-72" y="-53" className="axis-base">J1 0°</text><text x="48" y="-50" className="axis-base">J2 −90°</text>
  </svg><span><RotateCcw size={14}/> Referencia nominal del simulador</span></div>
}
