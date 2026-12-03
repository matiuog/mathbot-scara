import { DEFAULT_PROFILE, PROFILES, emptyState, decodeState, decodePose, plot } from "./model.js";
import { SerialLink } from "./serial.js";
import { createScene, toolPosition } from "./scene.js";
import { previewMotion, playPreview } from "./preview.js";
import { bindCamera } from "./camera.js";

const $ = id => document.getElementById(id);
const axisButtons = [...document.querySelectorAll("[data-axis]")];
const fmt = (n, digits = 1) => Number(n).toLocaleString("es", {maximumFractionDigits: digits});
const supportsSerial = "serial" in navigator;
const scene = createScene($("robot-scene"),$("view-perspective"),$("view-top"));
let mode = "off", state = emptyState(), profileId = DEFAULT_PROFILE, link = null, pending = null;
let timer, demoTimer, stopping = false, receivedStop = false, verifyReturn = false;
const demoFixedSaved = new Map();
let confirmFixedRun = false, demoDepth = 0;
let livePose = null, cancelPreview = null, manualToolDown = false;
let tracedPoints = [];
const logLines = [];
let handshakeLines, handshakeFrame;

const atHome = () => state.pos.every(value => value === 0);
const active = () => mode === "usb" || mode === "demo";
const usesFixedHome = () => state.fixed !== null &&
  (profileId === DEFAULT_PROFILE || (!!state.direct?.vertical && !!PROFILES[profileId].fixedLimits));
const pathFits = () => {
  const shape = PROFILES[profileId];
  return state.j1Limit >= shape.j1 && -state.j2Limit >= shape.j2;
};

function suggestLimits(id) {
  const shape = PROFILES[id];
  $("limit-j1").value = shape.easy || shape.scale === 1 ? Math.ceil(shape.j1) + 1 : "";
  $("limit-j2").value = shape.easy || shape.scale === 1 ? Math.ceil(shape.j2) + 2 : "";
}

function log(message) {
  logLines.push(message);
  $("log").textContent = logLines.slice(-75).join("\n");
  $("log").scrollTop = $("log").scrollHeight;
  if(logLines.length > 150) logLines.splice(0,75);
}

function notice(message, tone = "") {
  $("message").textContent = message;
  $("notice").dataset.tone = tone;
}

function renderLive() {
  const profile = PROFILES[profileId];
  const position = livePose?.position ?? state.pos;
  const scales = state.xyScale ?? [11.111,7.9252];
  const angles = scales.map((scale,i) => (profile.easy ? profile.centerAngles[i] : 0) + position[i]/scale);
  const down = state.zScale ? position[2]/state.zScale : Math.max(-20,Math.min(100,position[2]*.08));
  const verb = pending?.command.split(" ")[0];
  const drawingDepth = verb === "rd" ? state.direct.depth : state.pos[2] || state.contact;
  const marking = livePose?.draw ?? (verb === "dm" ||
    (["d","rd"].includes(verb) && drawingDepth > 0 && position[2] === drawingDepth));
  const magnet = !!livePose?.magnet;
  const tipHeight = (state.contact && state.zScale ? state.contact/state.zScale : 58)-down;

  if (livePose && !stopping && marking && tracedPoints.length < 5000) {
    const {tip} = toolPosition(angles);
    const last = tracedPoints.at(-1);
    if (!last || Math.hypot(tip[0]-last[0],tip[1]-last[1]) >= .5) tracedPoints.push(tip);
  }
  scene.update({profile,angles,down,tipHeight,mark:marking || manualToolDown,magnet,trace:tracedPoints});

  const usb = mode === "usb";
  $("live-status").textContent = mode === "demo" ? "Simulación" : usb ?
    state.telemetry ? "Arduino · pulsos en vivo" : "Arduino · posición al terminar" : "Vista previa";
  $("live-motion").textContent = stopping ? "Deteniendo…" : pending?.motion ? pending.phase || pending.label :
    state.atStart ? "En el centro de la rosa" : state.physics?.atDrop ? "En zona de depósito" :
    !state.home && active() ? "Cero pendiente" : atHome() ? "Posición inicial" : "En reposo";
  $("live-j1").textContent = state.home ? `${fmt(angles[0])}°` : "—";
  $("live-j2").textContent = state.home ? `${fmt(angles[1])}°` : "—";
  $("live-z").textContent = state.home ? state.zScale ? `${fmt(down)} mm` : `${fmt(position[2],0)} pulsos` : "—";
  $("live-magnet").hidden = !magnet;
  $("live-detail").textContent = usb ?
    state.telemetry ? "Posición estimada por pulsos. Usa la cámara para comprobar el movimiento del brazo." :
      "Sube el sketch actualizado si quieres ver la posición mientras el brazo se mueve." :
    mode === "demo" ? "Movimiento simulado a velocidad de vista previa." : "Arrastra el modelo para girar la vista.";
  position.forEach((value,i) => {
    $(`pos${i}`).textContent = active() ? fmt(value,0) : "—";
  });
}

