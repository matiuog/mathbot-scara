import asyncio
import json
from time import monotonic, sleep

import pytest
from fastapi.testclient import TestClient

from backend.controller import Controller
from backend.main import create_app
from backend.settings import Pick, Settings, Store


@pytest.fixture
def client(tmp_path):
    with TestClient(create_app(Store(tmp_path / "settings.json"))) as client:
        yield client


def post(client, action, **params):
    return client.post("/api/command", json={"action":action, **params})


def wait_status(client, predicate, timeout=5):
    limit = monotonic()+timeout
    while monotonic()<limit:
        status=client.get("/api/status").json()
        if predicate(status):
            return status
        sleep(.025)
    raise AssertionError(status)


def calibrate(client):
    assert post(client,"reference_set",axes=[0,-90,0,115],confirmed=True).status_code==200
    assert post(client,"reference_test").status_code==200
    wait_status(client,lambda s:s["calibration_test_done"] and not s["busy"])
    assert post(client,"reference_confirm",confirmed=True).json()["reference"]=="valid"


def test_local_only_and_realtime(client):
    response = client.post("/api/command", headers={"origin":"https://other.example"}, json={"action":"stop"})
    assert response.status_code==403
    with client.websocket_connect("/ws") as channel:
        data = channel.receive_json()
        assert data["status"]["source"]=="simulada"
        assert data["events"]


def test_calibration_move_pause_cancel_and_disconnect(client):
    assert post(client,"joint",axes=[10,-90,0,115]).status_code==409
    assert post(client,"reference_confirm",confirmed=True).status_code==409
    calibrate(client)
    assert post(client,"joint",axes=[15,-90,0,115],speed=12).json()["busy"]
    assert post(client,"joint",axes=[20,-90,0,115]).status_code==409
    assert client.post("/api/rose/run",json={"scale":1,"x":221.8}).status_code==409
    assert post(client,"pause").json()["pause"]
    assert not post(client,"resume").json()["pause"]
    assert post(client,"cancel").status_code==200
    wait_status(client,lambda s:not s["busy"])
    assert post(client,"scenario",scenario="disconnect").json()["reference"]=="pending"
    assert post(client,"scenario",scenario="reconnect").status_code==200
    assert post(client,"rearm",confirmed=True).json()["fault"] is None
    assert post(client,"joint",axes=[10,-90,0,115]).status_code==409


def test_tool_magnet_sensor_and_timeout(client):
    calibrate(client)
    assert post(client,"tool",tool="magnet").status_code==409
    assert post(client,"tool",tool="magnet",confirmed=True).json()["tool"]=="magnet"
    assert post(client,"magnet_on",seconds=.2).status_code==409
    assert post(client,"tcp_confirm",confirmed=True).json()["tcp_valid"]
    assert post(client,"magnet_on",seconds=.2).json()["magnet"]
    assert post(client,"joint",axes=[10,-90,0,115]).status_code==409
    wait_status(client,lambda s:not s["magnet"])
    for scenario, expected in [("steel",True),("clear",False),("unknown",None),("nonferrous",True)]:
        assert post(client,"scenario",scenario=scenario).status_code==200
        sleep(.15)
        assert client.get("/api/status").json()["sensor"] is expected


@pytest.mark.parametrize("case,qualified,count,result",[
    ("steel",True,1,"Transferencia simulada"),
    ("steel",False,0,"sin aptitud"),
    ("nonferrous",True,0,"sin aptitud"),
    ("clear",True,0,"Metal no detectado"),
    ("unknown",True,0,None),
])
def test_sorting_state_machine(tmp_path,monkeypatch,case,qualified,count,result):
    c=Controller(Store(tmp_path / "settings.json"))
    c.change_tool("magnet")
    c.reference="valid"
    c.tcp_valid["magnet"]=True
    c.sensor_case=case
    c.sensor_since=monotonic()-1

    async def execute_without_delay(steps,*args):
        # Preserve the sequence actions. Axis interpolation is covered separately.
        for step in steps:
            if step.plan:
                c.q=step.plan.q[-1]
            if step.action=="magnet_on":
                c.command_magnet(20, sorting=True)
            if step.action=="magnet_off":
                c.off()
        await asyncio.sleep(0)

    monkeypatch.setattr(c,"play",execute_without_delay)
    p=Pick(qualified_sample=qualified,detection_s=.15)

    async def run():
        c.sort(p,1)
        await c.task

    asyncio.run(run())
    assert c.sorted_count==count
    assert not c.magnet
    if result is None:
        assert c.last_cycle is None and c.reference=="pending" and c.fault
    else:
        assert result in c.last_cycle and c.fault is None


