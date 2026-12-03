export const ARM_LENGTHS = [228, 136.5];

function jointAngles(x,y) {
  const [l1,l2] = ARM_LENGTHS;
  const elbow = -Math.acos((x*x+y*y-l1*l1-l2*l2)/(2*l1*l2));
  const base = Math.atan2(y,x)-Math.atan2(l2*Math.sin(elbow),l1+l2*Math.cos(elbow));
  return [base,elbow];
}
const degrees = radians => radians * 180 / Math.PI;
const SEGMENTS = 240;
const PETALS = 3;
const ARC_KNOTS = 40;

export const DEFAULT_PROFILE = 3;

function localRosePoint(travel) {
  const t = 5 * Math.PI / 6 + travel;
  const r = 102.9 * Math.cos(3 * t);
  return [r * Math.cos(t), 1.3552 * r * Math.sin(t)];
}

function roseArcSamples() {
  const arcs = Array.from({length:PETALS}, (_,petal) => {
    let previous = [0,0], length = 0;
    const arc = [0];
    for(let k=1;k<=ARC_KNOTS;k++) {
      const point = localRosePoint((petal+k/ARC_KNOTS)*Math.PI/PETALS);
      length += Math.hypot(point[0]-previous[0],point[1]-previous[1]);
      arc.push(Math.round(length*100));
      previous = point;
    }
    return arc;
  });
  const total = arcs.reduce((sum,arc)=>sum+arc[ARC_KNOTS],0);
  let cumulative = 0, first = 0;
  const points = [[0,0]];
  arcs.forEach((arc,petal) => {
    cumulative += arc[ARC_KNOTS];
    const end = Math.round(SEGMENTS*cumulative/total);
    let k = 1;
    for(let i=1;i<end-first;i++) {
      const target = i*arc[ARC_KNOTS]/(end-first);
      while(arc[k] < target) ++k;
      const fraction = (target-arc[k-1])/(arc[k]-arc[k-1]);
      points.push(localRosePoint((petal+(k-1+fraction)/ARC_KNOTS)*Math.PI/PETALS));
    }
    points.push([0,0]);
    first = end;
  });
  return points;
}

const arcSamples = roseArcSamples();

export const PROFILES = [
  { cmd: "prueba", scale: .30, x: 328, y: 0, angle: 0, left: 208, horizontal: true },
  { cmd: "horizontal", scale: .83, x: 271.5, y: 0, angle: 0, left: 208, horizontal: true },
  { cmd: "real", scale: 1, x: 253, y: 0, angle: 0, left: 170, horizontal: false, fixedLimits: [67,-116] },
  { cmd: "realh", scale: 1, x: 227, y: 14, angle: 127, left: 130, horizontal: true, fixedLimits: [68,-134] },
  { cmd: "facil", scale: .18, x: 328, y: 0, angle: 0, left: 208, horizontal: true, easy: true }
].map(profile => {
  const paperW = profile.horizontal ? 279 : 216;
  const paperH = profile.horizontal ? 216 : 279;
  const a = profile.angle * Math.PI / 180;
  const place = ([x,y]) => [
    profile.x + profile.scale * (x * Math.cos(a) - y * Math.sin(a)),
    profile.y + profile.scale * (x * Math.sin(a) + y * Math.cos(a))
  ];
  const points = Array.from({length: 481}, (_,i)=>place(localRosePoint(i*Math.PI/480)));
  const w = Math.max(...points.map(p => p[0])) - Math.min(...points.map(p => p[0]));
  const h = Math.max(...points.map(p => p[1])) - Math.min(...points.map(p => p[1]));
  const angles = points.map(([x,y]) => jointAngles(x,y));
  const center = jointAngles(profile.x,profile.y);
  const limits = profile.easy ?
    center.map((value,axis) => degrees(Math.max(...angles.map(pair => Math.abs(pair[axis]-value))))) :
    [degrees(Math.max(...angles.map(p => p[0]))),degrees(-Math.min(...angles.map(p => p[1])))];
  return { ...profile, paperW, paperH, points, w, h, centerAngles:center.map(degrees),
    pathAngles: arcSamples.map(place).map(([x,y])=>jointAngles(x,y).map(degrees)),
    j1: limits[0], j2: limits[1] };
});

export function roseEntryIndex(profile,scales) {
  let best = 0, bestTravel = Infinity, bestTotal = Infinity;
  for(let i=0;i<profile.pathAngles.length-1;i++) {
    const [p1,p2] = profile.pathAngles[i].map((angle,axis)=>Math.round(Math.abs(angle)*scales[axis]));
    const travel = Math.max(p1,p2), combined = p1+p2;
    if(travel < bestTravel || (travel === bestTravel && combined < bestTotal)) {
      best = i; bestTravel = travel; bestTotal = combined;
    }
  }
  return best;
}

export const emptyState = () => ({
  home: false, dry: false, atStart: false, enabled: false, pos: [0,0,0], contact: 0,
  zScale: 0, j1Limit: 0, j2Limit: 0, zLimit: 0, profile: DEFAULT_PROFILE, xyScale: null, physics: null, fixed: null,
  telemetry: false, direct: null
});