function render() {
  const shape = PROFILES[profileId], busy = !!pending || stopping;
  const full = shape.scale === 1;
  const fixed = state.fixed?.active, savedFixed = fixed && state.fixed.saved && state.dry;
  const directAvailable = usesFixedHome() && !!state.direct;
  const teaching = !!state.direct?.teaching;
  const ready = active() && state.home && !busy && !verifyReturn, isHome = atHome();
  const atContact = state.contact > 0;
  const hasZ = state.zScale > 0 && state.zLimit > 0;
  const physics = state.physics;
  const physicsConfigured = !!physics?.pickup;
  const physicsReady = ready && !!physics && hasZ;
  const pickupAxisReady = physicsReady && !state.atStart && !physics.atDrop && !state.pos[0] &&
    !state.pos[1] && state.pos[2] >= 0 && state.pos[2] <= Math.floor(state.zLimit * state.zScale + .001);
  const holdMs = 850 + Math.round(40 * state.zScale) * 6.6 + Math.round(90 * (state.xyScale?.[0] ?? 11.111)) * 10.1;
  const canAdjustZ = ready && state.atStart && state.dry && hasZ && !teaching;
  const supportsXY = mode === "demo" || !!state.xyScale;
  const zIncrement = Number($("z-step").value);
  const isSavedDepth = state.pos[2] === 0 || state.pos[2] === state.contact;
  $("connection").className = "status " + ({usb:"online",demo:"demo",wait:"wait"}[mode] || "");
  const statusText = {off:"Sin conexión",usb:"Arduino conectado",demo:"Simulación",wait:"Conectando…"}[mode];
  $("connection").replaceChildren(document.createElement("i"), document.createTextNode(statusText));
  $("connect").textContent = mode === "usb" ? "Desconectar USB" : "Conectar Arduino";
  $("connect").disabled = !supportsSerial || mode === "wait" || busy;
  $("demo").textContent = mode === "demo" ? "Salir de simulación" : "Probar simulación";
  $("demo").hidden = mode === "usb" || mode === "wait";
  $("demo").disabled = busy;
  $("stop").disabled = !active() || stopping;
  $("profile").value = profileId;
  $("profile").disabled = busy || verifyReturn || mode === "wait" ||
    (active() && (state.pos[2] !== 0 || state.atStart || physics?.atDrop));
  $("home").disabled = !active() || busy || verifyReturn || state.atStart || physics?.atDrop;
  $("home").textContent = usesFixedHome() ? "Fijar cero en mis marcas" : "Fijar cero manual";
  if ($("direct-rose").hidden === directAvailable) {
    $("direct-rose").hidden = !directAvailable;
    $("guided-workflow").open = !directAvailable;
  }
  const directReady = ready && fixed && isHome && !state.atStart && !physics?.atDrop && pathFits();
  $("direct-hint").textContent = teaching ? "Ajusta la altura con los botones y guarda cuando el plumón toque la hoja." :
    state.direct?.depth ? "Con la hoja y el brazo en sus marcas, el robot va al inicio del trazo, baja el plumón, dibuja y regresa al cero." :
    "Guarda una vez la altura en la que la punta toca el papel.";
  $("draw-direct").disabled = !directReady || !state.direct?.depth;
  $("teach-pen").hidden = teaching;
  $("teach-pen").disabled = !directReady;
  $("pen-adjust").hidden = !teaching;
  $("fixed-depth-readout").textContent = `Bajada actual: ${state.pos[2]} pulsos`;
  $("direct-z-down").disabled = !ready || !teaching;
  $("direct-z-up").disabled = !ready || !teaching || state.pos[2] === 0;
  $("save-pen").disabled = !ready || !teaching || state.pos[2] <= 0;
  $("cancel-pen").disabled = !ready || !teaching;
  $("dry").disabled = !ready || !isHome || !pathFits();
  $("dry").hidden = savedFixed;
  $("verify-center").disabled = !ready || !isHome || !pathFits() || !supportsXY;
  $("verify-center").hidden = savedFixed;
  $("start").disabled = !ready || !isHome || !state.dry;
  $("redo-fixed").hidden = !savedFixed;
  $("redo-fixed").disabled = !ready || !isHome || state.atStart;
  $("back").disabled = !ready || !state.atStart;
  $("raise").disabled = !canAdjustZ || state.pos[2] === 0;
  $("lower").disabled = !canAdjustZ;
  $("raise").textContent = `↑ Subir ${fmt(zIncrement,2)} mm`;
  $("lower").textContent = `↓ Bajar ${fmt(zIncrement,2)} mm`;
  $("contact").disabled = !canAdjustZ || state.pos[2] <= 0;
  $("draw").disabled = !ready || teaching || !state.dry || !atContact || !isSavedDepth || !(isHome || state.atStart);
  $("manual-rose").hidden = !shape.easy && !full;
  $("z-controls").hidden = !!fixed;
  const manualPosition = full ? state.atStart && state.pos[2] === 0 : isHome && !state.atStart;
  $("draw-manual").disabled = !ready || teaching || !state.dry || !manualPosition;
  $("manual-hint").textContent = savedFixed ?
    "En el centro, desliza el plumón hasta que roce la hoja. Levántalo antes de regresar al cero." :
    full ?
    "Tras el ensayo, pulsa Ir al inicio de la rosa. En el centro, ajusta el plumón en su soporte hasta que roce la hoja. Levántalo a mano después de dibujar y antes de regresar al cero." :
    "Tras probar en el aire, ajusta el plumón en su soporte hasta que roce la hoja. Levántalo a mano al terminar.";
  $("save-limits").disabled = !ready || !isHome || state.atStart;
  $("save-cal-xy").disabled = !ready || !isHome || !supportsXY || shape.easy;
  $("save-cal-z").disabled = !ready || !isHome;
  $("save-limit-z").disabled = !ready || state.zScale <= 0 || !(isHome || (state.atStart && state.pos[2] === 0));
  for(const button of axisButtons) button.disabled = !ready || state.atStart || physics?.atDrop;
  $("save-physics").disabled = !physicsReady || !isHome;
  $("physics-test").disabled = !physicsReady || !isHome || !physicsConfigured || !$("physics-clearance").checked;
  $("physics-magnet").disabled = !pickupAxisReady;
  $("physics-back").disabled = !ready || !physics?.atDrop;
  $("physics-run").disabled = $("physics-test").disabled || !physics?.dry || holdMs >= 20000 || !$("physics-magnet-ok").checked;
  $("physics-state").textContent = physics?.atDrop ? "Sobre la bandeja" : physics?.dry ? "Ensayo completado" :
    physicsConfigured ? "Recogida guardada" : "Sin configurar";
  $("physics-hint").textContent = mode === "usb" && !physics ? "Sube el sketch actualizado para usar Física." :
    !hasZ ? "Registra el cero, calibra Z y guarda el tope de bajada." :
    physicsConfigured ? `Recogida a ${fmt(physics.pickup)} mm, giro ${physics.direction > 0 ? "antihorario" : "horario"}.` +
      (holdMs >= 20000 ? " Con esta calibración, la fase con imán excede su límite de 20 s." : "") :
    "Introduce la distancia medida y guarda la recogida.";
  $("reference").textContent = verifyReturn ? "Regreso por verificar" : state.home ? "Cero registrado" : "Cero pendiente";
  $("home-instructions").textContent = shape.easy ?
    "Plumón elevado sobre el centro y codo plegado como en el plano. Entonces fija el cero." :
    "Alinea la base, el codo y el plumón en línea recta hacia adelante. Deja el plumón arriba y fija el cero.";
  $("fixed-status").hidden = !usesFixedHome();
  $("fixed-status").textContent = state.fixed?.saved ?
    "Montaje fijo · recorrido guardado en el Arduino." : "Montaje fijo · usa las medidas de base y codo ya tomadas.";
  $("limit-label-j1").textContent = shape.easy ? "Base en ambos sentidos (°)" : "Base antihoraria (°)";
  $("limit-label-j2").textContent = shape.easy ? "Codo en ambos sentidos (°)" : "Codo horario (°)";
  $("return-check").hidden = !verifyReturn;
  $("return-hint").textContent = confirmFixedRun ?
    "Si J2 siguió el trazo y el brazo volvió a tus marcas, confirma para guardar el recorrido en el Arduino." :
    "El contador llegó a cero. Compara los brazos y Z con sus marcas físicas.";
  $("confirm-return").disabled = busy;
  $("report-return").disabled = busy;
  $("dry-hint").textContent = savedFixed ? "Lleva el plumón levantado hasta el inicio de la rosa." :
    fixed ? "Con la hoja en sus marcas y los brazos libres, ensaya el recorrido en el aire." :
    state.dry ? "Barrido completado. Comprueba que el brazo volvió a la marca." :
    shape.easy ? "Comprueba que haya espacio a ambos lados de la postura inicial. Guarda los límites en Calibración." :
    full ? "Confirma el espacio de giro y guarda los límites en Calibración. Comprueba el centro marcado antes de ensayar el recorrido completo." :
    "Guarda los límites de giro que comprobaste en el robot.";
  $("contact-hint").textContent = state.atStart && !state.dry ? "Comprueba la marca del centro y vuelve al cero para hacer el barrido." :
    atContact && !isSavedDepth ? "La altura cambió. Guarda el contacto de nuevo." : atContact ?
    `Altura guardada · ${fmt(state.contact / state.zScale, 2)} mm desde arriba.` :
    state.atStart && !hasZ ? "Calibra Z desde el cero y guarda el tope de bajada." :
    "Fija la hoja y baja hasta que la punta apenas la toque.";
  $("limit-status").textContent = state.j1Limit > 0 ? `Guardados: ${fmt(state.j1Limit)}° / ${fmt(-state.j2Limit)}°` : "";
  $("xy-status").textContent = state.xyScale ? state.xyScale.map(value => fmt(value,2)).join(" / ") + " pulsos/°" :
    mode === "usb" ? "Sube el sketch actualizado para calibrar J1/J2 desde el panel." : "";
  $("z-status").textContent = state.zScale > 0 ? `${fmt(state.zScale,2)} pulsos/mm` + (hasZ ? ` · tope ${fmt(state.zLimit,2)} mm` : "") : "";
  $("dimensions").textContent = `${fmt(shape.w / 10)} × ${fmt(shape.h / 10)} cm`;
  $("need-j1").textContent = `${shape.easy ? "±" : "+"}${fmt(shape.j1)}°`;
  $("need-j2").textContent = `${shape.easy ? "±" : "−"}${fmt(shape.j2)}°`;
  $("path-ready").textContent = pathFits() ? "Dentro de límites" : "Recorrido del modelo";
  $("placement").textContent = `Hoja ${shape.horizontal ? "horizontal" : "vertical"} · borde más cercano a ${fmt(shape.left/10)} cm del centro de la base. Centra la hoja sobre la línea del brazo recto.`;
  const [baseAngle,elbowAngle] = shape.centerAngles;
  $("center-target").textContent = shape.easy ?
    "Desde J1, marca el codo a 21,5 cm hacia adelante y 7,6 cm hacia el lado antihorario. Marca el plumón a 32,8 cm hacia adelante sobre la línea recta." :
    `Centro previsto desde J1: ${fmt(shape.x/10)} cm hacia adelante${shape.y ? ` y ${fmt(shape.y/10)} cm hacia el lado antihorario` : ""} · base +${fmt(baseAngle)}° y codo −${fmt(-elbowAngle)}°.`;
  $("arm-legend").textContent = shape.easy || state.atStart ? "Brazo previsto en el centro" : "Brazo recto";
  plot($("plot"),shape,state.atStart);
  renderLive();
}

