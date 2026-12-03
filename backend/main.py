from contextlib import asynccontextmanager
import asyncio
import csv
from io import StringIO
from pathlib import Path
from time import monotonic
from typing import Literal
from urllib.parse import urlparse

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
import numpy as np
from pydantic import Field

from .automation import Step, drawing_steps, drop_position, optimize_rose, rose_points, rose_trace, sorting_steps
from .controller import Controller
from .robotics import MotionError, internal
from .settings import Axes, Finite, Model, Pick, Point, ROOT, Rose, Settings, Store, ToolName


class Command(Model):
    action: Literal["joint", "cartesian", "home", "rest", "save", "recall", "reference_set",
                    "reference_test", "reference_confirm", "tool", "tcp_confirm", "tcp_contact", "tcp_stroke", "stop", "cancel",
                    "rearm", "pause", "resume", "pen_confirm", "magnet_on", "magnet_off",
                    "speed", "scenario", "mode", "disconnect", "sensor_test", "reset_rose",
                    "physical_arm", "physical_disarm", "physical_jog"]
    axis: int | None = Field(default=None, ge=0, le=3)
    pulses: int | None = Field(default=None, ge=-50, le=50)
    axes: Axes | None = None
    xyz: Point | None = None
    yaw: Finite | None = None
    branch: Literal["nearest", "up", "down"] = "nearest"
    speed: Finite = Field(default=60, gt=0, le=100)
    tool: ToolName | None = None
    name: str = Field(default="", max_length=50)
    confirmed: bool = False
    seconds: Finite = 3
    scenario: Literal["steel", "nonferrous", "clear", "unknown", "disconnect", "reconnect", "delay"] | None = None
    mode: Literal["simulation", "physical"] | None = None


class Connect(Model):
    port: str = Field(min_length=1, max_length=300)
    baud: int = Field(ge=1200, le=1000000)
    confirmed: bool
    active: bool = False


class PickRequest(Model):
    params: Pick
    cycles: int = Field(default=1, ge=1, le=20)


class Compare(Model):
    params: Rose
    csv: str = Field(max_length=250000)
    units: Literal["cm", "mm"] = "cm"


def required(value, label):
    if value is None:
        raise MotionError(f"Falta {label}.")
    return value


def confirmed(cmd):
    if not cmd.confirmed:
        raise MotionError("Confirma la comprobación antes de continuar.")


def local(host):
    return host in {"127.0.0.1", "localhost", "::1", "testserver"}


