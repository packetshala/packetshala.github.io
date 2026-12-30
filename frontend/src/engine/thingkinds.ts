// The catalogue of smart things: no other module of the engine is needed here, so devices.ts can use it.
import type { Device, Env, IotServer, ThingVal } from './types';

export type EnvKey = keyof Omit<Env, 't' | 'out'>;
export const ENV: { id: EnvKey; label: string; unit: string; min: number; max: number }[] = [
  { id: 'temp', label: 'Temperature', unit: '°C', min: -20, max: 60 },
  { id: 'humidity', label: 'Humidity', unit: '%', min: 0, max: 100 },
  { id: 'light', label: 'Daylight', unit: '%', min: 0, max: 100 },
  { id: 'smoke', label: 'Smoke', unit: '%', min: 0, max: 100 },
  { id: 'water', label: 'Water on the floor', unit: 'cm', min: 0, max: 30 },
];
export const newEnv = (t = 0): Env => ({ temp: 25, humidity: 50, light: 60, smoke: 0, water: 0, out: { temp: 25, humidity: 50 }, t });

export interface Prop {
  id: string;
  label: string;
  type: 'switch' | 'choice' | 'number' | 'text';
  options?: string[];
  min?: number;
  max?: number;
  unit?: string;
  read?: boolean; // measured by the thing, nobody can set it
}
export interface ThingKind {
  id: string;
  label: string;
  about: string;
  props: Prop[];
  start: Record<string, ThingVal>;
  /** what it measures */
  sense?: (e: Env, v: Record<string, ThingVal>) => Record<string, ThingVal>;
  /** what it does to the room in one second */
  effect?: (v: Record<string, ThingVal>, e: Env) => Partial<Record<EnvKey, number>>;
  opening?: (v: Record<string, ThingVal>) => boolean; // air from outside comes in
  part?: boolean; // a part for a board: no network, only a pin
  io: 'in' | 'out' | 'ain'; // for a board: does it read the thing (digital, analog), or drive it?
}
const on = (label = 'On'): Prop => ({ id: 'on', label, type: 'switch' });
const read = (id: string, label: string, unit: string): Prop => ({ id, label, type: 'number', unit, read: true });
export const step = (v: ThingVal | undefined, a: string[]) => Math.max(0, a.indexOf(String(v)));
export const FAN = ['Off', 'Low', 'High'];
export const LAMP = ['Off', 'Dim', 'On'];

