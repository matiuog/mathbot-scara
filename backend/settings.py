from pathlib import Path
import os
import tempfile
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

ROOT = Path(__file__).resolve().parents[1]
Finite = Annotated[float, Field(allow_inf_nan=False)]
Positive = Annotated[Finite, Field(gt=0)]
Point = tuple[Finite, Finite, Finite]
Axes = tuple[Finite, Finite, Finite, Finite]
ToolName = Literal["sharpie", "magnet"]


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Box(Model):
    min: Point
    max: Point

    @model_validator(mode="after")
    def ordered(self):
        if any(a >= b for a, b in zip(self.min, self.max)):
            raise ValueError("La caja debe tener volumen positivo.")
        return self


class Geometry(Model):
    links: tuple[Positive, Positive] = (228, 136.5)
    limits: tuple[Axes, Axes] = ((-89, -152.4, -162, 0), (266, 150, 162, 170))
    speeds: tuple[Positive, Positive, Positive, Positive] = (45, 50, 80, 28)
    accelerations: tuple[Positive, Positive, Positive, Positive] = (80, 90, 130, 60)
    z_enabled: bool = True
    wrist_height: Finite = 72.5
    singularity_deg: Finite = Field(default=5, ge=0.1, le=30)
    home: Axes = (0, -90, 0, 115)
    rest: Axes = (0, -90, 0, 115)
    link_radius: Positive = 12
    obstacles: list[Box] = Field(default_factory=list, max_length=30)

    @model_validator(mode="after")
    def ordered(self):
        low, high = self.limits
        if any(a >= b for a, b in zip(low, high)):
            raise ValueError("Cada límite inferior debe ser menor al superior.")
        if any(b - a > 360 for a, b in zip(low[:3], high[:3])):
            raise ValueError("El recorrido configurado de cada giro debe ser de hasta 360°.")
        if any(not all(a <= x <= b for a, x, b in zip(low, q, high)) for q in (self.home, self.rest)):
            raise ValueError("El origen y el reposo deben estar dentro de los límites.")
        return self


class Tool(Model):
    name: str = Field(max_length=60)
    mass_g: Positive | None = None
    dimensions_mm: tuple[Positive, Positive, Positive] | None = None
    tcp: Point
    mounting_deg: Finite = 0
    sensor: Point | None = None
    collision_radius: Positive
    max_speed: Positive
    work_height: Finite = 0
    safety_height: Positive = 20
    insertion_depth: Finite | None = None
    sharpie_angle: Finite = 0


class Paper(Model):
    x: Finite = 100
    y: Finite = -120
    width: Positive = 255
    height: Positive = 240
    surface: Finite = 0
    margin: Finite = Field(default=3, ge=0)
    base_height: Finite | None = None
    board_thickness: Positive | None = None
    pen_up_height: Positive = 18
    pen_down_height: Finite = 0
    safe_clearance: Positive = 12


class Rose(Model):
    scale: Finite = Field(default=0.45, gt=0, le=5)
    x: Finite = 160
    y: Finite = 0
    rotation: Finite = Field(default=0, ge=-360, le=360)
    phase: Literal[60, 59.8] = 60
    count: int = Field(default=300, ge=60, le=1800)
    speed: Finite = Field(default=32, gt=0, le=500)
    acceleration: Finite = Field(default=110, gt=0, le=2000)
    orientation: Finite = Field(default=-90, ge=-720, le=720)


class Pick(Model):
    pick: Point = (210, -65, 8.64)
    detection: Point | None = None
    drop: Point | None = None
    center: tuple[Finite, Finite] = (0, 0)
    angle: Finite = Field(default=90, gt=0, le=180)
    direction: Literal["ccw", "cw"] = "ccw"
    strategy: Literal["arc", "j1"] = "arc"
    detect_height: Positive = 4
    lift_height: Positive = 28
    release_height: Finite = Field(default=0, ge=0)
    approach_speed: Positive = 35
    transfer_speed: Positive = 65
    detection_s: Finite = Field(default=0.35, ge=0.15, le=5)
    settle_s: Finite = Field(default=0.20, ge=0.05, le=3)
    release_s: Finite = Field(default=0.18, ge=0.05, le=3)
    hold_s: Finite = Field(default=20, ge=1, le=30)
    cycles: int = Field(default=3, ge=1, le=20)
    qualified_sample: bool = False
    sample_mass_g: Finite = Field(default=70, gt=0, le=200)
    payload_radius: Positive = 51
    payload_height: Positive = 8.64


