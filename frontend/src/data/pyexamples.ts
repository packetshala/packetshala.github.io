// Example programs of the Python editor. The tests run every one of them.
export interface PyExample {
  name: string;
  title: string;
  board?: boolean;
  net?: boolean;
  code: string;
}
export const EXAMPLES: PyExample[] = [
  { name: 'blink.py', title: 'LED on D0 blinks', board: true, code: `from gpio import *\nfrom time import *\n\npinMode(0, OUT)\nwhile True:\n    digitalWrite(0, HIGH)\n    sleep(1)\n    digitalWrite(0, LOW)\n    sleep(1)\n` },
  { name: 'button.py', title: 'Button on D1 switches a lamp on D0', board: true, code: `from gpio import *\nfrom time import *\n\npinMode(0, OUT)\npinMode(1, IN)\non = False\n\ndef pressed():\n    global on\n    if digitalRead(1) == HIGH:\n        on = not on\n        digitalWrite(0, HIGH if on else LOW)\n        print("lamp", "on" if on else "off")\n\nadd_event_detect(1, pressed)\nwhile True:\n    sleep(1)\n` },
  { name: 'thermostat.py', title: 'Temperature on A0, fan on D0, LCD on D2', board: true, code: `# The sensor gives 0 to 1023 for -20 to 60 degrees\nfrom gpio import *\nfrom time import *\n\npinMode(0, OUT)\npinMode(2, OUT)\nwhile True:\n    temp = map(analogRead(A0), 0, 1023, -20, 60)\n    customWrite(2, "Temp: " + str(round(temp, 1)) + " C")\n    digitalWrite(0, HIGH if temp > 28 else LOW)\n    sleep(2)\n` },
  { name: 'alarm.py', title: 'Smoke on A0: siren on D0, window on D1', board: true, code: `from gpio import *\nfrom time import *\n\npinMode(0, OUT)\npinMode(1, OUT)\nwhile True:\n    fire = digitalRead(A0) == HIGH\n    digitalWrite(0, fire)\n    digitalWrite(1, fire)\n    if fire:\n        print("FIRE!", customRead(A0), "% smoke")\n    sleep(1)\n` },
  {
    name: 'show_version.py',
    title: 'netmiko: show commands of several routers',
    net: true,
    code: `# Every router needs SSH: a user with "privilege 15", "ip domain-name", RSA key, "login local"\nfrom netmiko import ConnectHandler\nfrom netmiko import NetmikoTimeoutException, NetmikoAuthenticationException\n\nrouters = ["192.168.1.1", "192.168.1.2"]\n\nfor ip in routers:\n    try:\n        with ConnectHandler(device_type="cisco_ios", host=ip, username="admin", password="cisco") as ssh:\n            print("=====", ssh.find_prompt(), ip)\n            print(ssh.send_command("show ip interface brief"))\n    except NetmikoTimeoutException:\n        print(ip, "does not answer")\n    except NetmikoAuthenticationException:\n        print(ip, "refuses the login")\n`,
  },
  {
    name: 'config_backup.py',
    title: 'netmiko: change a configuration and save it',
    net: true,
    code: `from netmiko import ConnectHandler\n\nrouter = {\n    "device_type": "cisco_ios",\n    "host": "192.168.1.1",\n    "username": "admin",\n    "password": "cisco",\n    "secret": "cisco",\n}\nssh = ConnectHandler(**router)\nssh.enable()\nprint(ssh.send_config_set([\n    "interface loopback 10",\n    "description made with Python",\n    "ip address 10.10.10.10 255.255.255.255",\n]))\nprint(ssh.save_config())\nprint(ssh.send_command("show ip interface brief"))\nssh.disconnect()\n`,
  },
  {
    name: 'interfaces.py',
    title: 'Parse a show command into JSON',
    net: true,
    code: `import json, re\nfrom netmiko import ConnectHandler\n\nwith ConnectHandler(device_type="cisco_ios", host="192.168.1.1", username="admin", password="cisco") as ssh:\n    text = ssh.send_command("show ip interface brief")\n\nports = []\nfor line in text.split("\\n")[1:]:\n    part = re.split(r"\\s+", line.strip())\n    if len(part) >= 6:\n        ports.append({"name": part[0], "ip": part[1], "up": part[-1] == "up"})\nprint(json.dumps(ports, indent=2))\nprint("down:", [p["name"] for p in ports if not p["up"]])\n`,
  },
  {
    name: 'controller.py',
    title: 'Controller: ticket, devices and health with the REST API',
    net: true,
    code: `import requests

base = "http://192.168.1.50/api/v1"
login = {"username": "admin", "password": "Cisco123"}

r = requests.post(base + "/ticket", json=login, verify=False)
r.raise_for_status()
ticket = r.json()["response"]["serviceTicket"]
headers = {"X-Auth-Token": ticket}

devices = requests.get(base + "/network-device", headers=headers).json()["response"]
for d in devices:
    print(d["hostname"], d["managementIpAddress"], d["reachabilityStatus"])

for h in requests.get(base + "/host", headers=headers).json()["response"]:
    print(h["hostName"], h["hostIp"], "on", h["connectedNetworkDeviceName"], h["connectedInterfaceName"])

health = requests.get(base + "/network-health", headers=headers).json()["response"]
print("health:", health["healthScore"], "%")
`,
  },
  { name: 'web_check.py', title: 'requests: is the web server alive?', net: true, code: `import requests\n\nfor url in ["http://192.168.1.10", "http://192.168.1.99"]:\n    try:\n        r = requests.get(url, timeout=5)\n        print(url, r.status_code, r.reason, len(r.text), "characters")\n    except requests.exceptions.ConnectionError as e:\n        print(url, "no connection:", e)\n` },
];
