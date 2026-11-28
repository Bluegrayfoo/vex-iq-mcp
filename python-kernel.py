# Resident VEX IQ MicroPython bridge. Installed once; snippets use stdin RPC.
import vex as _iq_vex
from vex import *
import sys as _iq_sys
import math as _iq_math
import ujson as _iq_json
import ubinascii as _iq_b64

_iq_config = __IQ_CONFIG__
_iq_config_id = '__IQ_CONFIG_ID__'
_iq_brain = Brain()
_iq_imu = Inertial()
_iq_devices = {}
_iq_errors = {}
_iq_motor_end = {}
_iq_pump_end = {}
_iq_armed = False
_iq_last_beat = 0
_iq_calibrated = False
_iq_calibrating = False
_iq_had_code = False
_iq_job = {'id': '', 'status': 'idle'}
_iq_buffer = []
_iq_worker = None
_iq_turn = {'id': 0, 'status': 'idle', 'error_deg': 0, 'reason': ''}
_iq_drive = []
_iq_button = None
_iq_stop_supported = hasattr(_iq_brain, 'program_stop')
try:
    _iq_exec_fn = exec
    _iq_eval_fn = eval
    _iq_exec_supported = True
except NameError:
    _iq_exec_supported = False
for _iq_name in ('button_check', 'buttonCheck', 'button'):
    if hasattr(_iq_brain, _iq_name):
        _iq_button = getattr(_iq_brain, _iq_name)
        break

def _iq_now():
    return _iq_brain.timer.time(MSEC)

def _iq_emit(value):
    print('\x1eIQMCP ' + _iq_json.dumps(value))

def _iq_event():
    print('\x1eIQLIVEPY ' + _iq_json.dumps(_iq_job))

def _iq_reply(number, ok=True, **extra):
    value = {'id': number, 'ok': ok, 'armed': _iq_armed}
    value.update(extra)
    _iq_emit(value)

_iq_classes = {'motor': 'Motor', 'pneumatic': 'Pneumatic', 'distance': 'Distance', 'optical': 'Optical', 'bumper': 'Bumper', 'touchled': 'Touchled', 'sonar': 'Sonar', 'color': 'ColorSensor', 'gyro': 'Gyro'}
for _iq_index in range(len(_iq_config)):
    _iq_kind = _iq_config[_iq_index]
    if _iq_kind != 'none':
        try:
            _iq_devices[_iq_index + 1] = getattr(_iq_vex, _iq_classes[_iq_kind])(getattr(Ports, 'PORT' + str(_iq_index + 1)))
        except Exception as _iq_error:
            _iq_errors[_iq_index + 1] = str(_iq_error)

# All public VEX Python APIs are available to user snippets; these globals persist.
_iq_env = {'__name__': '__main__'}
for _iq_name in dir(_iq_vex):
    if not _iq_name.startswith('_'):
        _iq_env[_iq_name] = getattr(_iq_vex, _iq_name)
_iq_env.update({'brain': _iq_brain, 'brain_inertial': _iq_imu, 'devices': _iq_devices})

def _iq_stop_drive():
    for port in _iq_drive:
        _iq_devices[abs(port)].stop(BRAKE)
        _iq_motor_end.pop(abs(port), None)

def _iq_halt():
    global _iq_armed
    _iq_armed = False
    if _iq_turn['status'] == 'running':
        _iq_turn.update({'status': 'cancelled', 'reason': 'stopped'})
    for port, device in _iq_devices.items():
        try:
            if _iq_config[port - 1] == 'motor': device.stop(BRAKE)
            if _iq_config[port - 1] == 'pneumatic': device.pump_off()
        except Exception:
            pass
    _iq_motor_end.clear()
    _iq_pump_end.clear()

def _iq_end_program():
    # End the whole project, including user-created child threads.
    _iq_halt()
    _iq_brain.program_stop()

