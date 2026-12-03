from dataclasses import dataclass
from itertools import product
from math import acos, atan2, ceil, cos, hypot, pi, sin

import numpy as np
from numpy.typing import NDArray

from .settings import Geometry, Tool

Array = NDArray[np.float64]
RAD = np.array([pi / 180, pi / 180, pi / 180, 1.0])


class MotionError(ValueError):
    pass


def external(q):
    return (np.asarray(q) / RAD).tolist()


def internal(q):
    return np.asarray(q, dtype=float) * RAD


def rotate(x, y, angle):
    return (x * cos(angle) - y * sin(angle), x * sin(angle) + y * cos(angle))


def drive_steps(position, full_steps, microstepping, reduction, screw_lead, direction):
    """Absolute counters from rad/mm and verified drivetrain factors."""
    ratios = np.array([*(np.asarray(reduction) / (2 * pi)), 1 / screw_lead])
    return np.rint(position * ratios * full_steps * microstepping * direction).astype(np.int64)


@dataclass
class Plan:
    q: Array
    xyz: Array
    t: Array
    label: str

    @property
    def duration(self):
        return float(self.t[-1])

    def at(self, seconds):
        i = min(max(int(np.searchsorted(self.t, seconds, side="right")) - 1, 0), len(self.t) - 2)
        fraction = np.clip((seconds - self.t[i]) / (self.t[i + 1] - self.t[i]), 0, 1)
        return self.q[i] + fraction * (self.q[i + 1] - self.q[i])


