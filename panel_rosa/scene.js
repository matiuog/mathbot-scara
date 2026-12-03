import { ARM_LENGTHS } from "./model.js";

const RAD = Math.PI / 180;
const VIEW = {yaw:32, tilt:32};
const PALETTE = {
  pink: ["#bf3c83", "#812959", "#e776ac"],
  white: ["#dfe6e5", "#aabbbd", "#f5f8f6"],
  metal: ["#99afb4", "#697f86", "#d6e3e6"],
  dark: ["#314148", "#19282d", "#546b72"],
  mint: ["#138f73", "#0b6956", "#67d4b2"]
};

function ring(x,y,r) {
  return Array.from({length:20}, (_,i) => {
    const a = i * Math.PI / 10;
    return [x + r * Math.cos(a), y + r * Math.sin(a)];
  });
}

function box(x1,y1,x2,y2) {
  return [[x1,y1],[x2,y1],[x2,y2],[x1,y2]];
}

function armFootprint(from,to,radius) {
  const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
  const semicircle = (point,start) => Array.from({length:9}, (_,i) => {
    const a = angle + start + i * Math.PI / 8;
    return [point[0] + radius*Math.cos(a),point[1] + radius*Math.sin(a)];
  });
  return [...semicircle(to,-Math.PI/2),...semicircle(from,Math.PI/2)];
}

export function toolPosition(angles) {
  const [j1,j2] = angles.map(angle => angle * RAD);
  const elbow = [ARM_LENGTHS[0]*Math.cos(j1), ARM_LENGTHS[0]*Math.sin(j1)];
  return {
    elbow,
    tip: [elbow[0]+ARM_LENGTHS[1]*Math.cos(j1+j2), elbow[1]+ARM_LENGTHS[1]*Math.sin(j1+j2)]
  };
}

