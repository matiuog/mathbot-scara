import asyncio
from collections import deque
from datetime import datetime
from time import monotonic

import numpy as np

from .automation import Step, sorting_steps
from .motion_link import FAULTS
from .physical import PhysicalSession
from .robotics import MotionError, Robot, external, internal
from .serial_monitor import SerialMonitor
from .settings import Settings, Store


class Controller:
    def __init__(self, store: Store):
        self.store = store
        self.settings = store.load()
        self.tool = "sharpie"
        self.q = internal(self.settings.geometry.rest)
        self.origin = internal(self.settings.geometry.home)
        self.mode = "simulation"
        self.reference = "pending"
        self.tcp_valid = {"sharpie": False, "magnet": False}
        self.calibration_test_done = False
        self.task: asyncio.Task | None = None
        self.monitor = SerialMonitor(self.event)
        self.physical = PhysicalSession(self.monitor)
        self.events = deque(maxlen=160)
        self.fault = None
        self.connected = True
        self.sensor_case = "clear"
        self.sim_delay = 0.0
        self.sensor_since = monotonic()
        self.pause = False
        self.gate = None
        self.speed = 100
        self.activity = None
        self.progress = 0.
        self.elapsed = 0.
        self.remaining = None
        self.stage = "En espera"
        self.planned = []
        self.executed = deque(maxlen=1100)
        self.draw_count = 0
        self.draw_total = 0
        self.magnet_until = 0.
        self.magnet_ready = 0.
        self.carrying = False
        self.sorted_count = 0
        self.last_cycle = None
        self.event("Simulador iniciado. Referencia manual pendiente.")

    @property
    def robot(self):
        return self.geometry_for(self.tool)

    @property
    def operating_settings(self):
        p = self.settings.physical
        if self.mode == "physical" and p.paper_surface_mm is not None:
            paper = self.settings.paper.model_copy(update={"surface": p.paper_surface_mm})
            return self.settings.model_copy(update={"paper": paper})
        return self.settings

    def geometry_for(self, name):
        settings = self.settings
        if self.mode == "physical":
            origin = self.origin if self.reference != "pending" else None
            return self.physical.motion_robot(settings, name, origin, self.speed)
        factor = self.speed / 100
        profile = settings.tools[name]
        tool = profile.model_copy(update={"max_speed": profile.max_speed * factor})
        geometry = settings.geometry.model_copy(update={"speeds": tuple(v * factor for v in settings.geometry.speeds)})
        return Robot(geometry, tool, settings.paper.surface)

    @property
    def busy(self):
        return self.task is not None and not self.task.done()

    @property
    def magnet(self):
        if self.mode == "physical":
            state = self.physical.state
            return bool(state and state.magnet) or monotonic() < self.magnet_until
        return monotonic() < self.magnet_until

    def event(self, message, level="info"):
        self.events.appendleft({"t": datetime.now().astimezone().isoformat(timespec="seconds"),
                                "level": level, "message": message})

    def status(self):
        robot = self.robot
        sim = self.mode == "simulation"
        state = None if sim else self.physical.state
        armed = bool(state and state.armed and not state.fault)
        motor_power = bool(state and state.energized)
        unknown_power = not sim and state is None and self.physical.last_energized
        has_pose = self.connected if sim else armed and state.referenced and self.reference != "pending"
        frames = robot.frames(self.q) if has_pose else None
        magnet = self.magnet if sim else state.magnet if state else None
        return {
            "mode": self.mode, "connected": self.connected if sim else self.monitor.identified,
            "motion_link": bool(state), "armed": armed, "energized": motor_power,
            "counters": list(state.counters) if state else None,
            "link": "simulador" if self.connected and sim else "desconectado" if sim else self.monitor.link,
            "reference": self.reference,
            "tcp_valid": self.tcp_valid[self.tool],
            "calibration_test_done": self.calibration_test_done,
            "tool": self.tool, "q": external(self.q) if has_pose else None,
            "pose": frames[-1].tolist() if frames is not None else None,
            "frames": frames.tolist() if frames is not None else None,
            "yaw": float(np.rad2deg(robot.yaw(self.q))) if has_pose else None,
            "source": "simulada" if sim else "estimada por pulsos" if has_pose else "sin referencia física",
            "motors": ("simulados" if self.busy else "desarmados") if sim else
                      "armados" if armed else "retención" if motor_power else "retención desconocida" if unknown_power else "desarmados",
            "endstops": "modo manual · sin lectura",
            "fault": self.fault, "busy": self.busy, "pause": self.pause, "gate": self.gate,
            "speed": self.speed, "activity": self.activity, "stage": self.stage,
            "progress": self.progress, "elapsed": self.elapsed, "remaining": self.remaining,
            "planned": self.planned, "executed": list(self.executed),
            "draw_count": self.draw_count, "draw_total": self.draw_total,
            "magnet": magnet,
            "magnet_remaining": max(0., self.magnet_until-monotonic()) if magnet is not None else None,
            "carrying": self.carrying if sim or state else None,
            "sensor": self.sensor_value() if sim else self.monitor.stable,
            "sensor_raw": (None if not self.connected or self.sensor_case == "unknown" else self.sensor_case != "clear")
                          if sim else self.monitor.raw,
            "sensor_case": self.sensor_case,
            "sim_delay": self.sim_delay,
            "sorted_count": self.sorted_count, "last_cycle": self.last_cycle,
        }

    def ensure(self, *, reference=False, tool=None, idle=True):
        if self.mode == "physical" and not self.physical.armed:
            raise MotionError("Conecta y arma el controlador MB1 desde Diagnóstico.")
        if self.mode == "simulation" and not self.connected:
            raise MotionError("Simulador desconectado.")
        if self.mode == "physical" and reference:
            self.physical.verify_geometry(self.settings.physical)
        if self.fault:
            raise MotionError("Rearma la parada antes de continuar.")
        if idle and self.busy:
            raise MotionError("Ya hay una operación en curso.")
        if reference and self.reference != "valid":
            raise MotionError("Valida primero la referencia articular.")
        if tool and (self.tool != tool or not self.tcp_valid[self.tool]):
            raise MotionError(f"Selecciona y valida el TCP de {self.settings.tools[tool].name}.")
        if idle and self.magnet:
            raise MotionError("Desactiva el electroimán o espera su límite antes de operar.")

    def change_tool(self, name):
        self.ensure(reference=self.mode == "physical")
        if self.robot.fk(self.q)[2] < self.operating_settings.paper.surface + self.robot.tool.safety_height:
            raise MotionError("Lleva primero la herramienta a una posición segura.")
        candidate = self.geometry_for(name)
        candidate.check(self.q, singular=False)
        self.tool = name
        self.tcp_valid[name] = False
        self.planned = []
        self.executed.clear()
        self.event(f"Perfil {candidate.tool.name} seleccionado. TCP pendiente.")

    async def set_reference(self, q):
        self.ensure()
        q = internal(q)
        self.robot.check(q, singular=False)
        if self.mode == "physical":
            self.invalidate()
            q = await self.physical.reference(self.settings.physical, q)
            self.robot.check(q, singular=False)
        self.q, self.origin = q, q.copy()
        self.reference = "set"
        self.calibration_test_done = False
        self.tcp_valid = dict.fromkeys(self.tcp_valid, False)
        self.planned = []
        self.executed.clear()
        target = "del Arduino" if self.mode == "physical" else "del simulador"
        self.event(f"Referencia asignada a los contadores {target} sin movimiento.")

    def check_reference(self):
        self.ensure()
        if self.reference != "set":
            raise MotionError("Primero establece la referencia manual.")
        robot = self.robot
        steps = []
        for axis in range(4 if robot.geometry.z_enabled else 3):
            for sign in (1, -1):
                target = self.q.copy()
                target[axis] += sign * (1. if axis == 3 else np.deg2rad(0.5))
                try:
                    out = robot.joint_path(self.q, target, 8, f"Prueba de {'Z' if axis == 3 else f'J{axis+1}'}")
                    back = robot.joint_path(target, self.q, 8, "Regreso a referencia")
                except MotionError as exc:
                    if sign == -1:
                        raise exc
                    continue
                steps += [Step(out.label, out), Step(back.label, back)]
                break
        self.start("Prueba de referencia", steps, on_done=self.reference_checked)

    def reference_checked(self):
        self.calibration_test_done = True

    def validate_reference(self):
        self.ensure()
        if self.reference != "set" or not self.calibration_test_done:
            raise MotionError("Completa la prueba lenta y confirma los sentidos de los ejes.")
        self.reference = "valid"
        self.event("Referencia articular validada.")

    def set_settings(self, settings: Settings):
        if self.busy or self.magnet:
            raise MotionError("Termina la operación y libera el electroimán antes de aplicar la configuración.")
        old = self.settings
        changed_geometry = old.geometry != settings.geometry
        adjustable = {"sharpie_tcp", "magnet_tcp", "sensor_tcp", "paper_surface_mm"}
        if self.physical.armed:
            if changed_geometry or old.physical.model_dump(exclude=adjustable) != settings.physical.model_dump(exclude=adjustable):
                raise MotionError("Desarma los motores antes de cambiar ejes o conexiones.")
            updated = self.physical.motion_robot(settings, self.tool, self.origin, self.speed)
            if self.reference != "pending":
                updated.check(self.q, singular=False)
        if changed_geometry:
            robot = Robot(settings.geometry, settings.tools[self.tool], settings.paper.surface)
            robot.check(internal(settings.geometry.rest), singular=False)
        self.store.save(settings)
        self.settings = settings
        if changed_geometry:
            self.q = internal(settings.geometry.rest)
            self.origin = internal(settings.geometry.home)
            self.invalidate()
        if old.tools != settings.tools or old.paper != settings.paper or old.physical != settings.physical:
            self.tcp_valid = dict.fromkeys(self.tcp_valid, False)
        self.planned = []
        self.executed.clear()
        self.event("Configuración guardada.")

    def invalidate(self):
        self.reference = "pending"
        self.calibration_test_done = False
        self.tcp_valid = dict.fromkeys(self.tcp_valid, False)

    def sensor_value(self):
        if self.mode == "physical":
            return self.physical.state.metal if self.physical.state else None
        if self.sensor_case == "unknown" or not self.connected or monotonic()-self.sensor_since < .12:
            return None
        return self.sensor_case != "clear"

    def command_magnet(self, seconds, *, sorting=False):
        self.ensure(reference=True, tool="magnet", idle=not sorting)
        if self.magnet or monotonic() < self.magnet_ready:
            raise MotionError("El electroimán está activo o en enfriamiento.")
        if not .1 <= seconds <= (30 if sorting else self.settings.pick.hold_s):
            raise MotionError("Temporizador fuera del límite de activación.")
        self.magnet_until = monotonic()+seconds
        self.magnet_ready = self.magnet_until+.5
        self.event(f"Electroimán simulado activado durante un máximo de {seconds:g} s.")

    async def activate_magnet(self, seconds, *, sorting=False):
        if self.mode == "simulation":
            self.command_magnet(seconds, sorting=sorting)
            return
        self.ensure(reference=True, tool="magnet", idle=not sorting)
        _, polarity, limit, _ = self.physical.io_parameters(self.settings.physical)
        ms = int(seconds * 1000)
        if polarity < 0 or not 100 <= ms <= limit or self.physical.state.magnet is None:
            raise MotionError("Confirma la salida, polaridad y tiempo seguro del electroimán en Hardware.")
        before = self.physical.link.received
        await self.physical.link.send("M", ms)
        self.magnet_until = monotonic() + ms/1000
        await self.physical.link.wait(lambda s: s.magnet is True and self.physical.link.received > before, .75)
        self.event("Electroimán activado. El temporizador corre en el Arduino.")

    async def release_magnet(self):
        if self.mode == "simulation":
            self.off()
        else:
            before = self.physical.link.received
            await self.physical.link.send("M", 0)
            await self.physical.link.wait(lambda s: s.magnet is False and self.physical.link.received > before,
                                          .75, allow_fault=True)
            self.magnet_until = 0.
            self.carrying = False
            self.event("El Arduino confirmó la salida del electroimán apagada.")

    async def arm_physical(self):
        if self.mode != "physical" or self.busy or self.magnet:
            raise MotionError("Selecciona modo físico y termina la operación anterior.")
        await self.physical.arm(self.settings.physical)
        self.physical.last_energized = True
        self.fault = None
        self.invalidate()
        self.stage = "Armado · referencia pendiente"
        self.event("Drivers habilitados explícitamente. El Arduino no ejecutó homing.")

    async def disarm_physical(self):
        if self.mode != "physical" or self.busy or self.magnet:
            raise MotionError("Termina el movimiento y libera la carga antes de quitar la retención.")
        await self.physical.disarm()
        self.invalidate()
        self.stage = "Drivers deshabilitados"
        self.event(self.stage)

    def jog_physical(self, axis, pulses):
        if self.mode != "physical":
            raise MotionError("La prueba por pulsos requiere modo físico.")
        self.ensure()
        self.invalidate()
        async def workflow():
            await self.physical.jog(axis, pulses)
            self.event(f"Arduino confirmó {pulses:+d} pulsos en {('J1', 'J2', 'J3', 'Z')[axis]}.")
        self.start("Prueba por pulsos", workflow=workflow)

    async def stop_physical(self, reason):
        self.mark_physical_stop(reason)
        confirmed = await self.physical.stop()
        self.event("Arduino confirmó la parada. Los drivers conservan la retención." if confirmed else
                   "Parada sin confirmación serial. Actúa sobre el corte físico y asegura el carro Z.",
                   "aviso" if confirmed else "error")

    def mark_physical_stop(self, reason):
        if self.busy:
            self.task.cancel()
        self.pause = False
        self.gate = None
        self.remaining = None
        self.fault = self.stage = reason
        self.invalidate()
        self.planned = []

    def off(self):
        if self.magnet_until:
            self.magnet_until = 0.
            self.magnet_ready = monotonic()+.5
            self.event("Electroimán simulado desactivado.")
        self.carrying = False

    def tick(self):
        if self.mode == "physical":
            state = self.physical.state
            session = self.physical.generation
            if session is not None and (state is None or self.physical.link.generation != session):
                self.physical.generation = None
                self.mark_physical_stop("Se perdió la sesión física. Referencia invalidada.")
                self.event(self.fault, "error")
                return
            if state:
                self.physical.last_energized = state.energized
            if state and state.fault and self.fault is None:
                self.mark_physical_stop(FAULTS[state.fault])
            if state and state.armed and state.referenced and self.physical.profile:
                self.q = self.physical.profile.position(state.counters)
            if state and state.magnet is False and self.magnet_until and monotonic() > self.magnet_until:
                self.magnet_until = 0.
                if not self.busy:
                    self.carrying = False
            return
        if self.magnet_until and not self.magnet:
            carrying = self.carrying
            self.off()
            if carrying and self.busy:
                self.stop("Se agotó el tiempo del electroimán durante el traslado.", fault=True)

    def stop(self, reason, *, fault):
        if self.busy:
            self.task.cancel()
        self.pause = False
        self.gate = None
        self.remaining = None
        if fault:
            self.fault = reason
            self.invalidate()
        self.stage = reason
        self.planned = []
        self.event(reason, "error" if fault else "aviso")
        if not self.carrying:
            self.off()
        elif self.magnet:
            self.event("Retención simulada temporal hasta liberar o agotar el temporizador.", "aviso")

    def set_mode(self, mode):
        if self.busy or self.magnet or self.monitor.task is not None:
            raise MotionError("Cancela la operación, libera y desconecta el puerto para cambiar de modo.")
        if mode != self.mode:
            self.mode = mode
            self.fault = None
            self.q = internal(self.settings.geometry.rest)
            self.origin = internal(self.settings.geometry.home)
            self.magnet_until = 0.
            self.carrying = False
            self.invalidate()
            self.planned = []
            self.executed.clear()
            self.progress, self.elapsed = 0., 0.
            self.remaining = None
            self.activity, self.stage = None, "En espera"
            self.event("Modo físico. Esperando controlador desarmado." if mode == "physical" else "Modo simulación.")

    def start(self, name, steps=None, *, workflow=None, on_done=None, extra_plans=()):
        self.ensure()
        planned = [step for step in (steps or []) if step.plan]
        if self.mode == "physical":
            for step in [*planned, *extra_plans]:
                self.physical_blocks(step.plan)
        self.planned = [{"label": step.label, "points": step.plan.xyz.tolist()} for step in [*planned, *extra_plans]]
        self.executed.clear()
        self.activity, self.stage, self.progress = name, name, 0.
        self.elapsed, self.remaining = 0., None
        self.draw_count = 0
        self.draw_total = next((len(step.plan.q) for step in planned if step.label == "Dibujando la rosa"), 0)
        self.event(f"Inició {name}.")

        async def run():
            try:
                if workflow:
                    await workflow()
                else:
                    await self.play(steps)
                if on_done:
                    on_done()
                self.progress, self.remaining, self.stage = 1., 0., "Finalizado"
                self.event(f"Finalizó {name}.")
            except (MotionError, RuntimeError) as exc:
                self.fault = str(exc)
                self.stage = str(exc)
                self.invalidate()
                self.event(str(exc), "error")
                if self.mode == "physical":
                    if not await self.physical.stop():
                        self.event("Parada sin confirmación serial. Revisa el corte físico.", "error")
                elif not self.carrying:
                    self.off()
            finally:
                self.gate, self.pause = None, False

        self.task = asyncio.create_task(run())

    async def wait_ready(self):
        while self.pause or self.gate or (self.mode == "simulation" and not self.connected):
            await asyncio.sleep(.025)
        if self.mode == "physical" and not self.physical.armed:
            raise MotionError("El Arduino dejó de estar armado.")
        if self.carrying and not self.magnet:
            raise MotionError("La salida del electroimán dejó de estar activa.")

    async def play(self, steps, progress_from=0., progress_to=1., hold_seconds=None):
        total = sum(step.plan.duration if step.plan else step.seconds for step in steps)
        done = 0.
        for step in steps:
            self.stage = step.label
            self.event(step.label)
            if step.action.startswith("pen_"):
                self.gate = step.action
                await self.wait_ready()
            elif step.action == "magnet_on":
                await self.activate_magnet(hold_seconds, sorting=True)
                self.carrying = True
            elif step.action == "magnet_off":
                await self.release_magnet()
            plan = step.plan
            duration = plan.duration if plan else step.seconds
            if plan and self.mode == "physical":
                await self.play_physical(plan, progress_from, progress_to, done, duration, total)
                done += duration
                continue
            t = 0.
            while t < duration:
                await self.wait_ready()
                interval = min(.045, duration - t)
                delay = interval * (1 + self.sim_delay)
                await asyncio.sleep(delay)
                await self.wait_ready()
                t += interval
                self.elapsed += delay
                if plan:
                    self.q = plan.at(t)
                    self.executed.append([*self.robot.fk(self.q).tolist(), step.label == "Dibujando la rosa"])
                    if step.label == "Dibujando la rosa":
                        self.draw_count = int(np.searchsorted(plan.t, t, side="right"))
                self.progress = progress_from + (progress_to-progress_from) * (done+t) / max(.001, total)
                self.remaining = (total-done-t) * (1+self.sim_delay)
            done += duration

    def physical_blocks(self, plan, *, robot=None):
        profile = self.physical.profile
        if profile is None:
            raise MotionError("Establece una referencia física antes de planificar pulsos.")
        blocks = profile.blocks(plan)
        previous = profile.position(profile.counter(plan.q[0]))
        robot = robot or self.robot
        for _, target in blocks:
            q = profile.position(target)
            robot.check(q)
            robot.check((previous + q) / 2)
            previous = q
        return blocks

    async def play_physical(self, plan, progress_from, progress_to, done, duration, total):
        await self.wait_ready()
        blocks = self.physical_blocks(plan)
        profile = self.physical.profile
        start = tuple(profile.counter(plan.q[0]))
        state = self.physical.state
        if state.counters != start:
            raise MotionError("La posición de partida del Arduino difiere del plan. Replanifica desde su posición actual.")
        started = monotonic()
        elapsed = self.elapsed
        estimate = sum(ms for ms, _ in blocks) / 1000
        robot = self.robot

        def update(report, completed):
            self.q = profile.position(report.counters)
            self.executed.append([*robot.fk(self.q).tolist(), plan.label in {"Dibujando la rosa", "Línea de prueba de 5 mm"}])
            fraction = min(1., completed / len(blocks))
            self.progress = progress_from + (progress_to-progress_from) * (done+duration*fraction) / max(.001, total)
            self.elapsed = elapsed + monotonic()-started
            self.remaining = max(0., estimate - (self.elapsed-elapsed) + total-done-duration)
            if plan.label == "Dibujando la rosa":
                self.draw_count = min(self.draw_total, 1+round(fraction * (self.draw_total-1)))

        await self.physical.link.run(blocks, update)

    async def confirm_sensor(self, seconds, expected=None, timeout=None):
        start = monotonic()
        stable = None
        since = start
        while monotonic()-start < (timeout if timeout is not None else max(1., seconds*3)):
            await self.wait_ready()
            value = self.sensor_value()
            if value is None or value != stable:
                stable, since = value, monotonic()
            if stable is not None and monotonic()-since >= seconds and (expected is None or stable == expected):
                return stable
            await asyncio.sleep(.035)
        return None

    def sort(self, pick, cycles):
        self.ensure(reference=True, tool="magnet")
        physical = self.mode == "physical"
        if physical and (self.physical.state.magnet is None or self.sensor_value() is None):
            raise MotionError("Verifica la configuración del sensor y del electroimán y confirma una lectura estable.")
        initial = sorting_steps(self.robot, pick, self.q)
        _, positives, negatives, _ = initial
        consecutive_true = sorting_steps(self.robot, pick, positives[-1].plan.q[-1]) if cycles > 1 else None
        consecutive_false = sorting_steps(self.robot, pick, negatives[-1].plan.q[-1]) if cycles > 1 else None

        if physical:
            max_hold = self.physical.io_parameters(self.settings.physical)[2] / 1000
            for sequence in (initial, consecutive_true, consecutive_false):
                if sequence is None:
                    continue
                steps = sequence[1]
                turn_on = next(i for i,s in enumerate(steps) if s.action == "magnet_on")
                turn_off = next(i for i,s in enumerate(steps) if s.action == "magnet_off")
                transfer = steps[turn_on+1:turn_off]
                actual_hold = steps[turn_on].seconds + sum(
                    .4 + sum(ms for ms,_ in self.physical_blocks(step.plan)) / 1000 for step in transfer)
                if not actual_hold < pick.hold_s <= max_hold:
                    raise MotionError(f"El traslado requiere cerca de {actual_hold:.1f} s con los límites físicos. Revisa el tiempo autorizado o acorta el recorrido.")
                for step in [*sequence[0], *sequence[1], *sequence[2]]:
                    if step.plan:
                        self.physical_blocks(step.plan)

        async def workflow():
            step_set = initial
            for number in range(cycles):
                detection, positive, negative, _ = step_set
                await self.play(detection, number/cycles, (number+.28)/cycles)
                self.stage = "Confirmando lectura inductiva"
                await self.wait_ready()
                value = await self.confirm_sensor(pick.detection_s)
                if value is None:
                    raise MotionError("La lectura del sensor no es estable o no está disponible.")
                suitable = value and pick.qualified_sample and (physical or self.sensor_case == "steel")
                await self.play(positive if suitable else negative, (number+.28)/cycles, (number+1)/cycles, pick.hold_s)
                self.last_cycle = (
                    ("Traslado ejecutado · sujeción sin sensor de confirmación" if physical else
                     "Transferencia simulada · sujeción física sin verificar") if suitable else
                    "Metal detectado · muestra sin aptitud magnética confirmada" if value else
                    "Metal no detectado"
                )
                self.event(self.last_cycle)
                self.sorted_count += int(suitable)
                if value and number+1 < cycles:
                    self.stage = "Retira la pieza anterior y presenta otra muestra"
                    if await self.confirm_sensor(.2, expected=False, timeout=30) is None:
                        raise MotionError("Sin confirmación de estación libre entre ciclos.")
                    self.stage = "Esperando una nueva detección"
                    if await self.confirm_sensor(.2, expected=True, timeout=30) is None:
                        raise MotionError("Sin una nueva muestra tras la retirada.")
                if not value and number+1 < cycles:
                    self.stage = "Esperando una nueva detección"
                    if await self.confirm_sensor(.2, expected=True, timeout=30) is None:
                        raise MotionError("Sin una nueva muestra después del ciclo sin detección.")
                step_set = consecutive_true if suitable else consecutive_false

        self.start("Clasificación", workflow=workflow,
                   extra_plans=[step for step in [*initial[0], *initial[1]] if step.plan])
