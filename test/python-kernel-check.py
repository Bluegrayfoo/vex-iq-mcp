import base64
import contextlib
import io
import json
import math
import pathlib
import sys
import types

class FakeDevice:
    def __init__(self, *args): self.speed = 0; self.pump = False
    def installed(self): return True
    def spin(self, direction, speed, units): self.speed = speed
    def stop(self, *args): self.speed = 0
    def position(self, *args): return 12
    def velocity(self, *args): return self.speed
    def pump_on(self): self.pump = True
    def pump_off(self): self.pump = False
    def extend(self, cylinder): self.cylinder = (cylinder, True)
    def retract(self, cylinder): self.cylinder = (cylinder, False)

clock = [0]
stopped = [False]
class FakeBrain:
    def __init__(self):
        self.timer = types.SimpleNamespace(time=lambda *_: clock[0])
        self.battery = types.SimpleNamespace(capacity=lambda: 90, voltage=lambda: 8.0)
        self.button = types.SimpleNamespace(pressing=lambda: False)
        self.screen = types.SimpleNamespace(clear_screen=lambda: None, set_cursor=lambda *_: None, print=lambda text: None)
    def program_stop(self): stopped[0] = True

class FakeInertial:
    def __init__(self): self.angle = 0
    def installed(self): return True
    def heading(self): return self.angle % 360
    def rotation(self): return self.angle
    def is_calibrating(self): return False
    def calibrate(self): pass

vex = types.ModuleType('vex')
vex.Color = types.SimpleNamespace(BLACK='black', WHITE='white')
vex.Brain = FakeBrain; vex.Inertial = FakeInertial
for name in ('Motor', 'Pneumatic', 'Distance', 'Optical', 'Bumper', 'Touchled', 'Sonar', 'ColorSensor', 'Gyro'): setattr(vex, name, FakeDevice)
vex.Ports = types.SimpleNamespace(**{'PORT' + str(i): i for i in range(1, 13)})
for name in ('MSEC', 'PERCENT', 'BRAKE', 'FORWARD', 'DEGREES', 'MM', 'CYLINDER1', 'CYLINDER2'): setattr(vex, name, name)
vex.Thread = lambda fn: fn()
vex.wait = lambda *_: None
vex.SoundType = types.SimpleNamespace(SIREN='siren')
sys.modules['vex'] = vex; sys.modules['ujson'] = json
sys.modules['ubinascii'] = types.SimpleNamespace(a2b_base64=base64.b64decode)
source = pathlib.Path('python-kernel.py').read_text().replace('__IQ_CONFIG__', repr(['motor', 'pneumatic', 'motor'] + ['none'] * 9)).replace('__IQ_CONFIG_ID__', 'test-hash').replace('__IQ_LOGO_BASE64__', json.loads(pathlib.Path('assets/openai-logo-runs.json').read_text())['runs_base64'])
env = {'__name__': 'kernel_test'}
if len(sys.argv) > 1 and sys.argv[1] == 'staged':
    package = json.load(sys.stdin)
    lines = ['1 26 0 0 0']
    for block in package['blocks']:
        lines.extend(['1 27 0 0 0', '1 27 1 0 0 ' + base64.b64encode(block.encode()).decode(), '1 27 2 0 0'])
    lines.append('1 28 0 0 0')
    original_stdin = sys.stdin
    sys.stdin = io.StringIO('\n'.join(lines) + '\n')
    try:
        with contextlib.redirect_stdout(io.StringIO()) as startup:
            bootstrap = package['bootstrap'].rsplit('_iq_main()', 1)[0]
            exec(compile(bootstrap, 'python-bootstrap.py', 'exec'), env)
        assert '"ok": false' not in startup.getvalue(), startup.getvalue()
    finally:
        sys.stdin = original_stdin
else:
    exec(compile(source, 'python-kernel.py', 'exec'), env)
output = io.StringIO()
def command(number, payload): env['_iq_handle'](str(number) + ' ' + payload + '\n')
def code(number, job, text, mode='exec'):
    payload = base64.b64encode(json.dumps({'code': text, 'mode': mode}).encode()).decode()
    command(number, '24 0 0 0 ' + job + ' ' + payload)
with contextlib.redirect_stdout(output):
    command(1, '1 0 0 0')
    code(2, 'a', 'from vex import *\narm = Motor(Ports.PORT1)\ncounter = 40\nprint("hello")')
    code(3, 'b', 'counter += 2')
    code(4, 'c', 'counter', 'eval')
    assert env['_iq_job']['status'] == 'completed'
    assert env['_iq_job']['result'] == '42'
    assert env['_iq_armed'] is True
    assert env['_iq_env']['arm'].installed()
    command(5, '9 25 2 0 1 100 3 -80')
    assert env['_iq_devices'][1].speed == 100 and env['_iq_devices'][3].speed == -80
    clock[0] = 30; env['_iq_watchdog_tick']()
    assert env['_iq_devices'][1].speed == 0 and env['_iq_devices'][3].speed == 0
    command(6, '6 2 -1 0'); assert env['_iq_devices'][2].pump is True
    command(7, '5 2 1 1'); assert env['_iq_devices'][2].cylinder == ('CYLINDER1', True)
    command(8, '3 0 0 0')
    payload = base64.b64encode(json.dumps({'code': 'chunked = counter + 8', 'mode': 'exec'}).encode()).decode()
    command(9, '20 0 0 0')
    for index in range(0, len(payload), 16): command(10, '21 0 0 0 ' + payload[index:index+16])
    command(11, '22 0 0 0 chunked-job')
    assert env['_iq_env']['chunked'] == 50
    env['_iq_calibrated'] = True
    command(12, '10 1 1000 35 5000 100 1 1 1 -3')
    env['_iq_imu'].angle = 10; env['_iq_watchdog_tick']()
    clock[0] = 200; env['_iq_watchdog_tick']()
    assert env['_iq_turn']['status'] == 'completed'
    clock[0] = 1500; env['_iq_watchdog_tick']()
    assert env['_iq_armed'] is False and stopped[0] is True
    assert env['_iq_devices'][2].pump is False
    stopped[0] = False
    command(13, '1 0 0 0')
    code(14, 'error-job', 'raise ValueError("bad snippet")')
    assert env['_iq_job']['status'] == 'failed' and env['_iq_job']['error'] == 'bad snippet'
    assert stopped[0] is True and env['_iq_armed'] is False
