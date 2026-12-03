import asyncio
from dataclasses import dataclass
from time import monotonic

import numpy as np

from .robotics import MotionError, external, internal


MAX_RATE = 1000
STEP_BOUND = 500000
BUFFER = 12
FAULTS = {
    1: "El Arduino perdió el latido del estudio.",
    2: "La cola del Arduino se agotó antes del final del trayecto.",
    3: "Parada registrada por el Arduino.",
    4: "Venció el temporizador del electroimán durante el movimiento.",
}


@dataclass(frozen=True)
class DeviceState:
    uptime: int
    armed: bool
    energized: bool
    referenced: bool
    moving: bool
    fault: int
    done: int
    counters: tuple[int, int, int, int]
    raw: bool | None
    metal: bool | None
    magnet: bool | None

    @classmethod
    def parse(cls, line):
        uptime, armed, energized, reference, moving, fault, done, *values = map(int, line[4:].split())
        if len(values) != 7 or not 0 <= uptime <= 0xFFFFFFFF or not 0 <= done <= 12000:
            raise ValueError("Invalid motion status")
        if any(b not in (0, 1) for b in (armed, energized, reference, moving)) or fault not in (0, *FAULTS):
            raise ValueError("Invalid motion flags")
        counters, inputs = values[:4], values[4:]
        if any(abs(v) > STEP_BOUND for v in counters) or any(v not in (-1, 0, 1) for v in inputs):
            raise ValueError("Invalid motion values")
        return cls(uptime, bool(armed), bool(energized), bool(reference), bool(moving), fault, done,
                   tuple(counters), *(bool(v) if v != -1 else None for v in inputs))


class MotionLink:
    def __init__(self, write, event):
        self.write = write
        self.event = event
        self.state = None
        self.received = 0.
        self.active = False
        self.generation = 0
        self.sequence = 0
        self.pending = {}
        self.last_heartbeat = 0.

    @property
    def ready(self):
        return self.active and self.state is not None and monotonic() - self.received < .48

    def lose(self, reason):
        self.state = None
        self.generation += 1
        for reply in self.pending.values():
            if not reply.done():
                reply.set_exception(MotionError(reason))

    def accept(self, line):
        if line.startswith("MB1 "):
            try:
                state = DeviceState.parse(line)
            except ValueError:
                return False
            if self.state and state.uptime < self.state.uptime:
                self.lose("El Arduino se reinició.")
                self.event("Reinicio del firmware de movimiento detectado.", "aviso")
            previous = self.state
            self.state = state
            self.received = monotonic()
            if state.fault and (previous is None or previous.fault != state.fault):
                self.event(FAULTS[state.fault], "error")
            return True
        if line.startswith(("OK ", "ERR ")):
            try:
                index = int(line.split()[1])
            except (IndexError, ValueError):
                return False
            reply = self.pending.get(index)
            if reply and not reply.done():
                reply.set_result(line.startswith("OK"))
            return True
        return False

    async def heartbeat(self):
        if self.active and self.state is not None and monotonic() - self.last_heartbeat > .16:
            await self.write(b"K\n")
            self.last_heartbeat = monotonic()

    async def send(self, op, *values):
        if not self.ready:
            raise MotionError("El enlace de movimiento con el Arduino no está disponible.")
        self.sequence = self.sequence % 999999 + 1
        index = self.sequence
        reply = asyncio.get_running_loop().create_future()
        self.pending[index] = reply
        line = " ".join([f"C{index}", op, *map(str, values)])
        try:
            await self.write((line + "\n").encode("ascii"))
            if not await asyncio.wait_for(reply, timeout=.55):
                raise MotionError(f"El Arduino rechazó {op}. Revisa el estado y los límites configurados.")
        except TimeoutError as exc:
            raise MotionError(f"El Arduino no confirmó {op}. La orden no se reintentó.") from exc
        finally:
            self.pending.pop(index, None)
            if not reply.done():
                reply.cancel()

    def assert_live(self, generation):
        if not self.ready or generation != self.generation:
            raise MotionError("Se perdió la sesión de movimiento con el Arduino.")
        if self.state.fault:
            raise MotionError(FAULTS[self.state.fault])
        return self.state

    async def wait(self, predicate, timeout, *, allow_fault=False):
        deadline = monotonic() + timeout
        generation = self.generation
        while monotonic() < deadline:
            if self.ready:
                state = self.state if allow_fault and self.generation == generation else self.assert_live(generation)
                if predicate(state):
                    return state
            await asyncio.sleep(.012)
        raise MotionError("No llegó la confirmación de estado del Arduino.")

    async def run(self, blocks, on_state):
        generation = self.generation
        await self.send("B")
        completed = 0
        sent = 0
        while sent < min(BUFFER, len(blocks)):
            await self.queue(sent, blocks)
            sent += 1
        before = self.received
        await self.send("G")
        expected = sum(ms for ms, _ in blocks) / 1000
        deadline = monotonic() + expected * 1.45 + 2.
        while monotonic() < deadline:
            state = self.assert_live(generation)
            if self.received > before and state.referenced:
                if state.done < completed:
                    raise MotionError("El contador de segmentos del Arduino retrocedió.")
                completed = state.done
                on_state(state, completed)
                if completed == len(blocks) and not state.moving:
                    if tuple(blocks[-1][1]) != state.counters:
                        raise MotionError("Los contadores finales no coinciden con el último objetivo.")
                    return
                while sent < len(blocks) and sent - completed < BUFFER:
                    await self.queue(sent, blocks)
                    sent += 1
            await asyncio.sleep(.014)
        raise MotionError("El Arduino excedió el tiempo esperado del trayecto.")

    async def queue(self, index, blocks):
        ms, counters = blocks[index]
        await self.send("Q", index + 1, ms, int(index + 1 == len(blocks)), *counters)