function clearPending() {
  clearTimeout(timer);
  cancelPreview?.();
  cancelPreview = null;
  livePose = null;
  pending = null;
}

function finish(next) {
  state = next;
  if (profileId !== next.profile) suggestLimits(next.profile);
  profileId = next.profile;
  if(stopping && !receivedStop) {
    render();
    return;
  }
  const previous = pending;
  const response = previous?.response;
  if (previous?.command === "dm" && response?.startsWith("Rosa terminada")) manualToolDown = true;
  clearPending();
  if(mode === "wait") {
    mode = "usb";
    notice("Arduino conectado. Confirma la posición inicial antes de mover los motores.");
  } else if(stopping) {
    stopping = false;
    verifyReturn = false;
    confirmFixedRun = false;
    notice("Movimiento detenido. Comprueba la posición y vuelve a fijar el cero.", "error");
  } else if(previous) {
    const text = response || previous.label + " completado.";
    verifyReturn = next.home && atHome() && !next.atStart &&
      /^(De vuelta en el cero manual|Barrido en seco terminado|Rosa terminada|Altura guardada\. Comprueba)/i.test(text);
    confirmFixedRun = verifyReturn && previous.command === "r" && next.fixed?.active && !next.fixed.saved;
    const rejected = /^(usa|registra|completa|calibra|vuelve|parte|configura|confirma el recorrido|formato|en el inicio de la rosa|l[ií]mite Z alcanzado|trayectoria fuera)/i.test(text);
    notice(verifyReturn ? "Cuentas en cero. Revisa las marcas del robot antes de continuar." : text,
      rejected ? "error" : verifyReturn ? "working" : "");
  }
  render();
}

