from dataclasses import dataclass
from math import ceil, pi

import numpy as np

from .robotics import MotionError, Plan, Robot, external, internal, rotate
from .settings import Pick, Rose, Settings


def rose_xy(u, params):
    radius = np.cos(3 * (u - np.deg2rad(params.phase)))
    base = np.column_stack((86.97 * radius * np.cos(u), 117.84 * radius * np.sin(u)))
    angle = np.deg2rad(params.rotation)
    rotation = np.array([[np.cos(angle), np.sin(angle)], [-np.sin(angle), np.cos(angle)]])
    return params.scale * base @ rotation + [params.x, params.y]


def rose_points(params: Rose):
    dense = np.linspace(0, pi, max(4000, params.count * 4))
    points = rose_xy(dense, params)
    length = np.r_[0., np.cumsum(np.linalg.norm(np.diff(points, axis=0), axis=1))]
    arc = np.linspace(0, length[-1], params.count)
    return rose_xy(np.interp(arc, length, dense), params), arc


def drawing_height(settings):
    return settings.paper.surface + settings.paper.pen_down_height


def rose_trace(robot, settings, params, seed):
    points, arc = rose_points(params)
    report = {
        "points": points.tolist(), "arc": arc.tolist(), "valid": False, "error": None,
        "original": rose_points(Rose(scale=1, x=0))[0].tolist(), "duration": None, "q": None, "t": None,
    }
    try:
        plan = validate_rose(robot, settings, params, seed, points)
    except MotionError as exc:
        report["error"] = str(exc)
        return report, None
    report.update(valid=True, duration=plan.duration, q=[external(q) for q in plan.q], t=plan.t.tolist())
    return report, plan


def validate_rose(robot, settings, params, seed, points):
    paper = settings.paper
    lower = np.array([paper.x, paper.y]) + paper.margin
    upper = np.array([paper.x + paper.width, paper.y + paper.height]) - paper.margin
    invalid = np.flatnonzero(np.any((points < lower) | (points > upper), axis=1))
    if len(invalid):
        raise MotionError(f"Punto {invalid[0]+1}: fuera del margen del papel.")
    yaw = np.deg2rad(params.orientation)
    z = drawing_height(settings)
    targets = np.column_stack((points, np.full(len(points), z)))
    try:
        origin = robot.ik(targets[0], seed, yaw, "up" if np.sin(seed[1]) > 0 else "down")
    except MotionError as exc:
        raise MotionError(f"Punto 1: {exc}") from exc
    return robot.path(targets, origin, params.speed, params.acceleration, yaw, label="Dibujando la rosa")


def optimize_rose(robot, settings: Settings, params: Rose, seed):
    """Bounded search for the largest fully valid candidate on progressively finer grids."""
    paper = settings.paper
    unit = params.model_copy(update={"scale": 1., "x": 0., "y": 0.})
    base = rose_xy(np.linspace(0, pi, 121), unit)
    extent = np.ptp(base, axis=0)
    span = np.array([paper.width, paper.height]) - 2 * paper.margin
    if min(span) <= 0:
        raise MotionError("El papel queda vacío con el margen configurado.")
    scale_max = min(5, *(span / extent))
    corner = np.array([paper.x, paper.y]) + paper.margin
    sign = "up" if np.sin(seed[1]) > 0 else "down"
    yaw = np.deg2rad(params.orientation)
    z = drawing_height(settings)
    last = None
    bottom = base.min(axis=0)
    top = base.max(axis=0)
    scales = np.r_[np.linspace(scale_max * .998, scale_max * .20, 29),
                   np.geomspace(scale_max * .18, scale_max * .005, 12)]
    for scale in scales:
        last = search_scale(robot, settings, params, seed, base, corner, span, sign, yaw, z, bottom, top, scale)
        if last is not None:
            break
    if last is None:
        raise MotionError("La búsqueda no encontró una escala que conserve los tres pétalos.")
    low = last[0].scale
    high = min(scale_max, low + scale_max * .032)
    for _ in range(5):
        mid = (low + high) / 2
        found = search_scale(robot, settings, params, seed, base, corner, span, sign, yaw, z, bottom, top, mid)
        if found is None:
            high = mid
        else:
            low, last = mid, found
    return {"params": last[0].model_dump(), "preview": last[1]}