def _iq_spin(port, speed, duration=-1):
    if _iq_config[port - 1] != 'motor': raise ValueError('Port is not a motor')
    device = _iq_devices[port]
    if not device.installed(): raise ValueError('Motor is disconnected')
    if speed == 0:
        device.stop(BRAKE)
        _iq_motor_end.pop(port, None)
    else:
        device.spin(FORWARD, speed, PERCENT)
        _iq_motor_end[port] = _iq_now() + duration if duration > 0 else -1

def _iq_snapshot(number):
    sensors = []
    for port in range(1, len(_iq_config) + 1):
        kind = _iq_config[port - 1]
        if kind == 'none': continue
        item = {'port': port, 'type': kind, 'installed': False}
        try:
            device = _iq_devices[port]
            item['installed'] = bool(device.installed())
            if kind == 'motor': item.update({'position_deg': device.position(DEGREES), 'velocity_pct': device.velocity(PERCENT)})
            elif kind == 'distance': item['distance_mm'] = device.object_distance(MM)
            elif kind == 'sonar': item['distance_mm'] = device.distance(MM)
            elif kind == 'optical': item.update({'hue_deg': device.hue(), 'brightness_pct': device.brightness()})
            elif kind in ('bumper', 'touchled'): item['pressed'] = bool(device.pressing())
            elif kind == 'color': item['hue_deg'] = device.hue()
            elif kind == 'gyro': item['rotation_deg'] = device.rotation(DEGREES)
            elif kind == 'pneumatic': item['pump_requested'] = port in _iq_pump_end
        except Exception as error:
            item['error'] = _iq_errors.get(port, str(error))
        sensors.append(item)
    _iq_reply(number, configId=_iq_config_id, runtime='python', battery_pct=_iq_brain.battery.capacity(), battery_volts=_iq_brain.battery.voltage(), heading_deg=_iq_imu.heading(), sensors=sensors, inertial={'installed': _iq_imu.installed(), 'calibrated': _iq_calibrated, 'calibrating': _iq_calibrating or _iq_imu.is_calibrating(), 'rotation_deg': _iq_imu.rotation(), 'turn': _iq_turn}, python_job=_iq_job, python_capabilities={'exec': _iq_exec_supported, 'program_stop': _iq_stop_supported, 'check_button': _iq_button is not None})

def _iq_calibrate():
    global _iq_calibrated, _iq_calibrating
    try:
        _iq_imu.calibrate()
        while _iq_imu.is_calibrating(): wait(20, MSEC)
        _iq_calibrated = True
    finally:
        _iq_calibrating = False

def _iq_start_code(job_id, payload, number):
    global _iq_job, _iq_worker, _iq_had_code
    if not _iq_exec_supported: raise ValueError('The installed VEX Python VM does not expose exec/eval; update its Python support.')
    if not _iq_stop_supported: raise ValueError('The installed VEX Python VM does not expose brain.program_stop; update its Python support.')
    if _iq_job['status'] == 'running': raise ValueError('A snippet is already running')
    code = _iq_json.loads(_iq_b64.a2b_base64(payload).decode('utf-8'))
    _iq_job = {'id': job_id, 'status': 'running'}
    _iq_had_code = True
    def run():
        try:
            if code.get('mode', 'exec') == 'eval':
                value = eval(code['code'], _iq_env, _iq_env)
                _iq_job['result'] = repr(value)[:4096]
            else:
                exec(code['code'], _iq_env, _iq_env)
            _iq_job['status'] = 'completed'
            _iq_event()
        except BaseException as error:
            _iq_job.update({'status': 'failed', 'error': (str(error) or 'Python VM execution failed, possibly due to insufficient memory')[:512]})
            _iq_halt()
            _iq_event()
            wait(50, MSEC)
            _iq_end_program()
    _iq_reply(number)
    try:
        _iq_worker = Thread(run)
    except BaseException as error:
        _iq_job.update({'status': 'failed', 'error': str(error) or 'Could not start the Python thread'})
        _iq_halt()
        _iq_event()
        wait(50, MSEC)
        _iq_end_program()