function onLine(line) {
  if(!line) return;
  if(line.startsWith("@pose ")) {
    const pose = decodePose(line);
    if (pose && mode === "usb" && state.home && !stopping) {
      livePose = pose;
      renderLive();
    }
    return;
  }
  if(mode === "wait") {
    handshakeLines++;
    if(line.startsWith("@state ")) handshakeFrame = line;
  }
  if(line === "MathBotRosa USB listo." && mode === "usb") {
    void detach("El Arduino se reinició. Conecta de nuevo y vuelve a fijar el cero.","error");
    return;
  }
  const next = decodeState(line);
  if(next) { finish(next); return; }
  if(line.startsWith("@state ")) {
    log("Trama de conexión no reconocida: " + line);
    return;
  }
  log(line);
  if(pending) pending.response = line;
  if(pending && line.startsWith("Fisica: ")) {
    pending.phase = line.slice(8).replace(/^./, initial => initial.toUpperCase());
    notice(line.replace("Fisica:", "Física:"), "working");
    renderLive();
  }
  if(line.startsWith("Parado.")) receivedStop = true;
}

async function detach(message,tone = "") {
  const old = link;
  link = null;
  clearPending();
  clearTimeout(demoTimer);
  stopping = receivedStop = false;
  verifyReturn = false;
  confirmFixedRun = false;
  manualToolDown = false;
  tracedPoints = [];
  mode = "off";
  state = emptyState();
  $("physics-clearance").checked = $("physics-magnet-ok").checked = false;
  notice(message,tone);
  render();
  await old?.close();
}

