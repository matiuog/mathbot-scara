import os
import pty
import shutil
import subprocess
import tty

import numpy as np
import pytest
from fastapi.testclient import TestClient

from backend.main import create_app
from backend.motion_link import DriveProfile
from backend.robotics import MotionError, internal
from backend.settings import Physical, Store
from test_controller import post, wait_status


def test_signed_step_conversion_and_axis_guards():
    drive = DriveProfile(Physical(axis_scale=(50, -36, 10, -100),
                                  axis_limits=((-80, -140, -150, 5), (140, 120, 150, 150))))
    q = internal((30, -90, -10, 80.001))
    assert drive.counter(q).tolist() == [1500, 3240, -100, -8001]
    assert drive.position(drive.counter(q))[3] == pytest.approx(80.01)
    assert drive.high[1] == 5040
    with pytest.raises(MotionError, match="límites reales"):
        DriveProfile(Physical())


@pytest.fixture
def virtual_uno(tmp_path):
    compiler = shutil.which("c++")
    if not compiler:
        pytest.skip("Se necesita un compilador C++ para probar el sketch de Arduino.")
    script = os.path.join(os.path.dirname(__file__), "uno_emulator.cpp")
    binary = tmp_path / "uno_emulator"
    subprocess.run([compiler, "-std=c++17", "-O2", script, "-o", binary], check=True)
    master, slave = pty.openpty()
    tty.setraw(slave)
    proc = subprocess.Popen([binary], stdin=master, stdout=master)
    try:
        yield os.ttyname(slave)
    finally:
        proc.terminate()
        proc.wait(timeout=3)
        os.close(slave)
        os.close(master)


def test_web_to_actual_firmware_logic_over_virtual_serial(tmp_path, virtual_uno, monkeypatch):
    app = create_app(Store(tmp_path / "config.json"))
    c = app.state.controller
    monkeypatch.setattr(c.monitor, "ports", lambda: [{"device": virtual_uno, "description": "UNO virtual"}])
    with TestClient(app) as client:
        cfg = client.get("/api/config").json()
        cfg["physical"].update({
            "axis_scale": [44.4, -35.6, 10, -100],
            "axis_limits": [[-85, -151, -155, 15], [172, 145, 155, 150]],
            "axis_speeds": [16, 16, 25, 7],
            "axis_accelerations": [32, 32, 50, 14],
            "verified_links": [228, 136.5], "wrist_height_mm": 72.5, "paper_surface_mm": 0,
            "sharpie_tcp": [0, 0, -156], "magnet_tcp": [0, 0, -105], "sensor_tcp": [34, 0, -104.2],
            "sensor_pin": 16, "sensor_active": "low", "magnet_pin": 15, "magnet_active": "high",
            "magnet_max_on_s": .8, "magnet_cooldown_s": .3,
        })
        assert client.put("/api/config", json=cfg).status_code == 200
        assert post(client, "mode", mode="physical").status_code == 200
        assert client.post("/api/serial/connect", json={
            "port": virtual_uno, "baud": 115200, "confirmed": True, "active": True
        }).status_code == 200
        state = wait_status(client, lambda s: s["motion_link"])
        assert not state["energized"] and state["q"] is None
        assert post(client, "physical_jog", axis=2, pulses=10, confirmed=True).status_code == 409
        assert post(client, "physical_arm", confirmed=False).status_code == 409
        response = post(client, "physical_arm", confirmed=True)
        assert response.status_code == 200, response.json()
        assert response.json()["armed"]
        assert post(client, "physical_jog", axis=2, pulses=-12, confirmed=True).status_code == 200
        wait_status(client, lambda s: s["stage"] == "Finalizado")
        assert c.physical.state.counters == (0, 0, -12, 0)
        assert post(client, "joint", axes=[0, -90, 0, 100]).status_code == 409
        response = post(client, "reference_set", axes=[0, -90, 0, 115], confirmed=True)
        assert response.status_code == 200, response.json()
        assert response.json()["source"] == "estimada por pulsos"
        assert post(client, "reference_test").status_code == 200
        wait_status(client, lambda s: s["calibration_test_done"] and not s["busy"], timeout=12)
        assert post(client, "reference_confirm", confirmed=True).json()["reference"] == "valid"
        move = post(client, "joint", axes=[14, -90, 0, 115], speed=80)
        assert move.status_code == 200, move.json()
        state = wait_status(client, lambda s: not s["busy"])
        assert state["stage"] == "Finalizado", state
        assert c.physical.state.done > 12  # exercises streaming past the initial buffer
        assert state["q"][0] == pytest.approx(14, abs=.03)
        response = post(client, "tool", tool="magnet", confirmed=True)
        assert response.status_code == 200, response.json()
        assert post(client, "tcp_confirm", confirmed=True).status_code == 200
        response = post(client, "magnet_on", seconds=.4)
        assert response.status_code == 200, response.json()
        assert response.json()["magnet"]
        wait_status(client, lambda s: s["magnet"] is False)
        assert client.get("/api/status").json()["sensor"]
        assert post(client, "joint", axes=[35, -90, 0, 115], speed=22).status_code == 200
        wait_status(client, lambda s: s["busy"] and c.physical.state.moving)
        state = post(client, "stop").json()
        assert not state["armed"] and state["energized"] and state["reference"] == "pending"
        assert post(client, "physical_disarm", confirmed=True).status_code == 200
        assert post(client, "disconnect").status_code == 200


def test_firmware_watchdog_stops_pulses_and_preserves_retention(tmp_path, virtual_uno, monkeypatch):
    app = create_app(Store(tmp_path / "config.json"))
    c = app.state.controller
    monkeypatch.setattr(c.monitor, "ports", lambda: [{"device": virtual_uno, "description": "UNO virtual"}])
    with TestClient(app) as client:
        assert post(client, "mode", mode="physical").status_code == 200
        assert client.post("/api/serial/connect", json={
            "port": virtual_uno, "baud": 115200, "confirmed": True, "active": True
        }).status_code == 200
        wait_status(client, lambda s: s["motion_link"])
        assert post(client, "physical_arm", confirmed=True).status_code == 200
        assert post(client, "physical_jog", axis=3, pulses=50, confirmed=True).status_code == 200
        wait_status(client, lambda s: c.physical.state.moving)
        c.monitor.motion.active = False
        wait_status(client, lambda s: c.monitor.motion.state and c.monitor.motion.state.fault == 1)
        device = c.monitor.motion.state
        assert not device.armed and device.energized and not device.moving and not device.referenced
        assert device.counters[3] < 50