def _iq_start_turn(number, mode, angle, maximum, fields):
    global _iq_turn, _iq_drive
    if not _iq_calibrated or _iq_calibrating or _iq_imu.is_calibrating(): raise ValueError('Calibrate the inertial first')
    if _iq_turn['status'] == 'running': raise ValueError('A turn is already running')
    timeout, tolerance, left, right = [int(value) for value in fields[:4]]
    ports = [int(value) for value in fields[4:]]
    if left < 1 or right < 1 or left + right != len(ports) or len(ports) > 12: raise ValueError('Invalid drivetrain')
    seen = []
    for port in ports:
        if abs(port) in seen: raise ValueError('Duplicate drivetrain motor')
        seen.append(abs(port))
        if not 1 <= abs(port) <= 12 or _iq_config[abs(port) - 1] != 'motor' or not _iq_devices[abs(port)].installed(): raise ValueError('Drive motor unavailable')
    _iq_stop_drive()
    _iq_drive = ports
    rotation = _iq_imu.rotation()
    delta = angle / 100.0
    if mode == 1: delta = (delta - _iq_imu.heading() + 180) % 360 - 180
    _iq_turn = {'id': number, 'status': 'running', 'target_rotation_deg': rotation + delta, 'error_deg': delta, 'reason': '', 'maximum': maximum, 'tolerance': tolerance / 100.0, 'deadline': _iq_now() + timeout, 'settled': -1, 'best': abs(delta), 'progress': _iq_now(), 'left': left}

def _iq_watchdog_tick():
    now = _iq_now()
    if _iq_armed and (now - _iq_last_beat > 1200 or (_iq_button is not None and _iq_button.pressing())):
        _iq_halt()
        if _iq_had_code: _iq_end_program()
    for port in list(_iq_motor_end):
        if _iq_motor_end[port] > 0 and now >= _iq_motor_end[port]: _iq_spin(port, 0)
    for port in list(_iq_pump_end):
        if _iq_pump_end[port] > 0 and now >= _iq_pump_end[port]:
            _iq_devices[port].pump_off()
            _iq_pump_end.pop(port, None)
    turn = _iq_turn
    if turn['status'] != 'running': return
    error = turn['target_rotation_deg'] - _iq_imu.rotation()
    turn['error_deg'] = error
    reason = ''
    if not _iq_imu.installed() or _iq_imu.is_calibrating() or not _iq_math.isfinite(error): reason = 'inertial_unavailable'
    for port in _iq_drive:
        if not _iq_devices[abs(port)].installed(): reason = 'drive_motor_unavailable'
    if not reason and abs(error) <= turn['tolerance']:
        _iq_stop_drive()
        if turn['settled'] < 0: turn['settled'] = now
        if now - turn['settled'] >= 150: turn['status'] = 'completed'
        return
    turn['settled'] = -1
    if now >= turn['deadline']: reason = 'timeout'
    if abs(error) < turn['best'] - 0.2:
        turn['best'], turn['progress'] = abs(error), now
    if now - turn['progress'] >= 1500: reason = 'no_turning_progress'
    if reason:
        turn.update({'status': 'failed', 'reason': reason})
        _iq_halt()
        if _iq_had_code: _iq_end_program()
        return
    power = min(turn['maximum'], max(8, abs(error) * 0.8)) * (1 if error > 0 else -1)
    for index in range(len(_iq_drive)):
        port = _iq_drive[index]
        value = power if index < turn['left'] else -power
        _iq_spin(abs(port), -value if port < 0 else value)

def _iq_watchdog():
    while True:
        try: _iq_watchdog_tick()
        except Exception as error:
            _iq_halt()
            print('Python watchdog fault: ' + str(error))
            if _iq_had_code: _iq_end_program()
        wait(20, MSEC)