async function connect() {
  if(mode === "usb") {
    await detach("USB desconectado. El driver puede seguir energizado.");
    return;
  }
  if(!supportsSerial || pending || stopping) return;
  state = emptyState();
  mode = "wait";
  verifyReturn = false;
  $("physics-clearance").checked = $("physics-magnet-ok").checked = false;
  handshakeLines = 0;
  handshakeFrame = "";
  notice("Selecciona el Arduino UNO en la ventana del navegador.", "working");
  render();
  const connection = new SerialLink(onLine, () => {
    if(link === connection) void detach("Se perdió el USB. Si el robot sigue en movimiento, usa el corte físico y asegura Z.", "error");
  });
  link = connection;
  try {
    await connection.open();
    notice("Puerto abierto. Esperando respuesta del sketch a 115200…", "working");
    // El UNO puede reiniciarse al abrir el puerto. El sondeo solo pide estado.
    await new Promise(resolve => setTimeout(resolve,1500));
    for(let attempt = 1; attempt <= 5 && link === connection && mode === "wait"; attempt++) {
      log(`USB · consulta de estado ${attempt}/5`);
      await connection.send("\n@\n");
      await new Promise(resolve => setTimeout(resolve,1250));
    }
    if(link !== connection || mode !== "wait") return;
    const message = handshakeFrame ?
      "El Arduino respondió con una trama que el panel no reconoce. Abre Registro para ver la respuesta." :
      handshakeLines ?
        "El puerto envió texto, pero no confirmó la conexión del panel. Revisa Registro para ver qué respondió." :
        "El puerto abrió, pero no llegaron datos. Selecciona el Arduino UNO o usbmodem en Chrome y vuelve a conectar.";
    document.getElementById("registro").open = true;
    await detach(message,"error");
  } catch (error) {
    if(link === connection) await detach(error.name === "NotFoundError" ?
      "Selección de puerto cancelada. Puedes volver a conectar o probar la simulación." :
      "No se pudo abrir el puerto. Cierra el Monitor Serie y verifica el cable USB.", "error");
  }
}

