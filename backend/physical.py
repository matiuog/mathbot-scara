from .motion_link import DriveProfile, MAX_RATE
from .robotics import MotionError, Robot, external


class PhysicalSession:
    def __init__(self, monitor):
        self.link = monitor.motion
        self.profile = None
        self.generation = None
        self.abort_epoch = 0
        self.last_energized = False

    @property
    def state(self):
        return self.link.state if self.link.ready else None

    @property
    def armed(self):
        return bool(self.state and self.state.armed and not self.state.fault)

    @staticmethod
    def verify_geometry(config):
        if config.verified_links is None or config.wrist_height_mm is None or config.paper_surface_mm is None:
            raise MotionError("Guarda L1, L2, altura de muñeca y plano del papel medidos en Hardware.")

    @staticmethod
    def verify_tool(config, tool):
        if (tool == "sharpie" and config.sharpie_tcp is None) or (tool == "magnet" and config.magnet_tcp is None):
            raise MotionError("Guarda el TCP medido del cabezal activo en Calibración.")

    @staticmethod
    def io_parameters(config):
        sensor = config.sensor_pin == 16 and config.sensor_active is not None
        magnet = (
            config.magnet_pin == 15 and config.magnet_active is not None and config.magnet_max_on_s is not None
            and config.magnet_cooldown_s is not None
        )
        max_s = min(30., config.magnet_max_on_s) if magnet else 0.
        duty = config.magnet_duty_cycle
        cooldown = max(config.magnet_cooldown_s, max_s * (1 / duty - 1) if duty else 0.) if magnet else 0.
        if cooldown > 60:
            raise MotionError("El régimen de enfriamiento supera 60 s. Deja el imán deshabilitado para esta sesión.")
        return (int(config.sensor_active == "high") if sensor else -1,
                int(config.magnet_active == "high") if magnet else -1,
                int(1000 * max_s), int(1000 * cooldown))

    async def arm(self, config):
        if not self.link.ready or self.armed:
            raise MotionError("Conecta el firmware MB1 y deja el controlador desarmado antes de armar.")
        if self.state.magnet:
            raise MotionError("Libera la carga antes de rearmar.")
        if (config.axis_pins not in (None, {"J1": (2, 5), "J2": (3, 6), "J3": (12, 13), "Z": (4, 7)})
                or config.enable_pin not in (None, 8)):
            raise MotionError("El mapa configurado debe coincidir con el firmware probado X/Y/A/Z.")
        parameters = self.io_parameters(config)
        epoch = self.abort_epoch
        generation = self.link.generation
        await self.link.heartbeat()
        await self.link.send("I", *parameters)
        if epoch != self.abort_epoch or generation != self.link.generation:
            raise MotionError("El armado se interrumpió.")
        before = self.link.received
        await self.link.send("A")
        await self.link.wait(lambda s: self.link.received > before and s.armed, 1., allow_fault=True)
        self.profile = None
        self.generation = generation

    async def disarm(self):
        before = self.link.received
        await self.link.send("D")
        await self.link.wait(lambda s: self.link.received > before and not s.energized, 1., allow_fault=True)
        self.profile = None
        self.last_energized = False

    async def stop(self):
        self.abort_epoch += 1
        if not self.link.ready:
            # Withhold heartbeat so a one-way failure cannot keep the Arduino active.
            self.link.active = False
            return False
        try:
            before = self.link.received
            await self.link.send("X")
            await self.link.wait(lambda s: self.link.received > before and not s.armed and not s.moving,
                                 1., allow_fault=True)
            return True
        except MotionError:
            self.link.active = False
            return False

    async def jog(self, axis, pulses):
        before = self.link.received
        await self.link.send("J", axis, pulses)
        state = await self.link.wait(
            lambda s: self.link.received > before and s.done == 1 and not s.moving
            and s.counters[axis] == pulses and not s.referenced, 2.5)
        return state

    async def reference(self, config, q):
        self.verify_geometry(config)
        profile = DriveProfile(config)
        for axis in range(4):
            await self.link.send("L", axis, profile.low[axis], profile.high[axis], profile.rates[axis])
        counters = profile.counter(q)
        before = self.link.received
        await self.link.send("R", *counters)
        await self.link.wait(lambda s: self.link.received > before and s.referenced and s.counters == tuple(counters), 1.)
        self.profile = profile
        return profile.position(counters)

    def motion_robot(self, settings, tool, origin=None, speed=100):
        g, p = settings.geometry, settings.physical
        profile = settings.tools[tool]
        span = p.axis_limits or g.limits
        default = tuple((a + b) / 2 for a, b in zip(*span))
        rest = tuple(external(origin)) if origin is not None else default
        rates = p.axis_speeds or (6, 8, 10, 4)
        if p.axis_scale:
            rates = tuple(min(rate, MAX_RATE / abs(scale)) for rate, scale in zip(rates, p.axis_scale))
        geometry = g.model_copy(update={
            "links": p.verified_links or g.links,
            "limits": span, "z_enabled": True, "speeds": tuple(v * speed / 100 for v in rates),
            "accelerations": p.axis_accelerations or (12, 16, 20, 8),
            "wrist_height": p.wrist_height_mm if p.wrist_height_mm is not None else g.wrist_height,
            "rest": rest, "home": rest,
        })
        profile = profile.model_copy(update={
            "tcp": (p.sharpie_tcp if tool == "sharpie" else p.magnet_tcp) or profile.tcp,
            "sensor": p.sensor_tcp or profile.sensor if tool == "magnet" else None,
            "max_speed": min(profile.max_speed, 22) * speed / 100,
        })
        surface = p.paper_surface_mm if p.paper_surface_mm is not None else settings.paper.surface
        return Robot(geometry, profile, surface)