def _iq_handle(line):
    global _iq_armed, _iq_last_beat, _iq_calibrating, _iq_calibrated, _iq_buffer
    parts = line.strip().split(' ', 5)
    if len(parts) < 5: return
    number, op, port, a, b = [int(value) for value in parts[:5]]
    rest = parts[5] if len(parts) > 5 else ''
    if op == 0:
        if _iq_armed: _iq_last_beat = _iq_now()
        return
    if op == 3:
        _iq_snapshot(number)
        return
    if op == 2:
        _iq_halt()
        _iq_reply(number, runtime_stopped=_iq_had_code)
        if _iq_had_code:
            wait(50, MSEC)
            _iq_end_program()
        return
    if op == 1:
        if _iq_calibrating or _iq_imu.is_calibrating(): raise ValueError('Inertial is calibrating')
        _iq_armed = True
        _iq_last_beat = _iq_now()
    elif op == 11:
        _iq_halt()
        _iq_calibrated, _iq_calibrating = False, True
        Thread(_iq_calibrate)
    else:
        if not _iq_armed: raise ValueError('Control is disarmed')
        if op == 4:
            if not -100 <= a <= 100 or b < -1: raise ValueError('Invalid motor command')
            if _iq_turn['status'] == 'running': raise ValueError('Turn is running')
            _iq_spin(port, a, b)
        elif op == 9:
            values = [int(value) for value in rest.split()]
            if len(values) != a * 2 or not 2 <= a <= 12: raise ValueError('Invalid motor group')
            if _iq_turn['status'] == 'running': raise ValueError('Turn is running')
            ports = values[0::2]
            seen = []
            for motor in ports:
                if motor in seen: raise ValueError('Duplicate motor')
                seen.append(motor)
            for index in range(len(ports)):
                motor = ports[index]
                if not 1 <= motor <= 12 or _iq_config[motor - 1] != 'motor' or not -100 <= values[index * 2 + 1] <= 100 or not _iq_devices[motor].installed(): raise ValueError('Motor group unavailable')
            for index in range(len(ports)): _iq_spin(ports[index], values[index * 2 + 1], port)
        elif op == 5:
            if _iq_config[port - 1] != 'pneumatic': raise ValueError('Port is not pneumatic')
            cylinder = CYLINDER1 if a == 1 else CYLINDER2
            (_iq_devices[port].extend if b else _iq_devices[port].retract)(cylinder)
        elif op == 6:
            if _iq_config[port - 1] != 'pneumatic': raise ValueError('Port is not pneumatic')
            if a == 0:
                _iq_devices[port].pump_off()
                _iq_pump_end.pop(port, None)
            else:
                _iq_devices[port].pump_on()
                _iq_pump_end[port] = _iq_now() + a if a > 0 else -1
        elif op == 7:
            _iq_brain.screen.clear_screen()
            _iq_brain.screen.set_cursor(1, 1)
            _iq_brain.screen.print(rest)
        elif op == 8: _iq_brain.play_sound(SoundType.SIREN)
        elif op == 10: _iq_start_turn(number, port, a, b, rest.split())
        elif op == 20:
            if _iq_job['status'] == 'running': raise ValueError('A snippet is running')
            _iq_buffer = []
        elif op == 21: _iq_buffer.append(rest)
        elif op == 22:
            payload = ''.join(_iq_buffer)
            _iq_buffer = []
            _iq_start_code(rest, payload, number)
            return
        elif op == 24:
            job_id, payload = rest.split(' ', 1)
            _iq_start_code(job_id, payload, number)
            return
        else: raise ValueError('Unknown Python bridge operation')
    _iq_reply(number)

def _iq_main():
    _iq_halt()
    Thread(_iq_watchdog)
    print('IQ Python resident bridge ready')
    while True:
        line = _iq_sys.stdin.readline()
        if not line:
            wait(20, MSEC)
            continue
        try: _iq_handle(line)
        except Exception as error:
            try: _iq_reply(int(line.split(' ', 1)[0]), False, error=str(error))
            except Exception: print('Python bridge error: ' + str(error))

if __name__ == '__main__':
    _iq_main()
