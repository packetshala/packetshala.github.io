import { expect, it } from 'vitest';
import { runPython, type Pins } from '../run';

async function py(code: string, files: Record<string, string> = {}, pins: Pins = {}, call: (n: string, a: string) => string = () => '') {
  let out = '';
  const told: string[] = [];
  const err = await runPython('main.py', { 'main.py': code, ...files }, pins, { out: (t) => (out += t), call: async (n, a) => call(n, a), tell: (n, a) => told.push(`${n} ${a}`), input: async (p) => `<${p}>`, now: () => 1000 });
  return { out, err, told };
}
it('runs Python 3', async () => {
  const r = await py('d = {"a": [1, 2, 3]}\nfor i, x in enumerate(d["a"]):\n    print(f"{i}: {x * 2}")\nprint(7 // 2, 7 / 2)\nclass A:\n    def __init__(self, n):\n        self.n = n\nprint(A(5).n, input("name? "))');
  expect(r.err).toBeUndefined();
  expect(r.out).toBe('0: 2\n1: 4\n2: 6\n3 3.5\n5 <name? >\n');
});
it('errors have the line and the kind', async () => {
  expect((await py('x = 1\nprint(y)')).err).toMatch(/line 2[\s\S]*NameError: name 'y' is not defined/);
  expect((await py('if True\n  pass')).err).toMatch(/SyntaxError/);
  expect((await py('import sys\nprint(1)\nsys.exit()\nprint(2)')).out).toBe('1\n');
});
it('own files can be imported, json, random and math work', async () => {
  const r = await py('import helper, json, math, random\nprint(helper.twice(4), json.loads(json.dumps({"a": [True, None, 1.5]})), math.floor(2.7), 0 <= random.random() < 1)', { 'helper.py': 'def twice(x):\n    return 2 * x\n' });
  expect(r.err).toBeUndefined();
  expect(r.out).toMatch(/^8 \{'a': \[True, None, 1.5\]\} 2 True/);
});
it('gpio and time talk to the board', async () => {
  const calls: string[] = [];
  const pins: Pins = { D1: { d: 1, a: 1023, c: 'True' }, A0: { d: 1, a: 512, c: '20' } };
  const r = await py('from gpio import *\nfrom time import *\npinMode(0, OUT)\nif digitalRead(1) == HIGH:\n    digitalWrite(0, HIGH)\nsleep(2)\ncustomWrite(0, "2")\nprint(analogRead(A0), customRead(A0))\ndelay(500)\ndigitalRead(9)', {}, pins, (n, a) => (calls.push(`${n} ${a}`), ''));
  expect(r.told).toEqual(['mode ["D0", 1]', 'write ["D0", "digital", 1]', 'write ["D0", "custom", "2"]']);
  expect(calls).toEqual(['sleep 2000', 'sleep 500']);
  expect(r.out).toBe('512 20\n');
  expect(r.err).toMatch(/ValueError: this board has the pins/);
});
it('events: the callback runs when the pin has changed', async () => {
  const pins: Pins = { D0: { d: 0, a: 0, c: 'false' } };
  let n = 0;
  const r = await py('from gpio import *\nfrom time import *\ndef hit():\n    print("hit", digitalRead(0))\nadd_event_detect(0, hit)\nsleep(3)', {}, pins, () => {
    if (++n === 2) pins.D0 = { d: 1, a: 1, c: 'true' };
    return '';
  });
  expect(r.out).toBe('hit 1\n');
});
it('requests and netmiko', async () => {
  const r = await py(
    'import requests\nr = requests.get("http://10.0.0.1/api", headers={"X": 1}, params={"a": "b c"}, verify=False)\nprint(r, r.status_code, r.json()["x"])\ntry:\n    requests.get("http://bad")\nexcept requests.exceptions.ConnectionError as e:\n    print("no:", e)\nfrom netmiko import ConnectHandler\nr1 = {"device_type": "cisco_ios", "host": "10.0.0.1", "username": "a", "password": "b"}\nwith ConnectHandler(**r1) as c:\n    print(c.send_command("show clock"))\n    print(c.send_config_set(["interface g0/0", "no shutdown"]))',
    {},
    {},
    (n, a) => {
      const q = JSON.parse(a);
      if (n === 'http') return JSON.stringify(q.url.includes('bad') ? { error: 'no route' } : { status: 200, reason: 'OK', text: JSON.stringify({ x: q.url }), headers: {} });
      return JSON.stringify(q.do === 'open' ? { id: 1 } : { text: q.line && q.line.startsWith('show') ? '12:00' : '', prompt: 'R1#' });
    },
  );
  expect(r.err).toBeUndefined();
  expect(r.out).toBe('<Response [200]> 200 http://10.0.0.1/api?a=b%20c\nno: no route\n12:00\nR1#configure terminal\nR1#interface g0/0\nR1#no shutdown\nR1#end\n\n');
});
it('an endless loop lets the others work', async () => {
  let n = 0;
  const t = setInterval(() => n++, 20);
  const r = await py('from time import time\ni = 0\nwhile i < 300000:\n    i += 1\nprint("done")');
  clearInterval(t);
  expect(r.out).toBe('done\n');
  expect(n).toBeGreaterThan(0);
});
