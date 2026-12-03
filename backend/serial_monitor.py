import asyncio
import json
from time import monotonic

import serial
from serial.tools import list_ports

from .motion_link import MotionLink
from .robotics import MotionError


class SerialMonitor:
    """Legacy passive telemetry and explicitly selected MB1 motion transport."""

    def __init__(self, event):
        self.event = event
        self.handle = None
        self.task = None
        self.identified = False
        self.raw = None
        self.stable = None
        self.uptime = None
        self.link = "desconectado"
        self.motion = MotionLink(self.write, event)

    @staticmethod
    def ports():
        return [{"device": p.device, "description": p.description} for p in list_ports.comports()]

    async def connect(self, port, baud, *, active=False):
        if self.task is not None:
            raise ValueError("Primero desconecta la sesión serial actual.")
        if port not in {p["device"] for p in self.ports()}:
            raise ValueError("El puerto seleccionado ya no está disponible.")
        connection = serial.Serial(port=None, baudrate=baud, timeout=.08, write_timeout=.12, exclusive=True)
        connection.dtr = False
        connection.rts = False
        connection.port = port
        try:
            await asyncio.to_thread(connection.open)
        except (ValueError, OSError) as exc:
            raise ValueError(f"No se pudo abrir el puerto: {exc}") from exc
        self.handle = connection
        self.motion.active = active
        self.motion.last_heartbeat = 0.
        self.link = "escuchando"
        self.event(f"Puerto {port} abierto a {baud} baudios. Esperando identificación del firmware.")
        self.task = asyncio.create_task(self.read())

    async def disconnect(self):
        task, handle = self.task, self.handle
        self.task, self.handle = None, None
        if task is not None:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        if handle is not None:
            await asyncio.to_thread(handle.close)
        self.motion.active = False
        self.motion.lose("Puerto de movimiento cerrado.")
        self.link = "desconectado"
        self.identified = False
        self.raw = self.stable = self.uptime = None

    async def write(self, payload):
        if self.handle is None:
            raise MotionError("El puerto serial está cerrado.")
        try:
            if self.handle.write(payload) != len(payload):
                raise MotionError("La escritura al Arduino quedó incompleta.")
        except (serial.SerialException, OSError) as exc:
            raise MotionError("Se perdió la escritura al Arduino.") from exc

    def accept(self, data):
        if data.startswith(("MB1 ", "OK ", "ERR ")):
            accepted = self.motion.accept(data)
            if accepted and data.startswith("MB1 "):
                self.identified = True
                self.raw, self.stable = self.motion.state.raw, self.motion.state.metal
                self.link = "controlador MB1" if self.motion.active else "diagnóstico MB1"
            return accepted and data.startswith("MB1 ")
        message = json.loads(data)
        if not isinstance(message, dict) or message.get("protocol") != "mathbot-diag/1":
            return False
        if type(message.get("ms")) is not int or not 0 <= message["ms"] <= 0xFFFFFFFF:
            return False
        raw, stable = message.get("raw"), message.get("metal")
        if any(value is not None and type(value) is not bool for value in (raw, stable)):
            return False
        if self.uptime is not None and message["ms"] < self.uptime:
            self.event("Reinicio del monitor detectado. Telemetría de sesión restablecida.", "aviso")
        self.identified = True
        self.link = "diagnóstico"
        self.uptime = message["ms"]
        self.raw, self.stable = raw, stable
        return True

    async def read(self):
        last_frame = monotonic()
        buffer = bytearray()
        try:
            while True:
                data = await asyncio.to_thread(self.handle.read_until, b"\n", 384)
                if len(buffer) + len(data) > 384:
                    buffer.clear()
                buffer.extend(data)
                if data.endswith(b"\n"):
                    data = bytes(buffer)
                    buffer.clear()
                if data and data.endswith(b"\n"):
                    line = data.decode("utf-8", errors="replace").strip()
                    if not line.startswith("MB1 ") or not self.motion.state:
                        self.event(f"RX {line}", "rx")
                    try:
                        if self.accept(line):
                            last_frame = monotonic()
                    except ValueError:
                        pass
                if self.motion.state is not None and monotonic() - self.motion.received > .48:
                    self.motion.lose("Se perdió la telemetría de movimiento.")
                    self.identified = False
                    self.link = "sin heartbeat"
                    self.raw = self.stable = None
                    self.event("Se perdió la telemetría de movimiento.", "error")
                await self.motion.heartbeat()
                if monotonic() - last_frame > 3 and self.link != "sin heartbeat":
                    self.link = "sin heartbeat"
                    self.raw = self.stable = None
                    self.identified = False
                    self.event("Sin latido válido del monitor serial.", "aviso")
        except (OSError, serial.SerialException, MotionError) as exc:
            self.motion.lose("Se perdió la conexión con el Arduino.")
            self.link = "error de puerto"
            self.raw = self.stable = None
            self.identified = False
            self.event(f"Comunicación perdida: {exc}", "error")
