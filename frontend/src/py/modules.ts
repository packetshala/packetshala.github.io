// Python modules that belong to PacketShala. They talk to the simulated network through "_host".
export const HOST_JS = `var $builtinmodule=function(){var m={};
m.ask=new Sk.builtin.func(function(n,a){return Sk.misceval.promiseToSuspension(Sk.$host(Sk.ffi.remapToJs(n),Sk.ffi.remapToJs(a)).then(function(r){return new Sk.builtin.str(r)}))});
m.pin=new Sk.builtin.func(function(p,w){var x=Sk.$pins[Sk.ffi.remapToJs(p)];return Sk.ffi.remapToPy(x?x[Sk.ffi.remapToJs(w)]:0)});
m.tell=new Sk.builtin.func(function(n,a){Sk.$tell(Sk.ffi.remapToJs(n),Sk.ffi.remapToJs(a));return Sk.builtin.none.none$});
m.now=new Sk.builtin.func(function(){return new Sk.builtin.float_(Sk.$now())});
m.parse=new Sk.builtin.func(function(s){try{return Sk.ffi.remapToPy(JSON.parse(Sk.ffi.remapToJs(s)))}catch(e){return Sk.builtin.NotImplemented.NotImplemented$}});
return m}`;

const PY: Record<string, string> = {
  time: `import _host
_watch = []
def _look():
    for w in _watch:
        w()
def sleep(s):
    ms = int(s * 1000)
    if ms < 0:
        raise ValueError("sleep length must be non-negative")
    while _watch and ms > 1000:
        _host.ask("sleep", "1000")
        ms -= 1000
        _look()
    _host.ask("sleep", str(ms))
    _look()
def time():
    return _host.now()
def monotonic():
    return _host.now()
def ctime(t=None):
    return _host.ask("ctime", "" if t is None else str(t))
def strftime(f, t=None):
    return _host.ask("strftime", f)
def localtime(t=None):
    return None
`,
  json: `import _host
class JSONDecodeError(ValueError):
    pass
def loads(s, **kw):
    r = _host.parse(s)
    if r is NotImplemented:
        raise JSONDecodeError("Expecting value: this text is not JSON")
    return r
def load(f, **kw):
    return loads(f.read())
_ESC = {'"': '\\\\"', "\\\\": "\\\\\\\\", "\\n": "\\\\n", "\\r": "\\\\r", "\\t": "\\\\t"}
def _str(s):
    return '"' + "".join([_ESC.get(c, c) for c in s]) + '"'
def _dump(o, indent, sort, default, pad):
    if o is None:
        return "null"
    if o is True:
        return "true"
    if o is False:
        return "false"
    if isinstance(o, str):
        return _str(o)
    if isinstance(o, (int, float)):
        return str(o)
    nl = "" if indent is None else "\\n" + " " * (pad + indent)
    end = "" if indent is None else "\\n" + " " * pad
    sep = ", " if indent is None else ","
    more = 0 if indent is None else pad + indent
    if isinstance(o, dict):
        if not o:
            return "{}"
        keys = sorted(o.keys()) if sort else list(o.keys())
        return "{" + sep.join([nl + _str(k if isinstance(k, str) else _dump(k, None, False, None, 0)) + ": " + _dump(o[k], indent, sort, default, more) for k in keys]) + end + "}"
    if isinstance(o, (list, tuple)):
        if not o:
            return "[]"
        return "[" + sep.join([nl + _dump(x, indent, sort, default, more) for x in o]) + end + "]"
    if default:
        return _dump(default(o), indent, sort, default, pad)
    raise TypeError("Object of type " + type(o).__name__ + " is not JSON serializable")
def dumps(o, indent=None, sort_keys=False, default=None, separators=None, ensure_ascii=True):
    return _dump(o, indent, sort_keys, default, 0)
`,
  gpio: `import _host, time, json
IN = INPUT = 0
OUT = OUTPUT = 1
LOW = 0
HIGH = 1
A0 = "A0"
A1 = "A1"
A2 = "A2"
A3 = "A3"
_cb = {}
_last = {}
def _name(p):
    n = p if isinstance(p, str) else "D" + str(p)
    if n not in ("D0", "D1", "D2", "D3", "D4", "D5", "A0", "A1", "A2", "A3"):
        raise ValueError("this board has the pins 0 to 5 and A0 to A3, not " + str(p))
    return n
def pinMode(pin, mode):
    _host.tell("mode", json.dumps([_name(pin), mode]))
def digitalWrite(pin, value):
    _host.tell("write", json.dumps([_name(pin), "digital", 1 if value else 0]))
def analogWrite(pin, value):
    _host.tell("write", json.dumps([_name(pin), "analog", value]))
def customWrite(pin, value):
    _host.tell("write", json.dumps([_name(pin), "custom", str(value)]))
def digitalRead(pin):
    return HIGH if _host.pin(_name(pin), "d") else LOW
def analogRead(pin):
    return _host.pin(_name(pin), "a")
def customRead(pin):
    return _host.pin(_name(pin), "c")
def delay(ms):
    time.sleep(ms / 1000.0)
def add_event_detect(pin, callback):
    n = _name(pin)
    _last[n] = _host.pin(n, "c")
    _cb[n] = callback
    if _look not in time._watch:
        time._watch.append(_look)
def remove_event_detect(pin):
    _cb.pop(_name(pin), None)
def _look():
    for n in list(_cb.keys()):
        v = _host.pin(n, "c")
        if v != _last[n]:
            _last[n] = v
            _cb[n]()
def map(value, a, b, c, d):
    return (value - a) * (d - c) / (b - a) + c
`,
  requests: `import _host, json as _json
class RequestException(IOError):
    pass
class ConnectionError(RequestException):
    pass
class HTTPError(RequestException):
    pass
class Timeout(RequestException):
    pass
class exceptions:
    RequestException = RequestException
    ConnectionError = ConnectionError
    HTTPError = HTTPError
    Timeout = Timeout
class _Codes:
    ok = 200
    created = 201
    unauthorized = 401
    not_found = 404
codes = _Codes()
class Response(object):
    def __init__(self, d, url):
        self.status_code = d["status"]
        self.reason = d["reason"]
        self.text = d["text"]
        self.content = d["text"]
        self.headers = d["headers"]
        self.url = url
        self.ok = self.status_code < 400
    def json(self, **kw):
        try:
            return _json.loads(self.text)
        except Exception:
            raise ValueError("Expecting value: the answer is not JSON")
    def raise_for_status(self):
        if self.status_code >= 400:
            raise HTTPError(str(self.status_code) + " Error: " + self.reason + " for url: " + self.url)
    def __repr__(self):
        return "<Response [" + str(self.status_code) + "]>"
def _quote(s):
    out = ""
    for c in str(s):
        out += c if c.isalnum() or c in "-_.~" else "%" + ("0" + hex(ord(c))[2:].upper())[-2:]
    return out
def request(method, url, params=None, data=None, json=None, headers=None, auth=None, timeout=None, verify=True, allow_redirects=True):
    h = {}
    for k in (headers or {}):
        h[k] = str(headers[k])
    if params:
        url += ("&" if "?" in url else "?") + "&".join([_quote(k) + "=" + _quote(params[k]) for k in params])
    body = data
    if json is not None:
        body = _json.dumps(json)
        h["Content-Type"] = "application/json"
    elif isinstance(data, dict):
        body = "&".join([_quote(k) + "=" + _quote(data[k]) for k in data])
        h["Content-Type"] = "application/x-www-form-urlencoded"
    if auth:
        h["Authorization"] = "Basic " + str(auth[0]) + ":" + str(auth[1])
    d = _json.loads(_host.ask("http", _json.dumps({"method": method.upper(), "url": url, "headers": h, "body": body})))
    if "error" in d:
        raise ConnectionError(d["error"])
    return Response(d, url)
def get(url, **kw):
    return request("GET", url, **kw)
def post(url, **kw):
    return request("POST", url, **kw)
def put(url, **kw):
    return request("PUT", url, **kw)
def patch(url, **kw):
    return request("PATCH", url, **kw)
def delete(url, **kw):
    return request("DELETE", url, **kw)
`,
  netmiko: `import _host, json as _json
class NetmikoBaseException(Exception):
    pass
class NetmikoTimeoutException(NetmikoBaseException):
    pass
class NetmikoAuthenticationException(NetmikoBaseException):
    pass
NetMikoTimeoutException = NetmikoTimeoutException
NetMikoAuthenticationException = NetmikoAuthenticationException
def _ask(name, arg):
    d = _json.loads(_host.ask(name, _json.dumps(arg)))
    if "error" in d:
        e = d.get("kind")
        raise (NetmikoTimeoutException if e == "timeout" else NetmikoAuthenticationException if e == "auth" else ValueError)(d["error"])
    return d
class BaseConnection(object):
    def __init__(self, device_type="", host="", ip="", username="", password="", secret="", port=22, **kw):
        if device_type not in ("cisco_ios", "cisco_xe", "cisco_ios_telnet"):
            raise ValueError("Unsupported device_type: PacketShala knows cisco_ios and cisco_xe")
        self.host = host or ip
        self.secret = secret
        self._id = _ask("ssh", {"do": "open", "host": self.host, "user": username, "pw": password})["id"]
    def _line(self, cmd):
        return _ask("ssh", {"do": "cmd", "id": self._id, "line": cmd})
    def find_prompt(self):
        return self._line(None)["prompt"]
    def send_command(self, cmd, **kw):
        return self._line(cmd)["text"]
    def send_command_timing(self, cmd, **kw):
        return self._line(cmd)["text"]
    def enable(self):
        _ask("ssh", {"do": "enable", "id": self._id, "secret": self.secret})
    def check_enable_mode(self):
        return self.find_prompt().endswith("#")
    def config_mode(self):
        return self._line("configure terminal")["text"]
    def exit_config_mode(self):
        return self._line("end")["text"]
    def send_config_set(self, commands, **kw):
        if isinstance(commands, str):
            commands = commands.split("\\n")
        out = ""
        for c in ["configure terminal"] + list(commands) + ["end"]:
            before = self.find_prompt()
            t = self._line(c)["text"]
            out += before + c + "\\n" + (t + "\\n" if t else "")
        return out
    def save_config(self):
        return self._line("write memory")["text"]
    def disconnect(self):
        _ask("ssh", {"do": "close", "id": self._id})
    def __enter__(self):
        return self
    def __exit__(self, a, b, c):
        self.disconnect()
def ConnectHandler(**kw):
    return BaseConnection(**kw)
`,
};
export const MODULES: Record<string, string> = Object.fromEntries([...Object.entries(PY).map(([k, v]) => [k === 'json' ? 'src/lib/json/__init__.py' : `src/lib/${k}.py`, v]), ['src/lib/_host.js', HOST_JS]]);
