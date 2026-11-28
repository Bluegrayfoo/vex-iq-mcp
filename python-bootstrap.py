# Tiny startup program: compile resident functions separately to reduce peak RAM.
import sys as _boot_sys
import ujson as _boot_json
import ubinascii as _boot_b64
import gc as _boot_gc

def _boot():
    chunks = []
    while True:
        line = _boot_sys.stdin.readline()
        if not line: continue
        fields = line.strip().split(' ', 5)
        if len(fields) < 5: continue
        number, operation, mode = int(fields[0]), int(fields[1]), int(fields[2])
        reply = {'id': number, 'ok': True, 'armed': False, 'loader': 1}
        try:
            if operation == 26:
                _boot_gc.collect()
                if hasattr(_boot_gc, 'mem_free'): reply['memory_free'] = _boot_gc.mem_free()
            elif operation == 27:
                if mode == 0: chunks = []
                elif mode == 1: chunks.append(fields[5])
                elif mode == 2:
                    text = _boot_b64.a2b_base64(''.join(chunks)).decode('utf-8')
                    chunks = []
                    _boot_gc.collect()
                    exec(text, globals(), globals())
                    text = None
                    _boot_gc.collect()
            elif operation == 28:
                if '_iq_main' not in globals(): raise ValueError('Resident bridge not loaded')
            else: raise ValueError('Install or resume the Python bridge from the app')
        except Exception as error:
            chunks = []
            _boot_gc.collect()
            reply.update({'ok': False, 'error': str(error) or 'Not enough Python memory'})
        print('\x1eIQMCP ' + _boot_json.dumps(reply))
        if operation == 28 and reply['ok']: return
_boot()
del _boot
_boot_gc.collect()
_iq_main()