def search_scale(robot, settings, params, seed, base, corner, span, sign, yaw, z, bottom, top, scale):
    low, high = corner - scale*bottom, corner + span - scale*top
    if np.any(low > high):
        return None
    candidates = [np.array([x, y]) for x in np.linspace(low[0], high[0], 7)
                  for y in np.linspace(low[1], high[1], 7)]
    candidates.sort(key=lambda p: np.linalg.norm(p - [params.x, params.y]))
    for center in candidates:
        sample = base[::5] * scale + center
        try:
            q = seed
            for x, y in sample:
                q = robot.ik((x, y, z), q, yaw, sign)
        except MotionError:
            continue
        candidate = params.model_copy(update={
            "scale": round(float(scale), 5), "x": round(float(center[0]), 3), "y": round(float(center[1]), 3)
        })
        if candidate.scale <= 0:
            continue
        report, plan = rose_trace(robot, settings, candidate, seed)
        if plan is not None:
            try:
                drawing_steps(robot, settings, candidate, seed, plan)
            except MotionError:
                continue
            return candidate, report
    return None


@dataclass
class Step:
    label: str
    plan: Plan | None = None
    action: str = ""
    seconds: float = 0.


def drawing_steps(robot, settings, params, start, trace):
    if not robot.geometry.z_enabled:
        # Fixed-height fixture. User intervention is required to remove/place the pen.
        if abs(start[3] - trace.q[0, 3]) > 1e-6:
            raise MotionError("Con Z fijo, ajusta el soporte a la altura de contacto antes del recorrido.")
        approach = robot.joint_path(start, trace.q[0], 25, "Aproximación con Sharpie retirado")
        return [Step("Confirma que retiraste el Sharpie del papel", action="pen_up_manual"),
                Step(approach.label, approach), Step("Coloca el Sharpie y confirma el contacto", action="pen_down_manual"),
                Step(trace.label, trace), Step("Retira el Sharpie y confirma", action="pen_up_manual")]
    paper = settings.paper
    height = max(paper.pen_up_height, paper.safe_clearance, robot.tool.safety_height)
    at_start, at_end = trace.q[0].copy(), trace.q[-1].copy()
    at_start[3] += height
    at_end[3] += height
    lifted = np.array(start, copy=True)
    lifted[3] = max(lifted[3], at_start[3])
    rest = internal(robot.geometry.rest)
    rest[3] = max(rest[3], at_end[3])
    plans = [robot.joint_path(start, lifted, 25, "Separando el Sharpie"),
             robot.joint_path(lifted, at_start, 50, "Aproximación al inicio"),
             robot.joint_path(at_start, trace.q[0], 14, "Bajando el Sharpie"), trace,
             robot.joint_path(trace.q[-1], at_end, 14, "Levantando el Sharpie"),
             robot.joint_path(at_end, rest, 50, "Retirada a reposo")]
    return [Step(plan.label, plan) for plan in plans]


def drop_position(pick: Pick):
    angle = np.deg2rad(pick.angle) * (1 if pick.direction == "ccw" else -1)
    x, y = pick.center
    dx, dy = rotate(pick.pick[0] - x, pick.pick[1] - y, angle)
    return (x + dx, y + dy, pick.pick[2] + pick.release_height)