class Robot:
    def __init__(self, geometry: Geometry, tool: Tool, surface: float, payload=None):
        self.geometry = geometry
        self.tool = tool
        self.low, self.high = map(internal, geometry.limits)
        self.speeds, self.accels = internal(geometry.speeds), internal(geometry.accelerations)
        self.mount = np.deg2rad(tool.mounting_deg)
        self.surface = surface
        self.payload = payload
        self.singularity = np.deg2rad(geometry.singularity_deg)
        self.boxes = [(np.array(box.min), np.array(box.max)) for box in geometry.obstacles]

    def frames(self, q, offset=None):
        a, b, c, z = q
        z += self.geometry.wrist_height
        l1, l2 = self.geometry.links
        x1, y1 = l1 * cos(a), l1 * sin(a)
        wx, wy = x1 + l2 * cos(a + b), y1 + l2 * sin(a + b)
        tx, ty, tz = self.tool.tcp if offset is None else offset
        sx, sy = rotate(tx, ty, a + b + c + self.mount)
        return np.array([(0, 0, z), (x1, y1, z), (wx, wy, z), (wx + sx, wy + sy, z + tz)])

    def fk(self, q, offset=None):
        return self.frames(q, offset)[-1]

    def yaw(self, q):
        return float(sum(q[:3]) + self.mount)

    def check(self, q, *, singular=True, floor=None):
        if not np.all(np.isfinite(q)) or np.any(q < self.low - 1e-8) or np.any(q > self.high + 1e-8):
            raise MotionError("Fuera de los límites articulares.")
        if singular and abs(sin(q[1])) < sin(self.singularity):
            raise MotionError("Cerca de una singularidad de J2.")
        frames = self.frames(q)
        if frames[-1, 2] < (self.surface if floor is None else floor) - 1e-6:
            raise MotionError("El TCP atravesaría la superficie de referencia.")
        chains = [(frames[i], frames[i + 1], self.geometry.link_radius if i < 2 else self.tool.collision_radius)
                  for i in range(3)]
        if self.tool.sensor is not None:
            sensor = self.fk(q, self.tool.sensor)
            if sensor[2] < self.surface - 1e-6:
                raise MotionError("El sensor atravesaría la superficie de referencia.")
            chains.append((frames[-2], sensor, self.tool.collision_radius))
        if self.payload is not None:
            radius, depth = self.payload
            top = frames[-1]
            bottom = top - np.array([0, 0, depth])
            if bottom[2] < self.surface - 1e-6:
                raise MotionError("La carga atravesaría la superficie de referencia.")
            # Inflate the payload in XY only; Z uses the measured depth.
            margin = np.array([radius, radius, 0])
            if any(intersects(bottom, top, lo-margin, hi+margin) for lo, hi in self.boxes):
                raise MotionError("La carga interferiría con un obstáculo configurado.")
        for lo, hi in self.boxes:
            for a, b, radius in chains:
                if intersects(a, b, lo - radius, hi + radius):
                    raise MotionError("Interferencia con un obstáculo configurado.")
        return frames[-1]

    def ik(self, xyz, seed, yaw=None, branch="nearest", offset=None, floor=None):
        x, y, z = xyz
        tx, ty, tz = self.tool.tcp if offset is None else offset
        qz = z - self.geometry.wrist_height - tz
        if not self.geometry.z_enabled and abs(qz - seed[3]) > 1e-6:
            raise MotionError("El eje Z está deshabilitado.")
        l1, l2 = self.geometry.links
        shift = 0.0
        if yaw is None:
            # J3 stays fixed. The offset rotates with the second link, forming an effective L2.
            dx, dy = rotate(tx, ty, seed[2] + self.mount)
            l2, shift = hypot(l2 + dx, dy), atan2(dy, l2 + dx)
        else:
            dx, dy = rotate(tx, ty, yaw)
            x, y = x - dx, y - dy
        if l2 < 1e-9:
            raise MotionError("La geometría del TCP hace singular la cinemática.")
        d = (x*x + y*y - l1*l1 - l2*l2) / (2*l1*l2)
        if not -1 - 1e-10 <= d <= 1 + 1e-10:
            raise MotionError("Punto fuera del alcance.")
        candidates = []
        errors = []
        beta = acos(max(-1.0, min(1.0, d)))
        for sign in (-1, 1):
            effective = sign * beta
            a = atan2(y, x) - atan2(l2*sin(effective), l1+l2*cos(effective))
            b = effective - shift
            for qa, qb in product(self.equivalent(a, 0), self.equivalent(b, 1)):
                if (branch == "up" and sin(qb) <= 0) or (branch == "down" and sin(qb) >= 0):
                    continue
                wrist = [seed[2]] if yaw is None else self.equivalent(yaw - qa - qb - self.mount, 2)
                for qc in wrist:
                    q = np.array([qa, qb, qc, qz])
                    try:
                        self.check(q, floor=floor)
                        candidates.append(q)
                    except MotionError as exc:
                        errors.append(str(exc))
        if not candidates:
            raise MotionError(errors[0] if errors else "Sin solución dentro de los límites articulares u orientación.")
        return min(candidates, key=lambda q: np.linalg.norm((q - seed) / self.speeds))

    def equivalent(self, angle, axis):
        turn = 2 * pi
        start = ceil((self.low[axis] - angle - 1e-9) / turn)
        value = angle + start * turn
        if value <= self.high[axis] + 1e-9:
            yield value
        if value + turn <= self.high[axis] + 1e-9:
            yield value + turn

    def joint_path(self, start, end, speed, label="Movimiento articular", *, floor=None):
        if not self.geometry.z_enabled and abs(end[3] - start[3]) > 1e-6:
            raise MotionError("El eje Z está deshabilitado.")
        n = max(2, ceil(max(abs(end - start) / np.array([.018, .018, .025, 1.5]))) + 1)
        if n > 2500:
            raise MotionError("Recorrido articular excesivo.")
        q = np.linspace(start, end, n)
        xyz = np.array([self.check(node, floor=floor) for node in q])
        return timing(q, xyz, min(speed, self.tool.max_speed), 110, self, label)

    def line(self, start, end, speed, yaw=None, branch="nearest", label="Desplazamiento", floor=None):
        xyz = self.fk(start)
        diff = 0 if yaw is None else (yaw - self.yaw(start) + pi) % (2*pi) - pi
        n = max(2, ceil(max(np.linalg.norm(xyz - end) / 2, abs(diff) / .035)) + 1)
        if n > 1800:
            raise MotionError("Desplazamiento cartesiano excesivo.")
        angles = None if yaw is None else np.linspace(self.yaw(start), self.yaw(start) + diff, n)
        return self.path(np.linspace(xyz, end, n), start, speed, 110, angles, branch, label, floor)

    def path(self, targets, start, speed, acceleration, yaw=None, branch="nearest", label="Trayectoria", floor=None):
        angles = np.broadcast_to(yaw, len(targets))
        q = []
        previous = start
        # Keep the incoming branch throughout the interpolated path.
        if branch == "nearest":
            branch = "up" if sin(start[1]) > 0 else "down"
        for i, (xyz, angle) in enumerate(zip(targets, angles)):
            try:
                node = self.ik(xyz, previous, angle, branch, floor=floor)
                if np.any(np.abs(node[:3] - previous[:3]) > pi / 3):
                    raise MotionError("Salto discontinuo de articulación.")
                if i:
                    samples = max(2, ceil(max(abs(node - previous) / np.array([.018, .018, .025, 1.5]))))
                    for f in np.linspace(0, 1, samples + 1)[1:-1]:
                        self.check(previous + f*(node - previous), floor=floor)
                q.append(node)
                previous = node
            except MotionError as exc:
                raise MotionError(f"Punto {i + 1}: {exc}") from exc
        return timing(np.array(q), np.array(targets), min(speed, self.tool.max_speed), acceleration, self, label)