async def dispatch(c, cmd):
    action = cmd.action
    if action in {"joint", "cartesian", "home", "rest", "recall"}:
        c.ensure(reference=True)
        if c.mode == "physical":
            c.physical.verify_tool(c.settings.physical, c.tool)
        robot = c.robot
        speed = cmd.speed / 100 * robot.tool.max_speed
        if action == "cartesian":
            yaw = None if cmd.yaw is None else np.deg2rad(cmd.yaw)
            plan = robot.line(c.q, required(cmd.xyz, "la posición X, Y, Z"), speed, yaw, cmd.branch)
        else:
            if action == "recall" and cmd.name not in c.settings.saved:
                raise MotionError("La posición guardada no existe.")
            target = {"joint": internal(cmd.axes) if cmd.axes is not None else None, "home": c.origin,
                      "rest": internal(c.settings.geometry.rest),
                      "recall": internal(c.settings.saved[cmd.name]) if action == "recall" else None}[action]
            plan = robot.joint_path(c.q, required(target, "la posición articular"), speed)
        c.start("Control manual", [Step(plan.label, plan)])
    elif action == "save":
        c.ensure(reference=True)
        name = cmd.name.strip()
        if not name:
            raise MotionError("Introduce un nombre para la posición.")
        if name in c.settings.saved and not cmd.confirmed:
            raise MotionError("Ya existe una posición con ese nombre.")
        settings = c.settings.model_copy(deep=True)
        settings.saved[name] = tuple(c.status()["q"])
        c.set_settings(settings)
    elif action == "reference_set":
        confirmed(cmd)
        await c.set_reference(required(cmd.axes, "la referencia articular"))
    elif action == "reference_test":
        c.check_reference()
    elif action == "reference_confirm":
        confirmed(cmd)
        c.validate_reference()
    elif action == "tool":
        confirmed(cmd)
        c.change_tool(required(cmd.tool, "la herramienta"))
    elif action == "tcp_confirm":
        confirmed(cmd)
        c.ensure(reference=True)
        if c.mode == "physical":
            p = c.settings.physical
            if (c.tool == "sharpie" and p.sharpie_tcp is None) or (c.tool == "magnet" and (p.magnet_tcp is None or p.sensor_tcp is None)):
                raise MotionError("Guarda primero los TCP medidos en Calibración.")
        c.tcp_valid[c.tool] = True
        c.event("TCP y altura de trabajo confirmados por el operador.")
    elif action in {"tcp_contact", "tcp_stroke"}:
        c.ensure(reference=True, tool="sharpie" if action == "tcp_stroke" else None)
        if c.mode == "physical":
            c.physical.verify_tool(c.settings.physical, c.tool)
        robot, paper = c.robot, c.operating_settings.paper
        if not robot.geometry.z_enabled:
            raise MotionError("Realiza el ajuste de altura manual con el soporte Z fijo.")
        low = np.array([paper.x, paper.y]) + paper.margin
        high = np.array([paper.x + paper.width, paper.y + paper.height]) - paper.margin
        if np.any(high - low < 10):
            raise MotionError("El margen del papel deja poco espacio para la prueba.")
        pose = robot.fk(c.q)
        height = paper.surface + (paper.pen_down_height if c.tool == "sharpie" else robot.tool.work_height)
        if action == "tcp_contact":
            xy = np.clip(pose[:2], low + 5, high - 5)
            safe = height + max(paper.pen_up_height, paper.safe_clearance, robot.tool.safety_height)
            lift = robot.line(c.q, np.array([*pose[:2], max(safe, pose[2])]), 6, label="Separando el TCP")
            approach = robot.line(lift.q[-1], np.array([*xy, max(safe, pose[2])]), 10, label="Sobre el punto de prueba")
            contact = robot.line(approach.q[-1], np.array([*xy, height]), 6, label="Aproximación lenta al contacto")
            plans = [lift, approach, contact]
        else:
            if not (np.all(pose[:2] >= low - .01) and np.all(pose[:2] <= high + .01) and abs(pose[2] - height) < .01):
                raise MotionError("Realiza primero la aproximación al papel y comprueba el contacto.")
            x = pose[0] + (5 if pose[0] + 5 <= high[0] else -5)
            stroke = robot.line(c.q, np.array([x, pose[1], height]), 5, label="Línea de prueba de 5 mm")
            up = robot.line(stroke.q[-1], np.array([x, pose[1], height + paper.safe_clearance]),
                            6, label="Separando la punta del papel")
            plans = [stroke, up]
        c.start("Prueba del TCP", [Step(p.label, p) for p in plans])
    elif action in {"stop", "cancel"}:
        reason = "Parada solicitada" if action == "stop" else "Operación cancelada"
        if c.mode == "physical":
            if not c.monitor.motion.active:
                raise MotionError("El control MB1 no está activo. Usa el corte físico si necesitas detener el equipo.")
            await c.stop_physical(reason)
        else:
            c.stop(reason, fault=action == "stop")
    elif action == "rearm":
        confirmed(cmd)
        if c.mode == "physical":
            raise MotionError("Usa el armado explícito del Arduino con el área despejada.")
        if c.busy or c.magnet or not c.connected:
            raise MotionError("Espera la detención, confirma el enlace y libera antes del rearme.")
        c.fault = None
        c.stage = "En espera"
        c.event("Parada rearmada. La referencia debe restablecerse si se invalidó.")
    elif action in {"pause", "resume"}:
        c.ensure(idle=False)
        if not c.busy or c.gate:
            raise MotionError("No hay movimiento que se pueda pausar o reanudar.")
        if c.mode == "physical":
            if action == "resume":
                raise MotionError("Restablece la referencia antes de planificar otro movimiento.")
            await c.stop_physical("Pausa física · vuelve a establecer la referencia.")
            return
        if action == "pause" and c.carrying:
            raise MotionError("La pausa está deshabilitada mientras hay retención simulada. Usa la parada si hace falta.")
        c.pause = action == "pause"
        c.event("Pausa solicitada." if c.pause else "Reanudación solicitada.")
    elif action == "pen_confirm":
        confirmed(cmd)
        c.ensure(idle=False)
        if not c.gate:
            raise MotionError("No hay una confirmación del Sharpie pendiente.")
        c.gate = None
    elif action == "magnet_on":
        await c.activate_magnet(cmd.seconds)
    elif action == "magnet_off":
        if c.busy:
            raise MotionError("Detén la tarea y asegura la pieza antes de liberar el electroimán.")
        if c.mode == "physical":
            confirmed(cmd)
        await c.release_magnet()
    elif action == "physical_arm":
        confirmed(cmd)
        await c.arm_physical()
    elif action == "physical_disarm":
        confirmed(cmd)
        await c.disarm_physical()
    elif action == "physical_jog":
        confirmed(cmd)
        pulses = required(cmd.pulses, "el número de pulsos")
        if pulses == 0:
            raise MotionError("Selecciona entre 1 y 50 pulsos.")
        c.jog_physical(required(cmd.axis, "el eje"), pulses)
    elif action == "speed":
        c.ensure()
        c.speed = cmd.speed
    elif action == "scenario":
        if c.mode != "simulation":
            raise MotionError("Los escenarios se aplican al simulador.")
        scenario = required(cmd.scenario, "el escenario")
        if scenario == "disconnect":
            c.connected = False
            c.stop("Se perdió la comunicación simulada.", fault=True)
        elif scenario == "reconnect":
            c.connected = True
            c.event("Simulador reconectado. Referencia pendiente.")
        elif scenario == "delay":
            c.sim_delay = 1 if c.sim_delay == 0 else 0
            c.event("Latencia simulada activada." if c.sim_delay else "Latencia simulada desactivada.")
        else:
            c.sensor_since = monotonic()
            c.sensor_case = scenario
            c.event(f"Escenario del inductivo: {scenario}.")
    elif action == "mode":
        c.set_mode(required(cmd.mode, "el modo"))
    elif action == "sensor_test":
        if c.mode == "physical":
            if not c.physical.state:
                raise MotionError("Conecta el firmware MB1 para leer el inductivo.")
            value = c.sensor_value()
            c.event("Prueba del inductivo: " + ("Metal detectado" if value else
                    "Metal no detectado" if value is False else "Lectura desconocida"))
            return
        c.ensure()

        async def check():
            value = await c.confirm_sensor(c.settings.pick.detection_s)
            c.event("Prueba: " + ("Metal detectado" if value else "Metal no detectado" if value is False
                                  else "Lectura desconocida"))
        c.start("Prueba del inductivo", workflow=check)
    elif action == "reset_rose":
        c.set_settings(c.settings.model_copy(update={"rose": Rose()}))