def sorting_steps(robot: Robot, pick: Pick, start):
    if not robot.geometry.z_enabled:
        raise MotionError("La clasificación requiere un mecanismo Z para separar la pieza de la superficie.")
    yaw = -pi / 2
    branch = "up" if np.sin(start[1]) > 0 else "down"
    sensor_target = np.array(pick.detection or (*pick.pick[:2], pick.pick[2]+pick.detect_height))
    drop = np.array(pick.drop or drop_position(pick))
    grab = np.array(pick.pick)
    z_travel = max(sensor_target[2], grab[2], drop[2]) + pick.lift_height
    dtcp_z = robot.tool.sensor[2] - robot.tool.tcp[2]
    loaded = Robot(robot.geometry, robot.tool, robot.surface, (pick.payload_radius, pick.payload_height))
    detect = robot.ik(sensor_target, start, yaw, branch, offset=robot.tool.sensor)
    over_detect = detect.copy()
    over_detect[3] += z_travel - robot.fk(detect)[2]
    prepare = start.copy()
    prepare[3] = max(prepare[3], over_detect[3])
    over_grab_xyz = np.array([*grab[:2], z_travel])
    over_grab = robot.ik(over_grab_xyz, over_detect, yaw, branch)
    approach = pick.approach_speed
    transfer = pick.transfer_speed

    def joint(a, b, speed, label):
        return robot.joint_path(a, b, speed, label)

    def line(a, b, speed, label, direction=yaw):
        return robot.line(a, b, speed, direction, branch, label)

    if pick.strategy == "j1" and (pick.drop is not None or pick.center != (0, 0)):
        raise MotionError("El giro puro de J1 requiere centro en la base y un destino calculado.")
    descend_sensor = joint(over_detect, detect, approach, "Ajustando distancia del sensor")
    grab_plan = line(over_grab, grab, approach, "Aproximando la cara activa")
    lift = loaded.line(grab_plan.q[-1], over_grab_xyz, approach, yaw, branch, "Elevando la pieza")
    if pick.strategy == "j1":
        end = lift.q[-1].copy()
        end[0] += np.deg2rad(pick.angle) * (1 if pick.direction == "ccw" else -1)
        carry = loaded.joint_path(lift.q[-1], end, transfer, "Giro de J1 con J2 fijo")
        if np.linalg.norm(carry.xyz[-1, :2] - drop[:2]) > 1e-5:
            raise MotionError("El giro de J1 no alcanza el destino configurado.")
        yaw = robot.yaw(end)
    elif pick.drop is None:
        a = np.deg2rad(pick.angle) * (1 if pick.direction == "ccw" else -1)
        cx, cy = pick.center
        n = max(2, ceil(abs(a) * np.linalg.norm(grab[:2] - pick.center) / 3) + 1)
        if n > 1800:
            raise MotionError("El arco de traslado excede el tamaño permitido.")
        arc = [(cx + dx, cy + dy, z_travel) for dx, dy in
               (rotate(grab[0]-cx, grab[1]-cy, theta) for theta in np.linspace(0, a, n))]
        carry = loaded.path(arc, lift.q[-1], transfer, 110, yaw, branch, "Traslado alrededor de la base")
    else:
        carry = loaded.line(lift.q[-1], np.array([*drop[:2], z_travel]), transfer, yaw, branch, "Traslado a depósito manual")
    deposit = loaded.line(carry.q[-1], drop, approach, yaw, branch, "Descendiendo al depósito")
    retreat = line(deposit.q[-1], np.array([*drop[:2], z_travel]), approach, "Retirando el cabezal", yaw)
    wait = internal(robot.geometry.rest)
    wait[3] = max(wait[3], retreat.q[-1, 3])
    return_to_wait = joint(retreat.q[-1], wait, transfer, "Regresando a espera")
    no_metal = joint(over_detect, wait, transfer, "Regresando sin recoger")
    detection = [joint(start, prepare, approach, "Separando el cabezal"),
                 joint(prepare, over_detect, transfer, "Llegando a la estación"), descend_sensor]
    extraction = [joint(detect, over_detect, approach, "Retirando el sensor"),
                  line(over_detect, over_grab_xyz, approach, "Compensando el offset del sensor"),
                  grab_plan]
    hold = pick.settle_s + lift.duration + carry.duration + deposit.duration
    if hold >= pick.hold_s:
        raise MotionError(f"El tiempo de traslado ({hold:.1f} s) excede el límite de activación.")
    return (
        [Step(plan.label, plan) for plan in detection],
        [Step(plan.label, plan) for plan in extraction] +
        [Step("Activando el electroimán", action="magnet_on", seconds=pick.settle_s)] +
        [Step(plan.label, plan) for plan in (lift, carry, deposit)] +
        [Step("Liberando la pieza", action="magnet_off", seconds=pick.release_s)] +
        [Step(plan.label, plan) for plan in (retreat, return_to_wait)],
        [Step(descend_sensor.label + " · retirada", joint(detect, over_detect, approach, "Retirada del sensor")),
         Step(no_metal.label, no_metal)],
        {"detection": sensor_target.tolist(), "drop": drop.tolist(), "hold_required": hold,
         "sensor_to_magnet_z": dtcp_z},
    )