export function createScene(canvas, resetButton, topButton) {
  const ctx = canvas.getContext("2d");
  let {yaw,tilt} = VIEW;
  let current = null, frame = 0, drag = null;
  let width = 0, height = 0, pixelRatio = 1;

  function refresh() {
    if (!frame) frame = requestAnimationFrame(draw);
  }

  function draw() {
    frame = 0;
    if (!ctx || !current || !width || !height) return;
    const a = yaw*RAD, b = tilt*RAD;
    const cosA = Math.cos(a), sinA = Math.sin(a);
    const cosB = Math.cos(b), sinB = Math.sin(b);
    const s = Math.min(width/595, height/540);
    const {profile, angles, down, tipHeight, mark, magnet, trace} = current;
    const {elbow,tip} = toolPosition(angles);
    const armZ = Math.max(36,188-down);
    const penZ = mark ? 1 : Math.max(2,tipHeight);
    const origin = [0,0];
    const project = ([x,y,z]) => {
      // Match the plan view: positive world Y points up on screen from above.
      const across = (x-135)*cosA+y*sinA;
      const away = (x-135)*sinA-y*cosA;
      return [width/2+s*across, height*.61+s*(away*sinB-z*cosB), away*cosB+z*sinB];
    };

    ctx.setTransform(pixelRatio,0,0,pixelRatio,0,0);
    ctx.clearRect(0,0,width,height);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    function polygon(points,fill,stroke) {
      const vertices = points.map(project);
      ctx.beginPath();
      vertices.forEach(([x,y],i) => i ? ctx.lineTo(x,y) : ctx.moveTo(x,y));
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = .75;
        ctx.stroke();
      }
    }

    function line(points,color,lineWidth) {
      ctx.beginPath();
      points.forEach((point,i) => {
        const [x,y] = project(point);
        if (i) ctx.lineTo(x,y); else ctx.moveTo(x,y);
      });
      ctx.lineWidth = lineWidth;
      ctx.strokeStyle = color;
      ctx.stroke();
    }

    const faces = [];
    function extrude(outline,bottom,top,colors) {
      const face = (points,color) => {
        const verts = points.map(project);
        const winding = verts.reduce((sum,v,i) => {
          const next = verts[(i+1)%verts.length];
          return sum + v[0]*next[1]-v[1]*next[0];
        },0);
        if (winding < -.01) {
          faces.push({points,color,depth:verts.reduce((sum,v) => sum+v[2],0)/verts.length});
        }
      };
      const low = outline.map(([x,y]) => [x,y,bottom]);
      const high = outline.map(([x,y]) => [x,y,top]);
      low.forEach((point,i) => {
        const next = (i+1)%low.length;
        const edge = Math.atan2(low[next][1]-point[1],low[next][0]-point[0]);
        face([point, low[next], high[next], high[i]], colors[Math.cos(edge-.4)>0 ? 0 : 1]);
      });
      face(high,colors[2]);
      face([...low].reverse(),colors[1]);
    }

    const board = box(-92,-186,457,186);
    extrude(board,-15,0,["#bfcfc7","#a9beb4","#e0ebe5"]);
    for (const {points,color} of faces.sort((a,b) => a.depth-b.depth)) polygon(points,color,"#bccdc5");
    faces.length = 0;
    for (let x=-75;x<=450;x+=25) line([[x,-185,.3],[x,185,.3]],"#c8dad0",.55);
    for (let y=-175;y<=175;y+=25) line([[-91,y,.3],[456,y,.3]],"#c8dad0",.55);
    const halfPaper = profile.paperH/2;
    polygon(box(profile.left,-halfPaper,profile.left+profile.paperW,halfPaper).map(([x,y])=>[x,y,1]),"#ffffff","#94b7ab");
    ctx.setLineDash([3,3]);
    line(profile.points.map(([x,y])=>[x,y,2]),"#82b4a7",1.4);
    ctx.setLineDash([]);
    if (trace.length > 1) line(trace.map(([x,y])=>[x,y,2.5]),"#087d63",2.4);
    line([[...tip,3],[...tip,penZ]],"#568779",1);

    extrude(ring(0,0,65),1,24,PALETTE.white);
    extrude(ring(0,0,53),24,44,PALETTE.pink);
    for (const [x,y] of [[-29,-29],[-29,29],[29,-29],[29,29]]) {
      extrude(ring(x,y,4.5),44,264,PALETTE.metal);
    }
    extrude(ring(0,0,3.5),44,264,PALETTE.dark);
    extrude(ring(0,0,54),264,279,PALETTE.pink);
    extrude(box(-23,-23,23,23),279,311,PALETTE.dark);
    extrude(ring(0,0,52),armZ-13,armZ+7,PALETTE.pink);
    extrude(armFootprint(origin,elbow,32),armZ+3,armZ+26,PALETTE.white);
    extrude(ring(...elbow,29),armZ-13,armZ+6,PALETTE.pink);
    extrude(armFootprint(elbow,tip,27),armZ-14,armZ+2,PALETTE.white);
    extrude(ring(...tip,21),armZ-27,armZ-12,PALETTE.pink);
    extrude(ring(...tip,6),penZ+8,Math.max(penZ+16,armZ-12), magnet ? PALETTE.mint : PALETTE.dark);
    extrude(ring(...tip,3.5),penZ,penZ+8,magnet ? PALETTE.mint : PALETTE.dark);
    for (const {points,color} of faces.sort((a,b) => a.depth-b.depth)) polygon(points,color,"#3b545130");

    for (const [text,point] of [
      ["J1",[0,0,321]], ["J2",[...elbow,armZ+39]], ["Z",[...tip,armZ+14]]
    ]) {
      const [x,y] = project(point);
      ctx.font = "700 12px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const w = ctx.measureText(text).width+13;
      ctx.beginPath();
      ctx.roundRect(x-w/2,y-9,w,18,5);
      ctx.fillStyle = "#173c36";
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.fillText(text,x,y+.5);
    }
  }

  function orbit(dx,dy) {
    yaw += dx;
    tilt = Math.max(12,Math.min(90,tilt+dy));
    refresh();
  }
  canvas.addEventListener("pointerdown", event => {
    if (event.button !== 0 || drag) return;
    drag = {id:event.pointerId,x:event.clientX,y:event.clientY};
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener("pointermove", event => {
    if (drag?.id !== event.pointerId) return;
    orbit((event.clientX-drag.x)*.5,(event.clientY-drag.y)*.4);
    drag.x = event.clientX;
    drag.y = event.clientY;
  });
  canvas.addEventListener("lostpointercapture", () => { drag = null; });
  canvas.addEventListener("keydown", event => {
    const rotation = {ArrowLeft:[-8,0],ArrowRight:[8,0],ArrowUp:[0,6],ArrowDown:[0,-6]}[event.key];
    if (!rotation) return;
    event.preventDefault();
    orbit(...rotation);
  });
  resetButton.addEventListener("click", () => {
    ({yaw,tilt} = VIEW);
    refresh();
  });
  topButton.addEventListener("click", () => { yaw = 0; tilt = 90; refresh(); });
  new ResizeObserver(([entry]) => {
    ({width,height} = entry.contentRect);
    pixelRatio = Math.min(2,window.devicePixelRatio || 1);
    canvas.width = Math.round(width*pixelRatio);
    canvas.height = Math.round(height*pixelRatio);
    refresh();
  }).observe(canvas);

  return {update(snapshot) { current = snapshot; refresh(); }};
}