def create_app(store=None):
    controller = Controller(store or Store())

    @asynccontextmanager
    async def lifespan(app):
        async def monitor():
            while True:
                controller.tick()
                await asyncio.sleep(.035)

        supervisor = asyncio.create_task(monitor())
        try:
            yield
        finally:
            supervisor.cancel()
            await asyncio.gather(supervisor, return_exceptions=True)
            if (controller.mode == "physical" and controller.monitor.motion.active
                    and (controller.busy or controller.physical.last_energized)):
                await controller.stop_physical("Se cerró el servicio local.")
            if controller.busy:
                controller.task.cancel()
                await asyncio.gather(controller.task, return_exceptions=True)
            await controller.monitor.disconnect()

    app = FastAPI(title="MathBot Control Studio", lifespan=lifespan)
    app.state.controller = controller

    @app.middleware("http")
    async def local_only(request: Request, call_next):
        origin = request.headers.get("origin")
        if not local(request.url.hostname) or (origin and not local(urlparse(origin).hostname)):
            return JSONResponse({"detail": "El estudio solo admite orígenes locales."}, status_code=403)
        if request.headers.get("sec-fetch-site") in {"cross-site", "same-site"}:
            return JSONResponse({"detail": "Usa la interfaz del mismo origen."}, status_code=403)
        return await call_next(request)

    @app.exception_handler(MotionError)
    async def motion_error(request, exc):
        return JSONResponse({"detail": str(exc)}, status_code=409)

    @app.get("/api/status")
    async def status():
        return controller.status()

    @app.get("/api/events")
    async def events():
        return list(controller.events)

    @app.get("/api/config")
    async def settings():
        return controller.settings

    @app.get("/api/config/defaults")
    async def defaults():
        return Settings.model_validate_json(controller.store.defaults.read_text())

    @app.put("/api/config")
    async def set_settings(settings: Settings):
        async with serial_lock:
            controller.set_settings(settings)
            return controller.settings

    @app.post("/api/config/restore")
    async def restore():
        async with serial_lock:
            controller.set_settings(Settings.model_validate_json(controller.store.defaults.read_text()))
            return controller.settings

    @app.post("/api/command")
    async def command(cmd: Command):
        if cmd.action in {"stop", "cancel", "pause"}:
            await dispatch(controller, cmd)
            return controller.status()
        async with serial_lock:
            if cmd.action == "disconnect":
                state = controller.physical.state
                if controller.mode == "physical" and (controller.busy or controller.magnet or (state and state.energized)):
                    raise MotionError("Asegura Z y desarma el controlador antes de desconectar.")
                await controller.monitor.disconnect()
                controller.invalidate()
                controller.event("Puerto serial cerrado.")
            else:
                await dispatch(controller, cmd)
            return controller.status()

    serial_lock = asyncio.Lock()

    @app.get("/api/serial/ports")
    async def ports():
        return await asyncio.to_thread(controller.monitor.ports)

    @app.post("/api/serial/connect")
    async def connect(data: Connect):
        async with serial_lock:
            if controller.mode != "physical" or not data.confirmed:
                raise MotionError("Selecciona modo físico y confirma que la potencia de los actuadores está aislada.")
            if data.active and data.baud != 115200:
                raise MotionError("MathBotMotion usa 115200 baudios.")
            try:
                await controller.monitor.connect(data.port, data.baud, active=data.active)
            except ValueError as exc:
                raise HTTPException(409, str(exc)) from exc
        return controller.status()

    @app.post("/api/rose/preview")
    async def preview(params: Rose):
        c = controller
        settings = c.operating_settings
        seed = c.q.copy()
        robot = controller.geometry_for("sharpie")

        def build():
            report, plan = rose_trace(robot, settings, params, seed)
            if plan is not None:
                try:
                    steps = drawing_steps(robot, settings, params, seed, plan)
                    report["approach"] = [{"label": step.label, "points": step.plan.xyz.tolist()}
                                          for step in steps if step.plan and step.plan is not plan]
                    report["total_duration"] = sum(step.plan.duration for step in steps if step.plan)
                except MotionError as exc:
                    report.update(valid=False, error=f"Aproximación o retirada: {exc}")
            return report

        return await asyncio.to_thread(build)

    @app.post("/api/rose/optimize")
    async def optimize(params: Rose):
        settings = controller.operating_settings
        robot = controller.geometry_for("sharpie")
        return await asyncio.to_thread(optimize_rose, robot, settings, params, controller.q.copy())

    @app.post("/api/rose/run")
    async def drawing(params: Rose):
        c = controller
        c.ensure(reference=True, tool="sharpie")
        report, trace = rose_trace(c.robot, c.operating_settings, params, c.q)
        if trace is None:
            raise MotionError(report["error"])
        c.start("Rosa polar", drawing_steps(c.robot, c.operating_settings, params, c.q, trace))
        return c.status()

    @app.get("/api/rose/reference")
    async def reference_csv():
        return {"csv": (ROOT / "config" / "waypoints_rosa.csv").read_text(), "units": "cm"}

    @app.post("/api/rose/compare")
    async def compare(data: Compare):
        try:
            rows = [row for row in csv.reader(StringIO(data.csv), strict=True) if row]
            if rows and rows[0][0].strip().lower() in {"x", "x_cm", "x_mm"}:
                rows = rows[1:]
            imported = np.array([[float(value) for value in row[:2]] for row in rows])
            if not (2 <= len(imported) <= 10000) or imported.shape[1] != 2 or not np.all(np.isfinite(imported)):
                raise ValueError
        except (ValueError, IndexError, csv.Error) as exc:
            raise MotionError("CSV inválido. Se esperan dos columnas numéricas X, Y.") from exc
        imported *= 10 if data.units == "cm" else 1
        generated, _ = rose_points(data.params)
        position = np.linspace(0, 1, len(imported))
        sampled = np.column_stack([np.interp(np.linspace(0, 1, len(generated)), position, imported[:, i])
                                   for i in range(2)])
        err = np.linalg.norm(sampled - generated, axis=1)
        return {"count": len(imported), "rms": float(np.sqrt(np.mean(err**2))),
                "max": float(np.max(err)), "points": imported[::max(1, len(imported)//800)].tolist()}

    @app.post("/api/pick/preview")
    async def preview_sort(params: Pick):
        robot = controller.geometry_for("magnet")
        detection, positive, negative, report = await asyncio.to_thread(
            sorting_steps, robot, params, controller.q.copy())
        return {**report, "valid": True, "plans": [{"label": s.label, "points": s.plan.xyz.tolist()}
                                                  for s in [*detection, *positive, *negative] if s.plan],
                "duration": sum(s.plan.duration if s.plan else s.seconds for s in [*detection, *positive])
                            + params.detection_s}

    @app.post("/api/pick/destination")
    async def destination(params: Pick):
        return {"drop": drop_position(params)}

    @app.post("/api/pick/run")
    async def sort(request: PickRequest):
        if request.cycles > request.params.cycles:
            raise MotionError("Se superó el máximo configurado de ciclos.")
        controller.sort(request.params, request.cycles)
        return controller.status()

    @app.websocket("/ws")
    async def stream(ws: WebSocket):
        origin = ws.headers.get("origin")
        if not local(ws.url.hostname) or (origin and not local(urlparse(origin).hostname)):
            await ws.close(code=1008)
            return
        await ws.accept()
        try:
            while True:
                await ws.send_json({"status": controller.status(), "events": list(controller.events)[:42]})
                try:
                    incoming = await asyncio.wait_for(ws.receive(), timeout=.12)
                    if incoming["type"] == "websocket.disconnect":
                        return
                except TimeoutError:
                    continue
        except (WebSocketDisconnect, RuntimeError, OSError):
            pass

    dist = Path(ROOT / "frontend" / "dist")
    if dist.is_dir():
        app.mount("/", StaticFiles(directory=dist, html=True), name="frontend")
    return app


app = create_app()