class Physical(Model):
    port: str | None = None
    baud: int | None = Field(default=115200, gt=0)
    controller: str | None = "Arduino UNO + CNC Shield V3"
    firmware: str | None = None
    axis_pins: dict[str, tuple[int, int]] | None = Field(default_factory=lambda: {
        "J1": (2, 5), "J2": (3, 6), "J3": (12, 13), "Z": (4, 7)
    })
    enable_pin: int | None = 8
    motor_models: tuple[str, str, str, str] | None = None
    motor_steps_per_rev: tuple[Positive, Positive, Positive, Positive] | None = None
    microstepping: tuple[Positive, Positive, Positive, Positive] | None = None
    transmission: tuple[Positive, Positive, Positive] | None = None
    screw_lead_mm: Positive | None = None
    directions: tuple[Literal[-1, 1], Literal[-1, 1], Literal[-1, 1], Literal[-1, 1]] | None = None
    axis_scale: Axes | None = None  # signed step pulses per degree or per mm of travel
    axis_limits: tuple[Axes, Axes] | None = None
    axis_speeds: Axes | None = None
    axis_accelerations: Axes | None = None
    verified_links: tuple[Positive, Positive] | None = None
    wrist_height_mm: Finite | None = None
    paper_surface_mm: Finite | None = None
    sharpie_tcp: Point | None = None
    magnet_tcp: Point | None = None
    sensor_tcp: Point | None = None
    sensor_model: str | None = None
    sensor_variation: Literal["NPN NO", "NPN NC", "PNP NO", "PNP NC"] | None = None
    sensor_pin: int | None = None
    sensor_active: Literal["high", "low"] | None = None
    magnet_pin: int | None = None
    magnet_active: Literal["high", "low"] | None = None
    magnet_max_on_s: Positive | None = None
    magnet_cooldown_s: Positive | None = None
    magnet_duty_cycle: Finite | None = Field(default=None, gt=0, le=1)

    @model_validator(mode="after")
    def calibrated_values(self):
        if self.axis_scale and any(not .1 <= abs(value) <= 50000 for value in self.axis_scale):
            raise ValueError("Cada relación con signo debe estar entre 0.1 y 50000 pulsos por unidad.")
        if any(v is not None and min(v) <= 0 for v in (self.axis_speeds, self.axis_accelerations)):
            raise ValueError("Los límites de velocidad y aceleración deben ser positivos.")
        if self.axis_limits:
            lo, hi = self.axis_limits
            if any(a >= b for a, b in zip(lo, hi)) or any(b-a > 360 for a,b in zip(lo[:3],hi[:3])):
                raise ValueError("Revisa los límites físicos. Cada giro admite hasta 360°.")
        return self


class Settings(Model):
    schema_version: Literal[1] = 1
    homing_mode: Literal["manual"] = "manual"
    geometry: Geometry = Field(default_factory=Geometry)
    tools: dict[ToolName, Tool] = Field(default_factory=lambda: {
        "sharpie": Tool(name="Sharpie negro", tcp=(0, 0, -156), collision_radius=9, max_speed=60),
        "magnet": Tool(name="Electroimán", dimensions_mm=(15.6, 15.6, 64.29),
                       tcp=(0, 0, -105), sensor=(34, 0, -104.2), collision_radius=38, max_speed=85),
    })
    paper: Paper = Field(default_factory=Paper)
    rose: Rose = Field(default_factory=Rose)
    pick: Pick = Field(default_factory=Pick)
    physical: Physical = Field(default_factory=Physical)
    saved: dict[str, Axes] = Field(default_factory=dict)

    @model_validator(mode="after")
    def tool_profiles(self):
        if set(self.tools) != {"sharpie", "magnet"} or self.tools["magnet"].sensor is None:
            raise ValueError("Se requieren los perfiles Sharpie, electroimán y un TCP de sensor.")
        return self


class Store:
    def __init__(self, path: Path | None = None):
        self.path = path or Path(os.environ.get("MATHBOT_CONFIG", ROOT / "config" / "local.json"))
        self.defaults = ROOT / "config" / "defaults.json"

    def load(self) -> Settings:
        return Settings.model_validate_json((self.path if self.path.exists() else self.defaults).read_text())

    def save(self, settings: Settings) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(mode="w", dir=self.path.parent, delete=False, encoding="utf-8") as file:
            name = Path(file.name)
            try:
                file.write(settings.model_dump_json(indent=2) + "\n")
                file.flush()
                os.replace(name, self.path)
            finally:
                name.unlink(missing_ok=True)