function demoReply(command) {
  const [verb, first, second] = command.split(" ");
  const n = Number(first);
  const copy = {...state,pos:[...state.pos],physics:{...state.physics},fixed:{...state.fixed},direct:{...state.direct}};
  const toScale = (d,r) => 100 / (2 * Math.asin(d / (2 * r)) * 180 / Math.PI);
  let text = "";
  if(verb === "h" || verb === "hf") {
    copy.home = true; copy.pos = [0,0,0]; copy.dry = copy.atStart = false; copy.contact = 0;
    text = "Cero manual registrado.";
    copy.physics = {pickup:0,direction:1,dry:false,atDrop:false};
    copy.fixed.active = verb === "hf";
    if(copy.fixed.active) {
      copy.xyScale = [toScale(61,364.5),toScale(30,136.5)];
      [copy.j1Limit,copy.j2Limit] = PROFILES[copy.profile].fixedLimits;
      copy.dry = copy.fixed.saved;
      text = copy.dry ? "Cero fijado. Recorrido guardado listo para repetir." :
        "Cero fijado. Prueba el recorrido en el aire para guardarlo.";
    }
  } else if(verb === "gf" || verb === "rf") {
    copy.fixed.saved = verb === "gf";
    demoFixedSaved.set(copy.profile,copy.fixed.saved);
    if(!copy.fixed.saved) copy.dry = false;
    text = copy.fixed.saved ? "Recorrido fijo guardado en la simulación." : "Recorrido fijo pendiente de un nuevo ensayo.";
  } else if(verb === "tam") {
    const next = PROFILES.findIndex(profile => profile.cmd === first);
    const changesHome = !!PROFILES[state.profile].easy !== !!PROFILES[next].easy;
    if(!changesHome && !atHome()) {
      onLine("Vuelve a la posición inicial antes de cambiar el tamaño.");
      finish(copy);
      return;
    }
    copy.profile = next;
    copy.fixed.active = copy.fixed.active && !!PROFILES[next].fixedLimits;
    copy.fixed.saved = !!demoFixedSaved.get(next);
    if(changesHome) {
      copy.home = false; copy.j1Limit = copy.j2Limit = 0;
    }
    copy.dry = copy.fixed.active && copy.fixed.saved; copy.contact = 0;
    if(copy.fixed.active) [copy.j1Limit,copy.j2Limit] = PROFILES[next].fixedLimits;
    text = "Tamaño seleccionado. Revisa los límites de giro.";
  } else if(verb === "lim") {
    if(n < PROFILES[profileId].j1 || -Number(second) < PROFILES[profileId].j2) {
      text = "Trayectoria fuera de los límites introducidos.";
    } else {
      copy.j1Limit = n; copy.j2Limit = Number(second); copy.dry = false;
      if(copy.fixed.active) {
        demoFixedSaved.delete(copy.profile);
        copy.fixed.saved = copy.fixed.active = false;
      }
      text = "Límites guardados.";
    }
  } else if(verb === "calxy") {
    copy.xyScale = [toScale(n,364.5),toScale(Number(second),136.5)];
    if(copy.fixed.active) {
      demoFixedSaved.delete(copy.profile);
      copy.fixed.saved = copy.fixed.active = false;
    }
    copy.dry = false; copy.contact = 0;
    text = "Escalas guardadas. Comprueba el centro con Z arriba.";
  } else if(verb === "calz") {
    copy.zScale = 100/n; copy.contact = copy.zLimit = 0;
    copy.physics.pickup = 0; copy.physics.dry = false;
    text = "Escala de Z guardada.";
  } else if(verb === "zlim") {
    copy.zLimit = n;
    if(copy.contact > n * copy.zScale) copy.contact = 0;
    text = "Tope de bajada guardado.";
  } else if(verb === "fis") {
    if(n > copy.zLimit) {
      text = "Configura una altura de recogida dentro del tope.";
    } else {
      copy.physics = {pickup:n,direction:Number(second),dry:false,atDrop:false};
      text = "Recogida guardada. Ensaya sin carga ni electroimán.";
    }
  } else if(verb === "fise" || verb === "fisr") {
    copy.physics.atDrop = true; copy.physics.dry = true; copy.dry = false;
    copy.pos[0] = copy.physics.direction * Math.round(90 * (copy.xyScale?.[0] ?? 11.111));
    copy.pos[2] = Math.round((copy.physics.pickup-40)*copy.zScale);
    text = verb === "fise" ? "Ensayo de Física terminado. Verifica la llegada a la bandeja." :
      "Pieza liberada. El robot quedó sobre la bandeja.";
  } else if(verb === "fism") {
    text = "Pulso de electroimán terminado.";
  } else if(verb === "fisv") {
    copy.physics.atDrop = false;
    copy.pos = [0,0,0];
    text = "De vuelta en el cero manual.";
  } else if(verb === "r") {
    copy.dry = true; copy.enabled = true;
    text = "Barrido en seco terminado.";
  } else if(verb === "p" || verb === "m" || verb === "zt") {
    const shape = PROFILES[copy.profile];
    const scales = copy.xyScale ?? [11.111,7.9252];
    copy.atStart = true;
    copy.pos = shape.easy ? [0,0,0] : [...shape.centerAngles.map((a,i)=>Math.round(a * scales[i])),0];
    if(verb === "m") copy.dry = false;
    copy.direct.teaching = verb === "zt";
    text = verb === "zt" ? "Ajusta Z hasta que el plumón roce la hoja y guarda la altura." :
      verb === "m" ? "Centro de prueba. Compara con la marca y vuelve al cero." : "El plumón está elevado en el centro de la rosa.";
  } else if(verb === "c") {
    copy.contact = copy.pos[2];
    text = "Altura de dibujo guardada.";
  } else if(verb === "zg") {
    copy.direct.depth = demoDepth = copy.pos[2];
    copy.direct.teaching = copy.atStart = false;
    copy.pos = [0,0,0];
    text = "Altura guardada. Comprueba que el brazo regresó a sus marcas.";
  } else if(verb === "z" && copy.direct.teaching) {
    const next = copy.pos[2]+n;
    if(next >= 0 && next <= 1000) copy.pos[2] = next;
    text = `Bajada en pulsos: ${copy.pos[2]}`;
  } else if(["d","dm","rd","b"].includes(verb)) {
    if(verb !== "dm" || PROFILES[copy.profile].scale !== 1) {
      copy.pos = [0,0,0]; copy.atStart = false;
    }
    copy.direct.teaching = false;
    text = verb === "b" ? "De vuelta en el cero manual." :
      verb === "dm" ? "Rosa terminada. Levanta el plumón a mano antes de regresar al cero." : "Rosa terminada. Plumón arriba.";
  } else if(verb === "zmm") {
    const next = copy.pos[2]+Math.round(n*copy.zScale);
    if(next < 0 || next > Math.floor(copy.zLimit * copy.zScale)) text = "Límite Z alcanzado.";
    else { copy.pos[2] = next; text = `Z a ${fmt(next/copy.zScale,2)} mm de la marca superior.`; }
  } else {
    const axis = verb === "j1" ? 0 : verb.startsWith("j2") ? 1 : 2;
    copy.pos[axis] += n; copy.dry = false; copy.enabled = true;
    copy.physics.dry = false;
    text = `Pulsos enviados · ${copy.pos.join(" / ")}.`;
  }
  onLine(text);
  finish(copy);
}

