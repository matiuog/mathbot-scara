import { roseEntryIndex } from "./model.js";

// Same joint targets as the rose model, with time compressed for simulation.
export function previewMotion(command,state,profile) {
  const [verb,arg] = command.split(" ");
  const [s1,s2] = state.xyScale ?? [11.111,7.9252];
  const home = profile.easy ? profile.centerAngles : [0,0];
  const pulses = ([a,b],z) => [Math.round((a-home[0])*s1),Math.round((b-home[1])*s2),z];
  const start = state.pos;
  const center = pulses(profile.centerAngles,start[2]);
  const segments = [];
  const add = (position,ms,{draw=false,magnet=false}={}) => segments.push({position,ms,draw,magnet});

  if (["m","p","zt"].includes(verb)) {
    add(center,1050);
  } else if (["b","fisv","zg"].includes(verb)) {
    add([start[0],start[1],0],350);
    add([0,0,0],1050);
  } else if (["r","d","dm","rd"].includes(verb)) {
    const draw = verb !== "r";
    const z = verb === "rd" ? state.direct.depth : verb === "d" ? start[2] || state.contact : start[2];
    const entry = verb === "rd" ? roseEntryIndex(profile,[s1,s2]) : 0;
    const anglesAtEntry = profile.pathAngles[entry];
    const arrival = pulses(anglesAtEntry,start[2]);
    const transitMs = verb === "rd" ? Math.max(250,Math.max(...arrival.slice(0,2).map(Math.abs))) : 900;
    if (!state.atStart && !profile.easy) add(arrival,transitMs);
    let previous = pulses(anglesAtEntry,z);
    if (z !== start[2]) add(previous,350);
    const count = profile.pathAngles.length-1;
    for(let i=1;i<=count;i++) {
      const target = pulses(profile.pathAngles[(entry+i)%count],z);
      if (target[0] === previous[0] && target[1] === previous[1]) continue;
      add(target,22,{draw});
      previous = target;
    }
    if (verb !== "dm" || profile.easy) {
      if (z) add(pulses(anglesAtEntry,0),350);
      if (!profile.easy) add([0,0,0],transitMs);
    }
  } else if (verb === "fise" || verb === "fisr") {
    const {pickup,direction} = state.physics;
    const loaded = verb === "fisr";
    const z = Math.round((pickup-40)*state.zScale);
    add([0,0,Math.round(pickup*state.zScale)],750);
    add([0,0,z],680,{magnet:loaded});
    add([Math.round(90*direction*s1),0,z],1200,{magnet:loaded});
  } else if (verb === "fism") {
    add(start,500,{magnet:true});
  } else if (verb === "zmm") {
    const z = start[2]+Math.round(Number(arg)*state.zScale);
    if (z >= 0 && z <= Math.floor(state.zLimit*state.zScale)) add([start[0],start[1],z],420);
  } else {
    const axis = ["j1","j2","z"].indexOf(verb === "j2l" ? "j2" : verb);
    if (axis >= 0) {
      const next = [...start];
      next[axis] += Number(arg);
      if (axis !== 2 || !state.direct?.teaching || (next[2] >= 0 && next[2] <= 1000)) add(next,650);
    }
  }
  return segments;
}

export function playPreview(start,segments,update,done) {
  let started, frame;
  const sample = now => {
    started ??= now;
    let time = now-started;
    let from = start;
    for (const {position,ms,draw,magnet} of segments) {
      if (time <= ms) {
        const progress = time/ms;
        update({position:position.map((value,i) => from[i]+(value-from[i])*progress),draw,magnet});
        frame = requestAnimationFrame(sample);
        return;
      }
      // Emit the boundary when a browser frame skips a waypoint or phase.
      if (time-ms < 22) update({position,draw,magnet});
      time -= ms;
      from = position;
    }
    done();
  };
  frame = requestAnimationFrame(sample);
  return () => cancelAnimationFrame(frame);
}