export function decodeState(line) {
  if (!line.startsWith("@state 1 ")) return null;
  const fields = line.slice(9).trim().split(/\s+/).map(Number);
  if (![13,15,19,21,22,24,25].includes(fields.length) || fields.some(n => !Number.isFinite(n)) ||
      fields.slice(0,4).some(n => n !== 0 && n !== 1) || !PROFILES[fields[12]]) return null;
  const [home,dry,atStart,enabled,x,y,z,contact,zScale,j1Limit,j2Limit,zLimit,profile,j1Scale,j2Scale,
    pickup,direction,physicsDry,atDrop,fixedActive,fixedSaved,telemetry,depth,teaching,vertical] = fields;
  const physics = fields.length >= 19 ? {pickup,direction,dry:!!physicsDry,atDrop:!!atDrop} : null;
  const fixed = fields.length >= 21 ? {active:!!fixedActive,saved:!!fixedSaved} : null;
  const direct = fields.length >= 24 ? {depth,teaching:!!teaching,vertical:vertical === 1} : null;
  return {home: !!home, dry: !!dry, atStart: !!atStart, enabled: !!enabled, pos:[x,y,z],contact,zScale,j1Limit,j2Limit,zLimit,profile,xyScale:j1Scale>0 && j2Scale>0 ? [j1Scale,j2Scale] : null,physics,fixed,telemetry:telemetry === 1,direct};
}

export function decodePose(line) {
  const match = /^@pose (-?\d+) (-?\d+) (-?\d+) ([01])$/.exec(line);
  if (!match) return null;
  const position = match.slice(1,4).map(Number);
  if (!position.every(value => Number.isSafeInteger(value) && Math.abs(value) <= 2147483648)) return null;
  return {position, magnet:match[4] === "1"};
}

export function plot(canvas, profile, staged) {
  const {width,height} = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const c = canvas.getContext("2d");
  c.scale(dpr,dpr);
  const factor = Math.min((width-28)/600,(height-32)/350);
  const x = mm => width/2+(mm-230)*factor;
  const y = mm => height/2-mm*factor;
  const line = (x1,y1,x2,y2) => {c.beginPath();c.moveTo(x(x1),y(y1));c.lineTo(x(x2),y(y2));c.stroke();};
  c.fillStyle="#f1f7f1"; c.strokeStyle="#d4e2d6";
  c.fillRect(x(-70),y(150),600*factor,300*factor);
  c.strokeRect(x(-70),y(150),600*factor,300*factor);
  c.strokeStyle="#e1ebe1"; c.lineWidth=1;
  for(let i=-50;i<=525;i+=25) line(i,-150,i,150);
  for(let i=-150;i<=150;i+=25) line(-70,i,530,i);
  c.fillStyle="#fafffc"; c.strokeStyle="#82a8a4"; c.lineWidth=1.25;
  c.fillRect(x(profile.left),y(profile.paperH/2),profile.paperW*factor,profile.paperH*factor);
  c.strokeRect(x(profile.left),y(profile.paperH/2),profile.paperW*factor,profile.paperH*factor);
  c.strokeStyle="#91a398"; c.lineWidth=1;
  c.setLineDash([5,4]); line(0,0,415,0); c.setLineDash([]);
  const baseAngle = staged || profile.easy ? profile.centerAngles[0] * Math.PI / 180 : 0;
  const elbow = [228*Math.cos(baseAngle),228*Math.sin(baseAngle)];
  const wrist = staged || profile.easy ? [profile.x,profile.y] : [364.5,0];
  c.strokeStyle="#b6c9be"; c.lineWidth=12*factor; c.lineCap="round"; line(0,0,...elbow); line(...elbow,...wrist);
  for(const [i,j,r] of [[0,0,25],[...elbow,9],[...wrist,8]]) {
    c.beginPath();c.arc(x(i),y(j),r*factor,0,Math.PI*2);c.fillStyle="#d7e6d9";c.fill();
    c.strokeStyle="#748f81";c.lineWidth=1.25;c.stroke();
  }
  c.beginPath();
  profile.points.forEach(([px,py],i) => { if(i===0)c.moveTo(x(px),y(py));else c.lineTo(x(px),y(py)); });
  c.strokeStyle="#027a61";c.lineWidth=2.6;c.stroke();
  c.beginPath();c.arc(x(profile.x),y(profile.y),staged?6:4,0,Math.PI*2);
  c.fillStyle=staged?"#096553":"#fff";c.fill();c.stroke();
  c.font="600 11px ui-monospace, monospace"; c.fillStyle="#405b53";
  if(width>=420){ c.fillText("J1",x(-8),y(-45)); c.fillText("J2",x(elbow[0]-8),y(elbow[1]-24)); }
  c.fillText("0",x(-4),y(-166));
  if(width>=370) for(let i=100;i<=400;i+=100) c.fillText(i+" mm",x(i)-15,y(-166));
}