function run(command,label,motion = false) {
  if(!active() || pending || stopping || verifyReturn) return;
  pending = {command,label,motion,response:""};
  const verb = command.split(" ")[0];
  if (["h","hf","tam","d","dm","rd","r"].includes(verb)) tracedPoints = [];
  if (["h","hf","m","p","b"].includes(verb)) manualToolDown = false;
  log((mode === "demo" ? "SIM › " : "USB › ") + command);
  notice(label + "…","working");
  render();
  if(mode === "demo") {
    const animation = motion ? previewMotion(command,state,PROFILES[profileId]) : [];
    if (animation.length) {
      cancelPreview = playPreview(state.pos,animation,pose => {
        livePose = pose;
        renderLive();
      },() => demoReply(command));
      return;
    }
    demoTimer = setTimeout(() => demoReply(command),motion ? 650 : 120);
    return;
  }
  timer = setTimeout(() => {
    notice("El Arduino no confirmó la orden. Envía Parar antes de continuar.", "error");
  }, motion ? 360000 : 6000);
  link.send("@" + command + "\n").catch(() => {
    void detach("Falló el envío. Si el robot sigue en movimiento, usa el corte físico y asegura Z.","error");
  });
}

async function stop() {
  if(!active() || stopping) return;
  clearTimeout(timer);
  clearTimeout(demoTimer);
  cancelPreview?.();
  cancelPreview = null;
  stopping = true;
  receivedStop = false;
  notice("Enviando parada…","working");
  log("› !");
  render();
  if(mode === "demo") {
    receivedStop = true;
    if(state.fixed?.active) demoFixedSaved.delete(state.profile);
    finish({...state,home:false,dry:false,atStart:false,contact:0,
      fixed:{active:false,saved:!!demoFixedSaved.get(state.profile)},
      direct:{depth:demoDepth,teaching:false,vertical:true},
      physics:state.physics ? {...state.physics,dry:false,atDrop:false} : null});
    return;
  }
  timer = setTimeout(() => {
    stopping = false;
    verifyReturn = false;
    state = {...state,home:false,dry:false,atStart:false,contact:0};
    notice("Parada sin confirmar. Si el robot sigue en movimiento, usa el corte físico y asegura Z.","error");
    render();
  }, 5000);
  try { await link.send("!"); }
  catch { await detach("Se perdió la conexión antes de confirmar la parada.","error"); }
}