def test_physical_mode_and_monitor_frame_validation(client):
    c=client.app.state.controller
    assert post(client,"mode",mode="physical").json()["mode"]=="physical"
    assert post(client,"joint",axes=[12,-90,0,100]).status_code==409
    assert post(client,"magnet_on").status_code==409
    assert post(client,"stop").status_code==409
    assert not c.monitor.accept('{"protocol":"unknown","ms":111}')
    assert c.monitor.accept('{"protocol":"mathbot-diag/1","ms":111,"raw":false,"metal":true}')
    status=client.get("/api/status").json()
    assert status["sensor"] is True and status["sensor_raw"] is False and status["pose"] is None
    assert c.monitor.accept('{"protocol":"mathbot-diag/1","ms":99,"raw":null,"metal":null}')
    assert client.get("/api/status").json()["sensor"] is None
    assert any("Reinicio" in e["message"] for e in client.get("/api/events").json())


def test_compare_original_matlab_csv(client):
    csv=client.get("/api/rose/reference").json()
    fit=client.post("/api/rose/compare",json={**csv,"params":{"phase":59.8}}).json()
    report=client.post("/api/rose/compare",json={**csv,"params":{"phase":60}}).json()
    assert fit["count"]==300
    assert fit["rms"]<.001
    assert report["rms"]>.05


def test_configuration_roundtrip_and_no_physical_defaults(client,tmp_path):
    cfg=client.get("/api/config").json()
    p = cfg["physical"]
    assert p["axis_pins"]["J3"] == [12, 13] and p["axis_pins"]["Z"] == [4, 7]
    assert all(p[key] is None for key in ("axis_scale", "axis_limits", "sharpie_tcp", "magnet_pin"))
    cfg["paper"]["surface"]=4.0
    res=client.put("/api/config",json=cfg)
    assert res.status_code==200
    assert Store(tmp_path/"settings.json").load().paper.surface==4
    cfg["homing_mode"]="limit_switches"
    assert client.put("/api/config",json=cfg).status_code==422
    assert client.post("/api/config/restore").json()["paper"]["surface"]==0
    assert Store(tmp_path/"settings.json").load()==Settings()


def test_serial_monitor_passive_stream_and_heartbeat(tmp_path, monkeypatch):
    import os
    import pty

    c = Controller(Store(tmp_path / "config.json"))
    master, slave = pty.openpty()
    port = os.ttyname(slave)
    monkeypatch.setattr(c.monitor, "ports", lambda: [{"device":port}])

    async def run():
        try:
            await c.monitor.connect(port, 115200)
            payload = {"protocol": "mathbot-diag/1", "ms": 210, "raw": False, "metal": True}
            os.write(master, (json.dumps(payload)+"\n").encode())
            for _ in range(30):
                if c.monitor.identified:
                    break
                await asyncio.sleep(.03)
            assert c.monitor.stable is True
            await asyncio.sleep(3.3)
            assert c.monitor.link == "sin heartbeat" and c.monitor.stable is None
            os.set_blocking(master, False)
            with pytest.raises(BlockingIOError):
                os.read(master, 128)
        finally:
            await c.monitor.disconnect()

    try:
        asyncio.run(run())
    finally:
        os.close(slave)
        os.close(master)


def test_repeating_cycle_requires_empty_station(tmp_path, monkeypatch):
    c = Controller(Store(tmp_path / "config.json"))
    c.change_tool("magnet")
    c.reference = "valid"
    c.tcp_valid["magnet"] = True
    c.sensor_case, c.sensor_since = "steel", monotonic() - 1

    async def execute_plans(steps, *_):
        for step in steps:
            if step.plan:
                c.q = step.plan.q[-1]
        await asyncio.sleep(0)

    confirm = c.confirm_sensor

    async def short_station_wait(seconds, expected=None, timeout=None):
        return await confirm(seconds, expected, .45 if timeout is not None else None)

    monkeypatch.setattr(c, "play", execute_plans)
    monkeypatch.setattr(c, "confirm_sensor", short_station_wait)

    async def run():
        c.sort(Pick(qualified_sample=True, detection_s=.15), 2)
        await c.task

    asyncio.run(run())
    assert c.sorted_count == 1
    assert "estación libre" in c.fault
    assert c.reference == "pending"


def test_stop_during_retention_keeps_original_deadline(tmp_path):
    c = Controller(Store(tmp_path / "config.json"))
    c.change_tool("magnet")
    c.reference = "valid"
    c.tcp_valid["magnet"] = True
    c.command_magnet(2)
    c.carrying = True
    deadline = c.magnet_until
    c.stop("Parada solicitada", fault=True)
    assert c.magnet and c.magnet_until == deadline
    assert c.reference == "pending"
    c.off()
    assert not c.magnet and not c.carrying