class DriveProfile:
    def __init__(self, config):
        axis_scale = config.axis_scale
        axis_limits = config.axis_limits
        if axis_scale is None or axis_limits is None:
            raise MotionError("Guarda los pasos por unidad con signo y los límites reales en Hardware.")
        self.scale = np.array(axis_scale)
        axis_speeds = config.axis_speeds or [6, 8, 10, 4]
        self.rates = np.minimum(MAX_RATE, np.floor(np.abs(self.scale) * axis_speeds)).astype(int)
        if np.any(self.rates < 1):
            raise MotionError("Las tasas configuradas son inferiores a un pulso por segundo.")
        ends = np.array(axis_limits) * self.scale
        self.low = np.ceil(np.min(ends, axis=0)).astype(int)
        self.high = np.floor(np.max(ends, axis=0)).astype(int)
        if np.any(self.low >= self.high) or np.any(abs(ends) > STEP_BOUND):
            raise MotionError("Los límites en pulsos exceden el rango admitido por el controlador.")

    def counter(self, q):
        values = np.array(external(q)) * self.scale
        counters = np.rint(values).astype(int)
        # Favor the upward quantum for planned heights, particularly at contact.
        sign = np.sign(self.scale[3])
        counters[3] = int(sign * np.ceil(sign * values[3] - 1e-7))
        return counters

    def position(self, counters):
        return internal(np.array(counters) / self.scale)

    def blocks(self, plan):
        result = []
        start = self.counter(plan.q[0])
        for dt, q in zip(np.diff(plan.t), plan.q[1:]):
            end = self.counter(q)
            if np.any(end < self.low) or np.any(end > self.high):
                raise MotionError("Un objetivo cuantizado excede los límites de pasos.")
            ms = max(15, int(np.ceil(dt * 1000)), int(np.ceil(np.max(abs(end-start) * 1000 / self.rates))))
            pieces = (ms + 2499) // 2500
            for k in range(1, pieces + 1):
                target = np.rint(start + (end - start) * k / pieces).astype(int)
                duration_ms = (ms * k // pieces) - (ms * (k-1) // pieces)
                previous = result[-1][1] if result else start
                duration_ms = max(15, duration_ms, int(np.ceil(np.max(abs(target-previous)*1000/self.rates))))
                if duration_ms > 3000:
                    raise MotionError("La resolución de un eje requiere reducir la velocidad de la trayectoria.")
                result.append((duration_ms, target))
            start = end
        if not result or len(result) > 12000:
            raise MotionError("La trayectoria excede el número de segmentos del Arduino.")
        return result