$("connect").addEventListener("click",connect);
$("stop").addEventListener("click",stop);
$("confirm-return").addEventListener("click",() => {
  verifyReturn = false;
  if(confirmFixedRun) {
    confirmFixedRun = false;
    run("gf","Guardando el recorrido fijo");
    return;
  }
  notice("Marcas confirmadas. Puedes continuar.");
  render();
});
$("report-return").addEventListener("click",stop);
$("demo").addEventListener("click",() => {
  if(mode === "demo") {
    void detach("Simulación cerrada. Puedes conectar el Arduino por USB.");
    return;
  }
  mode = "demo";
  state = emptyState();
  state.physics = {pickup:0,direction:1,dry:false,atDrop:false};
  state.fixed = {active:false,saved:!!demoFixedSaved.get(profileId)};
  state.direct = {depth:demoDepth,teaching:false,vertical:true};
  state.profile = profileId;
  notice("Modo simulación. Los botones solo cambian el modelo.");
  render();
});
$("profile").addEventListener("change",event => {
  const selected = Number(event.target.value);
  if(active()) run("tam " + PROFILES[selected].cmd,"Aplicando tamaño");
  else {
    profileId = selected;
    suggestLimits(selected);
    render();
  }
});
$("home").addEventListener("click",() => run(usesFixedHome() ? "hf" : "h","Registrando cero"));
for(const [id,command,label,motion] of [
  ["draw-direct","rd","Dibujando la rosa",true],
  ["teach-pen","zt","Yendo al centro para ajustar el plumón",true],
  ["save-pen","zg","Guardando la altura y volviendo al cero",true],
  ["cancel-pen","b","Volviendo al cero",true],
  ["dry","r","Trazando en el aire",true],["redo-fixed","rf","Preparando nuevo ensayo",false],
  ["verify-center","m","Yendo al centro de prueba",true],
  ["start","p","Yendo al inicio de la rosa",true],["contact","c","Guardando altura",false],
  ["draw","d","Dibujando la rosa",true],["draw-manual","dm","Dibujando con Z fijo",true],
  ["back","b","Volviendo al cero",true],
  ["physics-test","fise","Ensayando Física",true],["physics-run","fisr","Recogiendo la pieza",true],
  ["physics-magnet","fism","Probando electroimán",false],["physics-back","fisv","Regresando de la bandeja",true]
]) $(id).addEventListener("click",()=>run(command,label,motion));
$("direct-z-up").addEventListener("click",() => run("z -" + $("fixed-z-step").value,"Subiendo el plumón",true));
$("direct-z-down").addEventListener("click",() => run("z " + $("fixed-z-step").value,"Bajando el plumón",true));
$("physics-form").addEventListener("submit",event => {
  event.preventDefault();
  $("physics-clearance").checked = $("physics-magnet-ok").checked = false;
  run(`fis ${Number($("physics-depth").value)} ${Number($("physics-direction").value)}`,"Guardando recogida");
});
for(const id of ["physics-clearance","physics-magnet-ok"]) $(id).addEventListener("change",render);
$("z-step").addEventListener("change",render);
$("raise").addEventListener("click",() => run("zmm -" + Number($("z-step").value),"Subiendo el plumón",true));
$("lower").addEventListener("click",() => run("zmm " + Number($("z-step").value),"Bajando el plumón",true));

for(const button of axisButtons) button.addEventListener("click",() => {
  const index = Number(button.dataset.axis);
  const axis = ["j1",$("slow").checked?"j2l":"j2","z"][index];
  const count = Number($("pulse-count").value) * Number(button.dataset.sign);
  run(axis + " " + count,"Moviendo " + ["la base","el codo","Z"][index],true);
});

$("limits-form").addEventListener("submit",event => {
  event.preventDefault();
  run(`lim ${Number($("limit-j1").value)} ${-Number($("limit-j2").value)}`,"Guardando límites");
});
$("cal-z-form").addEventListener("submit",event => {
  event.preventDefault();
  run(`calz ${Number($("measured-z").value)}`,"Calibrando Z");
});
$("cal-xy-form").addEventListener("submit",event => {
  event.preventDefault();
  run(`calxy ${Number($("measured-j1").value)} ${Number($("measured-j2").value)}`,"Calibrando base y codo");
});
$("limit-z-form").addEventListener("submit",event => {
  event.preventDefault();
  run(`zlim ${Number($("limit-z").value)}`,"Guardando tope de bajada");
});
window.addEventListener("beforeunload",event => {
  if(mode === "usb" && (pending?.motion || stopping)) {
    event.preventDefault();
    event.returnValue = "";
  }
});
bindCamera({
  video:$("robot-camera"),placeholder:$("camera-placeholder"),startButton:$("camera-start"),
  stopButton:$("camera-stop"),source:$("camera-source"),status:$("camera-status")
});
new ResizeObserver(() => plot($("plot"),PROFILES[profileId],state.atStart)).observe($("plot"));
if(!supportsSerial) notice("Abre el panel en Chrome de escritorio para conectar por USB. Aquí puedes usar la simulación.");
suggestLimits(profileId);
render();