def intersects(a, b, lo, hi):
    start, stop = 0., 1.
    for origin, delta, lower, upper in zip(a, b - a, lo, hi):
        if abs(delta) < 1e-9:
            if origin < lower or origin > upper:
                return False
            continue
        edge1, edge2 = sorted(((lower-origin)/delta, (upper-origin)/delta))
        start, stop = max(start, edge1), min(stop, edge2)
        if start > stop:
            return False
    return True


def timing(q, xyz, speed, acceleration, robot, label):
    # Arc-length speed envelope with endpoint ramps and a curvature limit.
    dq = np.diff(q, axis=0)
    delta = np.diff(xyz, axis=0)
    ds = np.linalg.norm(delta, axis=1)
    distance = np.r_[0, np.cumsum(ds)]
    v = np.minimum(speed, np.sqrt(2*acceleration*np.minimum(distance, distance[-1] - distance)))
    if len(q) > 2:
        unit = delta / np.maximum(ds[:, None], 1e-9)
        curvature = np.linalg.norm(np.diff(unit, axis=0), axis=1) / np.maximum((ds[:-1] + ds[1:]) / 2, 1e-9)
        v[1:-1] = np.minimum(v[1:-1], np.sqrt(acceleration / np.maximum(curvature, 1e-9)))
        for i in range(1, len(v)):
            v[i] = min(v[i], np.sqrt(v[i-1]**2 + 2*acceleration*ds[i-1]))
        for i in range(len(v)-2, -1, -1):
            v[i] = min(v[i], np.sqrt(v[i+1]**2 + 2*acceleration*ds[i]))
    summed = v[:-1] + v[1:]
    cart_dt = np.divide(2*ds, summed, out=np.sqrt(4*ds/acceleration), where=summed > 1e-9)
    dt = np.maximum.reduce([cart_dt, np.max(abs(dq)/robot.speeds, axis=1), np.full(len(ds), .008)])
    # Scale time globally to meet sampled axis and Cartesian acceleration bounds.
    intervals = np.r_[dt[0]/2, (dt[1:] + dt[:-1])/2, dt[-1]/2]
    qdot = np.pad(dq/dt[:, None], ((1, 1), (0, 0)))
    xdot = np.pad(delta/dt[:, None], ((1, 1), (0, 0)))
    qa = np.max(np.abs(np.diff(qdot, axis=0)) / intervals[:, None] / robot.accels)
    xa = np.max(np.linalg.norm(np.diff(xdot, axis=0), axis=1) / intervals) / acceleration
    return Plan(q, xyz, np.r_[0, np.cumsum(dt * max(1, np.sqrt(max(qa, xa))))], label)
