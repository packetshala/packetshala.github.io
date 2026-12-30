// The connection between two computers: WebRTC, straight from one to the other. The two codes that
// the users send each other replace a server.
import { create } from 'zustand';
import { crossMsg, dropRemote, editsOf, netMsg, takeCross, takeEdit, takeNet, type CrossMsg, type EditMsg, type NetMsg } from '../engine/multi';
import { packText, unpackText } from './share';
import { useApp, useSim } from './store';

export type MultiState = 'off' | 'code' | 'waiting' | 'on';
interface Multi {
  state: MultiState;
  /** the code to send to the other user */
  code: string;
  peer: string;
  busy: boolean;
}
export const useMulti = create<Multi>(() => ({ state: 'off', code: '', peer: '', busy: false }));

type Hello = { t: 'hi'; name: string; v: 1 };
type Msg = Hello | NetMsg | CrossMsg | EditMsg | { t: 'bye' };
const PIECE = 60_000;
const MAX = 30_000_000;
let pc: RTCPeerConnection | null = null;
let ch: RTCDataChannel | null = null;
let me = '';
let seen = new Map<string, string>();
let sentNet = '';
let sentCross = '';
let gotNet: NetMsg | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let unsub: (() => void) | undefined;
let taking = false;

const send = (m: Msg) => {
  if (ch?.readyState !== 'open') return;
  const s = JSON.stringify(m);
  const n = Math.ceil(s.length / PIECE);
  for (let i = 0; i < n; i++) ch.send(`${i === n - 1 ? '.' : '+'}${s.slice(i * PIECE, (i + 1) * PIECE)}`);
};
/** send what has changed since the last time */
function sync(edits: boolean) {
  const t = useSim.getState().topo;
  if (edits) for (const e of editsOf(t, seen)) send(e);
  const net = netMsg(t, me);
  const s = JSON.stringify(net);
  if (s !== sentNet) {
    sentNet = s;
    send(net);
  }
  const cross = crossMsg(t);
  const c = JSON.stringify(cross);
  if (c !== sentCross) {
    sentCross = c;
    send(cross);
  }
}
function redraw() {
  taking = true;
  try {
    useSim.getState().pulse();
  } finally {
    taking = false;
  }
}
function take(m: Msg) {
  const t = useSim.getState().topo;
  if (m.t === 'hi') {
    useMulti.setState({ state: 'on', peer: String(m.name).slice(0, 30) || 'Partner', code: '' });
    useApp.getState().toast(`Connected with ${useMulti.getState().peer}. Double-click the cloud to open the other network, then connect a cable to it.`, 'ok');
    sync(false);
    return;
  }
  if (m.t === 'bye') return stop(`${useMulti.getState().peer} has left. The other network is gone from your canvas.`);
  if (m.t === 'net') {
    gotNet = { ...m, name: useMulti.getState().peer };
    takeNet(t, gotNet, seen);
  } else if (m.t === 'cross') {
    takeCross(t, m);
  } else if (m.t === 'edit') takeEdit(t, m);
  // what the other side already knows is not sent back
  sentCross = JSON.stringify(crossMsg(t));
  redraw();
}
function open(c: RTCDataChannel) {
  ch = c;
  let buf = '';
  c.onmessage = (e) => {
    const s = String(e.data);
    buf += s.slice(1);
    if (buf.length > MAX) return stop('The other network is too big.');
    if (s[0] !== '.') return;
    const text = buf;
    buf = '';
    try {
      take(JSON.parse(text) as Msg);
    } catch (x) {
      console.warn('multiuser message', x);
    }
  };
  c.onopen = () => {
    seen = new Map();
    sentNet = sentCross = '';
    gotNet = null;
    send({ t: 'hi', name: me, v: 1 });
    let touches = useSim.getState().touches;
    let topo = useSim.getState().topo;
    unsub = useSim.subscribe((s) => {
      if (taking) return;
      if (s.topo !== topo) {
        topo = s.topo;
        // another project has been opened: the other network comes along
        if (gotNet && !Object.values(topo.devices).some((d) => d.remote)) {
          seen = new Map();
          takeNet(topo, gotNet, seen);
          setTimeout(redraw, 0);
        }
      }
      clearTimeout(timer);
      timer = setTimeout(() => {
        const n = useSim.getState().touches;
        sync(n !== touches);
        touches = n;
      }, 250);
    });
  };
  c.onclose = () => stop(`The connection to ${useMulti.getState().peer || 'the other computer'} is closed.`);
}
export function stop(why?: string) {
  if (!pc && useMulti.getState().state === 'off') return;
  const was = useMulti.getState().state === 'on';
  unsub?.();
  unsub = undefined;
  clearTimeout(timer);
  if (ch) {
    ch.onclose = null;
    if (!why) send({ t: 'bye' });
  }
  const old = pc;
  // the last message still has to leave
  setTimeout(() => old?.close(), why ? 0 : 300);
  pc = ch = null;
  useMulti.setState({ state: 'off', code: '', peer: '', busy: false });
  if (was) {
    dropRemote(useSim.getState().topo);
    redraw();
  }
  if (why) useApp.getState().toast(why, 'info');
}
/** far = not in the same network: a public STUN server tells this computer its public address */
function start(name: string, far: boolean) {
  stop();
  me = name.trim().slice(0, 30) || 'Partner';
  pc = new RTCPeerConnection({ iceServers: far ? [{ urls: 'stun:stun.l.google.com:19302' }] : [] });
  const it = pc;
  pc.onconnectionstatechange = () => {
    if (it === pc && it.connectionState === 'failed') stop('The two computers cannot reach each other. Are both in the same Wi-Fi or LAN? Some routers and company networks do not allow direct connections.');
  };
  useMulti.setState({ busy: true });
  return pc;
}
/** the description with all addresses of this computer */
async function ready(p: RTCPeerConnection): Promise<string> {
  if (p.iceGatheringState !== 'complete')
    await Promise.race([
      new Promise<void>((r) => p.addEventListener('icegatheringstatechange', () => p.iceGatheringState === 'complete' && r())),
      new Promise<void>((r) => setTimeout(r, 4000)),
    ]);
  const d = p.localDescription!;
  return `PS-${d.type === 'offer' ? 'A' : 'B'}-${await packText(d.sdp)}`;
}
const read = async (code: string, kind: 'A' | 'B') => {
  const m = /PS-([AB])-([\w-]+)/.exec(code.replace(/\s+/g, ''));
  if (!m) throw new Error('This is not a complete code. It starts with "PS-".');
  if (m[1] !== kind) throw new Error(kind === 'B' ? 'This is your own code. Paste the answer of the other user here.' : 'This is an answer code. Paste the first code here (it starts with "PS-A-").');
  return unpackText(m[2]).catch(() => {
    throw new Error('This code is not complete. Copy all of it.');
  });
};
export async function host(name: string, far: boolean) {
  const p = start(name, far);
  open(p.createDataChannel('packetshala'));
  await p.setLocalDescription(await p.createOffer());
  useMulti.setState({ state: 'code', code: await ready(p), busy: false });
}
export async function hostAnswer(code: string) {
  if (!pc) throw new Error('Make a new code first.');
  await pc.setRemoteDescription({ type: 'answer', sdp: await read(code, 'B') });
  useMulti.setState({ state: 'waiting' });
}
export async function join(name: string, code: string, far: boolean) {
  const sdp = await read(code, 'A');
  const p = start(name, far);
  p.ondatachannel = (e) => open(e.channel);
  await p.setRemoteDescription({ type: 'offer', sdp });
  await p.setLocalDescription(await p.createAnswer());
  useMulti.setState({ state: 'waiting', code: await ready(p), busy: false });
}
if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('pagehide', () => send({ t: 'bye' }));