export const THINGS: ThingKind[] = [
  { id: 'lamp', label: 'Smart lamp', about: 'Off, dim or on.', props: [{ id: 'level', label: 'Light', type: 'choice', options: LAMP }], start: { level: 'Off' }, io: 'out' },
  { id: 'fan', label: 'Ceiling fan', about: 'Off, low or high. Blows smoke away.', props: [{ id: 'speed', label: 'Speed', type: 'choice', options: FAN }], start: { speed: 'Off' }, effect: (v) => ({ smoke: -0.6 * step(v.speed, FAN), humidity: -0.01 * step(v.speed, FAN) }), io: 'out' },
  { id: 'ac', label: 'Air conditioner', about: 'Cools the room.', props: [on()], start: { on: false }, effect: (v, e) => (v.on && e.temp > 16 ? { temp: -0.05, humidity: -0.05 } : {}), io: 'out' },
  { id: 'heater', label: 'Heater', about: 'Warms the room.', props: [on()], start: { on: false }, effect: (v, e) => (v.on && e.temp < 32 ? { temp: 0.05 } : {}), io: 'out' },
  { id: 'humidifier', label: 'Humidifier', about: 'Makes the air more humid.', props: [on()], start: { on: false }, effect: (v, e) => (v.on && e.humidity < 80 ? { humidity: 0.2 } : {}), io: 'out' },
  { id: 'window', label: 'Smart window', about: 'Open: air from outside comes in and smoke goes out.', props: [on('Open')], start: { on: false }, opening: (v) => !!v.on, io: 'out' },
  { id: 'door', label: 'Smart door', about: 'Can be locked and opened. A locked door does not open.', props: [on('Open'), { id: 'lock', label: 'Locked', type: 'switch' }], start: { on: false, lock: false }, opening: (v) => !!v.on, io: 'out' },
  { id: 'garage', label: 'Garage door', about: 'Open or closed. Smoke of a car goes out when it is open.', props: [on('Open')], start: { on: false }, opening: (v) => !!v.on, io: 'out' },
  { id: 'motion', label: 'Motion detector', about: 'Notices when somebody walks by (press "Walk by").', props: [{ id: 'on', label: 'Motion', type: 'switch', read: true }], start: { on: false }, io: 'in' },
  { id: 'smoke', label: 'Smoke detector', about: 'Measures smoke. Alarm from 20 %.', props: [read('level', 'Smoke', '%'), { id: 'alarm', label: 'Alarm', type: 'switch', read: true }], start: { level: 0, alarm: false }, sense: (e) => ({ level: Math.round(e.smoke), alarm: e.smoke >= 20 }), io: 'ain' },
  { id: 'thermometer', label: 'Temperature sensor', about: 'Measures the temperature.', props: [read('temp', 'Temperature', '°C')], start: { temp: 25 }, sense: (e) => ({ temp: Math.round(e.temp * 10) / 10 }), io: 'ain' },
  { id: 'hygrometer', label: 'Humidity sensor', about: 'Measures the humidity.', props: [read('humidity', 'Humidity', '%')], start: { humidity: 50 }, sense: (e) => ({ humidity: Math.round(e.humidity) }), io: 'ain' },
  { id: 'lightsensor', label: 'Light sensor', about: 'Measures the light in the room: daylight and lamps.', props: [read('light', 'Light', '%')], start: { light: 60 }, io: 'ain' },
  { id: 'waterlevel', label: 'Water sensor', about: 'Measures water on the floor.', props: [read('level', 'Water', 'cm')], start: { level: 0 }, sense: (e) => ({ level: Math.round(e.water * 10) / 10 }), io: 'ain' },
  { id: 'sprinkler', label: 'Sprinkler', about: 'Puts fires out, and the floor under water.', props: [on()], start: { on: false }, effect: (v) => (v.on ? { smoke: -4, water: 0.1, humidity: 0.1 } : {}), io: 'out' },
  { id: 'siren', label: 'Siren', about: 'Loud alarm (a red light here, no sound).', props: [on()], start: { on: false }, io: 'out' },
  { id: 'webcam', label: 'Webcam', about: 'Shows a picture of the room while it is on.', props: [on()], start: { on: true }, io: 'out' },
  { id: 'coffee', label: 'Coffee maker', about: 'Coffee by phone.', props: [on('Making coffee')], start: { on: false }, io: 'out' },
  { id: 'fire', label: 'Fire', about: 'For tests: makes heat and smoke. A sprinkler puts it out.', props: [on('Burning')], start: { on: false }, effect: (v) => (v.on ? { smoke: 2, temp: 0.03 } : {}), io: 'out' },
  // parts for a board
  { id: 'led', label: 'LED', about: 'Lights when its pin is HIGH.', props: [on()], start: { on: false }, part: true, io: 'out' },
  { id: 'button', label: 'Push button', about: 'Gives HIGH while it is pressed.', props: [{ id: 'on', label: 'Pressed', type: 'switch', read: true }], start: { on: false }, part: true, io: 'in' },
  { id: 'dial', label: 'Potentiometer', about: 'A knob: gives 0 to 1023 on an analog pin.', props: [{ id: 'value', label: 'Value', type: 'number', min: 0, max: 1023 }], start: { value: 0 }, part: true, io: 'ain' },
  { id: 'servo', label: 'Servo motor', about: 'Turns to an angle from 0 to 180 degrees.', props: [{ id: 'angle', label: 'Angle', type: 'number', min: 0, max: 180, unit: '°' }], start: { angle: 0 }, part: true, io: 'out' },
  { id: 'buzzer', label: 'Buzzer', about: 'Beeps when its pin is HIGH (a sign here, no sound).', props: [on()], start: { on: false }, part: true, io: 'out' },
  { id: 'lcd', label: 'LCD', about: 'Shows a line of text: customWrite(pin, "Hello").', props: [{ id: 'text', label: 'Text', type: 'text' }], start: { text: '' }, part: true, io: 'out' },
];
export const kindOf = (d: Device): ThingKind | undefined => THINGS.find((k) => k.id === d.thing?.kind);
export const mainProp = (k: ThingKind): Prop => k.props[0];

export const newIot = (gateway: boolean): IotServer => ({ on: gateway, users: [{ name: 'admin', pw: 'admin' }], rules: [] });
export const IOT_PORT = 1883; // MQTT, what real smart things use
