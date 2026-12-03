export type Point = [number, number, number]
export type Axes = [number, number, number, number]
export type XY = [number, number]
export type ToolName = 'sharpie' | 'magnet'
export type Path = { label: string; points: Point[] }
export type Geometry = {
  links: XY; limits: [Axes, Axes]; speeds: Axes; accelerations: Axes; z_enabled: boolean;
  wrist_height: number; singularity_deg: number; home: Axes; rest: Axes; link_radius: number;
  obstacles: {min: Point; max: Point}[];
}
export type Tool = {name: string; tcp: Point; sensor: Point | null; safety_height: number; work_height: number;
  max_speed: number; mounting_deg: number; insertion_depth: number | null; sharpie_angle: number;
  mass_g: number | null; dimensions_mm: Point | null; collision_radius: number}
export type Paper = {x: number; y: number; width: number; height: number; surface: number; margin: number;
  base_height: number | null; board_thickness: number | null; pen_up_height: number; pen_down_height: number; safe_clearance: number}
export type Rose = {scale: number; x: number; y: number; rotation: number; phase: 60 | 59.8; count: number; speed: number; acceleration: number; orientation: number}
export type Pick = {pick: Point; detection: Point | null; drop: Point | null; center: XY; angle: number; direction: 'cw' | 'ccw';
  strategy: 'arc' | 'j1'; detect_height: number; lift_height: number; release_height: number; approach_speed: number;
  transfer_speed: number; detection_s: number; settle_s: number; release_s: number; hold_s: number; cycles: number;
  qualified_sample: boolean; sample_mass_g: number; payload_radius: number; payload_height: number}
export type Physical = Record<string, unknown> & {
  port: string | null; baud: number | null; axis_scale: Axes | null; axis_limits: [Axes,Axes] | null;
  axis_speeds: Axes | null; axis_accelerations: Axes | null; verified_links: XY | null; wrist_height_mm: number | null;
  paper_surface_mm: number | null; sharpie_tcp: Point | null; magnet_tcp: Point | null; sensor_tcp: Point | null;
  sensor_pin: number | null; sensor_active: 'high' | 'low' | null; magnet_pin: number | null; magnet_active: 'high' | 'low' | null;
  magnet_max_on_s: number | null; magnet_cooldown_s: number | null;
}
export type Settings = {geometry: Geometry; tools: Record<ToolName, Tool>; paper: Paper; rose: Rose; pick: Pick; saved: Record<string, Axes>;
  physical: Physical; homing_mode: 'manual'; schema_version: 1}
export type Status = {
  mode: 'simulation' | 'physical'; connected: boolean; motion_link: boolean; armed: boolean; energized: boolean; counters: Axes | null; link: string; reference: 'pending' | 'set' | 'valid';
  tcp_valid: boolean; calibration_test_done: boolean; tool: ToolName; q: Axes | null; pose: Point | null; frames: Point[] | null; yaw: number | null;
  source: string; motors: string; endstops: string; fault: string | null; busy: boolean; pause: boolean; gate: string | null; speed: number;
  activity: string | null; stage: string; progress: number; elapsed: number; remaining: number | null; planned: Path[];
  executed: [number, number, number, boolean][]; draw_count: number; draw_total: number;
  magnet: boolean | null; magnet_remaining: number | null; carrying: boolean | null;
  sensor: boolean | null; sensor_raw: boolean | null; sensor_case: string; sim_delay: number; sorted_count: number; last_cycle: string | null;
}
export type Log = {t: string; level: string; message: string}
export type RoseReport = {points: XY[]; original: XY[]; arc: number[]; valid: boolean; error: string | null;
  duration: number | null; total_duration?: number; q: Axes[] | null; t: number[] | null; approach?: Path[]}
export type PickReport = {detection: Point; drop: Point; hold_required: number; sensor_to_magnet_z: number; plans: Path[]; duration: number}
