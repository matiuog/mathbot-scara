import numpy as np
import pytest

from backend.automation import drop_position, drawing_steps, optimize_rose, rose_points, rose_trace, rose_xy, sorting_steps
from backend.robotics import MotionError, Robot, drive_steps, internal
from backend.settings import Box, Pick, Rose, Settings


@pytest.fixture
def rig():
    s = Settings()
    return s, Robot(s.geometry, s.tools["sharpie"], s.paper.surface), internal(s.geometry.rest)


def test_direct_and_inverse_pose(rig):
    s, robot, start = rig
    assert robot.fk(start).tolist() == pytest.approx([228, -136.5, 31.5])
    assert robot.ik(robot.fk(start), start).tolist() == pytest.approx(start)
    target = internal([31, 83, -40, 99])
    recovered = robot.ik(robot.fk(target), target, robot.yaw(target), "up")
    assert recovered.tolist() == pytest.approx(target)


@pytest.mark.parametrize("fixed_yaw", [True, False])
def test_rotating_tool_and_sensor_offsets(rig, fixed_yaw):
    s, _, seed = rig
    tool = s.tools["magnet"].model_copy(update={"tcp": (11, 9, -105), "mounting_deg": 17})
    robot = Robot(s.geometry, tool, 0)
    joint = internal([36, -80, 5, 60])
    seed[2] = joint[2]
    yaw = robot.yaw(joint) if fixed_yaw else None
    assert robot.ik(robot.fk(joint), seed, yaw).tolist() == pytest.approx(joint)
    sensor_point = robot.fk(joint, tool.sensor)
    assert np.linalg.norm(robot.fk(joint) - sensor_point) > 20
    assert robot.ik(sensor_point, seed, yaw, offset=tool.sensor).tolist() == pytest.approx(joint)


def test_joint_layout_and_step_conversion():
    q = internal([90, -45, 30, 4])
    assert drive_steps(q, [200]*4, [4]*4, [20,16,4.5], 8, [1,-1,-1,1]).tolist() == [4000,1600,-300,400]


def test_limits_singularities_and_unreachable(rig):
    _, robot, start = rig
    with pytest.raises(MotionError, match="alcance"):
        robot.ik([999., 0., 20.], start)
    with pytest.raises(MotionError, match="límites"):
        robot.joint_path(start, internal([0,-161,0,115]), 20)
    with pytest.raises(MotionError, match="singularidad"):
        robot.joint_path(start, internal([0,10,0,115]), 20)
    goal = robot.fk(start).copy()
    goal[:2] *= -1
    with pytest.raises(MotionError):
        robot.line(start, goal, 20)


def test_obstacle_hits_intermediate_segment(rig):
    s, _, start = rig
    obst = Box(min=(175, 24, 176), max=(190, 39, 190))
    robot = Robot(s.geometry.model_copy(update={"obstacles":[obst]}), s.tools["sharpie"], 0)
    end = internal([25,-90,0,115])
    robot.check(start)
    robot.check(end)
    with pytest.raises(MotionError, match="obstáculo"):
        robot.joint_path(start, end, 20)


def test_three_petals_domain_closure_and_mm():
    params = Rose()
    u = np.linspace(0, np.pi, 2001)
    model = rose_xy(u, params)
    assert model[0] == pytest.approx([120.8635, 0])
    assert model[-1] == pytest.approx(model[0], abs=1e-10)
    crossings = rose_xy(np.array([np.pi/6, np.pi/2, 5*np.pi/6]), params)
    assert crossings == pytest.approx(np.array([[160,0]]*3), abs=1e-10)
    assert rose_xy(np.array([0.]), Rose(scale=1,x=0))[0,0] == pytest.approx(-86.97)


def test_arc_spacing_and_millisecond_schedule(rig):
    s, robot, start = rig
    points, arc = rose_points(s.rose)
    steps = np.linalg.norm(np.diff(points, axis=0),axis=1)
    assert len(points) == 300
    assert steps.min()/steps.max() > .99
    assert np.ptp(np.diff(arc)) < 1e-10
    model = Rose(scale=1,x=221.8)
    report, plan = rose_trace(robot,s,model,start)
    assert report["valid"]
    assert np.max(abs(np.diff(plan.q[:,:3],axis=0))) < np.deg2rad(6)
    dt = np.diff(plan.t)
    assert np.all(dt > 0)
    assert np.all(np.abs(np.diff(plan.q, axis=0) / dt[:, None]) <= robot.speeds + 1e-6)
    assert np.allclose(plan.at(plan.duration),plan.q[-1])


def test_original_can_be_invalid_and_optimization_finds_full_path(rig):
    s, robot, start = rig
    report, _ = rose_trace(robot,s,s.rose,start)
    assert not report["valid"] and report["error"].startswith("Punto 1")
    found = optimize_rose(robot, s, s.rose, start)
    assert found["preview"]["valid"]
    assert found["params"]["scale"] > s.rose.scale
    params = Rose.model_validate(found["params"])
    _, plan = rose_trace(robot,s,params,start)
    sequence = drawing_steps(robot,s,params,start,plan)
    assert any(step.label == "Levantando el Sharpie" for step in sequence)


@pytest.mark.parametrize("clockwise,expected", [(False,(65,210,8.64)),(True,(-65,-210,8.64))])
def test_quarter_turn(clockwise, expected):
    assert drop_position(Pick(direction="cw" if clockwise else "ccw")) == pytest.approx(expected)


def test_offset_pickup_and_j1_rotation(rig):
    s, _, start = rig
    tool = s.tools["magnet"]
    robot = Robot(s.geometry, tool, 0)
    pp = Pick(strategy="j1")
    detect, actions, _, meta = sorting_steps(robot, pp, start)
    assert robot.fk(detect[-1].plan.q[-1], tool.sensor) == pytest.approx(meta["detection"])
    carry = next(step.plan for step in actions if step.label.startswith("Giro de J1"))
    assert carry.q[0,1:] == pytest.approx(carry.q[-1,1:])
    assert carry.q[-1,0]-carry.q[0,0] == pytest.approx(np.pi/2)
    assert carry.xyz[-1,:2] == pytest.approx(meta["drop"][:2])
    flat = Robot(s.geometry.model_copy(update={"z_enabled":False}), tool, 0)
    with pytest.raises(MotionError, match="mecanismo Z"):
        sorting_steps(flat, pp, start)


def test_fixed_height_manual_sharpie_workflow(rig):
    s, _, start = rig
    fixed_geometry = s.geometry.model_copy(update={"z_enabled": False})
    robot = Robot(fixed_geometry, s.tools["sharpie"], 0)
    start[3] = 83.5
    params = Rose(scale=1, x=221.8)
    _, trace = rose_trace(robot, s, params, start)
    assert trace is not None
    assert [step.action for step in drawing_steps(robot, s, params, start, trace)] == [
        "pen_up_manual", "", "pen_down_manual", "", "pen_up_manual"
    ]
