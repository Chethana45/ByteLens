import sys, json, traceback, os

source_path = sys.argv[1]
input_text = sys.stdin.read()
with open(source_path, 'r', encoding='utf-8') as f:
    source = f.read()
lines = source.splitlines()
events = []
step = 0
last_locals = {}

def safe_value(value, depth=0):
    if depth > 2:
        return repr(value)[:120]
    if value is None or isinstance(value, (bool, int, float, str)):
        return value if not isinstance(value, str) or len(value) < 300 else value[:297] + '...'
    if isinstance(value, (list, tuple)):
        return [safe_value(x, depth + 1) for x in value[:30]]
    if isinstance(value, dict):
        return {str(k): safe_value(v, depth + 1) for k, v in list(value.items())[:30]}
    return {'type': type(value).__name__, 'repr': repr(value)[:160], 'id': hex(id(value))}

def snapshot(frame):
    result = {}
    for key, value in frame.f_locals.items():
        if key.startswith('__') or key in ('sys', 'traceback'):
            continue
        result[key] = safe_value(value)
    return result

def tracer(frame, event, arg):
    global step, last_locals
    if frame.f_code.co_filename != source_path:
        return tracer
    if event not in ('line', 'call', 'return', 'exception'):
        return tracer
    step += 1
    current = snapshot(frame)
    line = frame.f_lineno
    name = frame.f_code.co_name
    if event == 'line':
        changed = {}
        for key in set(last_locals) | set(current):
            old = last_locals.get(key, None)
            new = current.get(key, None)
            if old != new:
                changed[key] = {'oldValue': old, 'newValue': new}
        events.append({'step': step, 'event': 'line', 'line': line, 'function': name,
                       'variables': current, 'changes': changed,
                       'source': lines[line-1].strip() if 0 < line <= len(lines) else ''})
        last_locals = current
    elif event == 'call':
        events.append({'step': step, 'event': 'function_call', 'line': line, 'function': name,
                       'variables': current, 'changes': {}, 'source': ''})
        last_locals = current
    elif event == 'return':
        events.append({'step': step, 'event': 'function_return', 'line': line, 'function': name,
                       'returnValue': safe_value(arg), 'variables': current, 'changes': {}, 'source': ''})
    elif event == 'exception':
        exc_type, exc, _ = arg
        events.append({'step': step, 'event': 'exception', 'line': line, 'function': name,
                       'error': str(exc), 'errorType': exc_type.__name__, 'variables': current,
                       'changes': {}, 'source': ''})
    return tracer

stdout_capture = None
try:
    import io, contextlib
    stdin_original = sys.stdin
    sys.stdin = io.StringIO(input_text)
    stdout_capture = io.StringIO()
    sys.settrace(tracer)
    with contextlib.redirect_stdout(stdout_capture):
        exec(compile(source, source_path, 'exec'), {'__name__': '__main__'})
    sys.settrace(None)
    output = stdout_capture.getvalue()
    result = {'ok': True, 'output': output, 'events': events, 'language': 'python',
              'pipeline': ['Source received', 'Python bytecode compilation', 'Runtime execution', 'Trace captured']}
except BaseException as exc:
    sys.settrace(None)
    output = stdout_capture.getvalue() if stdout_capture else ''
    result = {'ok': False, 'output': output, 'error': str(exc), 'errorType': type(exc).__name__,
              'traceback': traceback.format_exc(), 'events': events, 'language': 'python',
              'pipeline': ['Source received', 'Python bytecode compilation', 'Runtime execution failed']}
finally:
    try: sys.stdin = stdin_original
    except: pass
print(json.dumps(result))