records = [json.loads(line[line.index('\x1eIQMCP ') + 7:]) for line in output.getvalue().split('\n') if '\x1eIQMCP ' in line]
snapshot = next(record for record in records if record['id'] == 8)
assert snapshot['runtime'] == 'python' and snapshot['configId'] == env['_iq_config_id']
assert snapshot['inertial']['installed'] is True
assert snapshot['python_job']['result'] == '42'
print('Resident Python: direct exec/eval, persistent globals, VEX objects, code chunks, mapped controls, turn completion and watchdog stop passed.')

# Exercise the actual encoder loop with independent, reversed drive motors.
env['_iq_had_code'] = False
env['_iq_config'][3] = 'distance'
env['_iq_devices'][4] = FakeDevice()
env['_iq_devices'][4].object_distance = lambda *_: 1000
for port in (1, 3):
    device = env['_iq_devices'][port]
    device.angle = 0
    device.position = lambda *_, d=device: d.angle

def motion_command(number, data):
    command(number, '25 0 0 0 ' + base64.b64encode(json.dumps(data).encode()).decode())

def advance_motion():
    for _ in range(1200):
        clock[0] += 20
        env['_iq_last_beat'] = clock[0]
        for port in (1, 3):
            d = env['_iq_devices'][port]
            d.angle += d.speed * .08
        env['_iq_watchdog_tick']()
        if env['_iq_motion']['status'] != 'running': break
    assert env['_iq_motion']['status'] == 'completed', env['_iq_motion']
    assert env['_iq_armed'] is True
    assert all(env['_iq_devices'][p].speed == 0 for p in (1, 3))

with contextlib.redirect_stdout(output):
    command(30, '1 0 0 0')
    motion_command(31, {'action': 'configure', 'left': [{'port': 1, 'reversed': False}], 'right': [{'port': 3, 'reversed': True}], 'wheel_circumference_mm': 200, 'track_width_mm': 150, 'gear_ratio': 1})
    motion_command(32, {'action': 'move', 'left_mm': 250, 'right_mm': 250, 'speed': 40, 'timeout_ms': 20000, 'hold_heading': True})
    advance_motion()
    assert 245 < env['_iq_pose']['x_mm'] < 255
    assert abs(env['_iq_pose']['y_mm']) < 1
    motion_command(33, {'action': 'move', 'left_mm': -100, 'right_mm': -100, 'speed': 30, 'timeout_ms': 20000})
    advance_motion()
    assert 145 < env['_iq_pose']['x_mm'] < 155
    motion_command(34, {'action': 'move', 'left_mm': 180, 'right_mm': 80, 'speed': 30, 'timeout_ms': 20000})
    advance_motion()
    assert 35 < env['_iq_pose']['heading_deg'] < 42
    motion_command(35, {'action': 'guard', 'enabled': True, 'ports': [4], 'clearance_mm': 150})
    motion_command(36, {'action': 'move', 'left_mm': 100, 'right_mm': 100, 'speed': 30, 'timeout_ms': 20000})
    env['_iq_devices'][4].object_distance = lambda *_: 100
    clock[0] += 20
    env['_iq_watchdog_tick']()
    assert env['_iq_armed'] is False
    assert env['_iq_motion']['status'] == 'failed'
    assert 'Obstacle' in env['_iq_guard']['reason']
    assert all(env['_iq_devices'][p].speed == 0 for p in (1, 3))
print('Encoder straight/reverse/arc, odometry, reversed motors, completion arming and collision guard passed.')

# Check the actual drawing coordinates without starting hardware threads.
logo_lines=[]
env['_iq_brain'].screen=types.SimpleNamespace(clear_screen=lambda *_: None,set_origin=lambda *_: None,set_pen_color=lambda *_: None,set_pen_width=lambda *_: None,draw_line=lambda *line:logo_lines.append(line))
env['_iq_show_logo']()
assert len(logo_lines)>300
assert min(line[0] for line in logo_lines)>=32 and max(line[2] for line in logo_lines)<=127
assert min(line[1] for line in logo_lines)>=6 and max(line[3] for line in logo_lines)<=101
print('Centered OpenAI brain logo drawing passed.')

# Sound cancellation does not disarm or interrupt motor control.
with contextlib.redirect_stdout(io.StringIO()):
    env['_iq_brain'].sound_off=lambda:None
    env['_iq_env']['_rho_tone_cancel']=False
    command(90, '1 0 0 0')
    command(91, '13 0 0 0')
    assert env['_iq_env']['_rho_tone_cancel'] is True
    assert env['_iq_armed'] is True
print('Brain sound cancellation preserves arming.')
