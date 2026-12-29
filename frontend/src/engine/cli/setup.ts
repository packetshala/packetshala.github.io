// The initial configuration dialog ("setup"): questions after a start without a
// startup-config. The answers become normal commands.
import type { Session } from './session';
import { askAll } from './ccna2';
import { hostOf, findIface, isSwitchType } from '../devices';
import { isIp, isValidMask } from '../ip';
import { applyConfig } from '../scenario';
import { showIpIntBrief } from './show';
import { saveStartup } from './ios';
import { type5 } from '../md5crypt';

const yes = (v: string | undefined) => /^y/i.test(v ?? '');

export function configDialog(s: Session, start = false): string {
  const d = s.d;
  const sw = isSwitchType(d.type);
  const done = '\n\nPress RETURN to get started!\n';
  const first = (): string => {
    s.ask(`${start ? '\n' : ''}Would you like to enter the initial configuration dialog? [yes/no]: `, false, (v) => {
      if (/^n/i.test(v.trim())) {
        if (start) s.ready = false;
        return start ? done : '';
      }
      if (!yes(v.trim())) {
        first();
        return "% Please answer 'yes' or 'no'.";
      }
      return basic();
    });
    return '';
  };
  const basic = (): string => {
    const intro = "\nAt any point you may enter a question mark '?' for help.\nUse ctrl-c to abort configuration dialog at any prompt.\nDefault settings are in square brackets '[]'.\n\n\nBasic management setup configures only enough connectivity\nfor management of the system, extended setup will ask you\nto configure each interface on the system\n";
    askAll(
      s,
      [
        { k: 'go', q: `\nWould you like to enter basic management setup? [yes/no]: ` },
        { k: 'host', q: `Configuring global parameters:\n\n  Enter host name [${hostOf(d)}]: `, def: hostOf(d) },
        { k: 'secret', q: '  The enable secret is a password used to protect access to\n  privileged EXEC and configuration modes. This password, after\n  entered, becomes encrypted in the configuration.\n  Enter enable secret: ', bad: (v) => (v ? null : '% No defaulting allowed') },
        { k: 'enable', q: '  The enable password is used when you do not specify an\n  enable secret password, with some older software versions, and\n  some boot images.\n  Enter enable password: ' },
        { k: 'vty', q: '  The virtual terminal password is used to protect\n  access to the router over a network interface.\n  Enter virtual terminal password: ' },
        { k: 'snmp', q: '  Configure SNMP Network Management? [no]: ', def: 'no' },
        { k: 'community', q: '    Community string [public]: ', def: 'public', when: (a) => yes(a.snmp) },
        { k: 'if', q: `\nCurrent interface summary\n\n${showIpIntBrief(s.topo, d)}\n\nEnter interface name used to connect to the\nmanagement network from the above interface summary: `, bad: (v) => (v && findIface(d, v) ? null : '% Invalid interface') },
        { k: 'ip4', q: `Configuring the interface:\n  Configure IP on this interface? [yes]: `, def: 'yes' },
        { k: 'ip', q: '    IP address for this interface: ', when: (a) => yes(a.ip4), bad: (v) => (isIp(v) ? null : '% Bad IP address') },
        { k: 'mask', q: '    Subnet mask for this interface [255.255.255.0] : ', def: '255.255.255.0', when: (a) => yes(a.ip4), bad: (v) => (isValidMask(v) ? null : '% Bad subnet mask') },
      ],
      (a) => {
        const i = findIface(d, a.if)!;
        const script = [`hostname ${a.host}`, `enable secret ${a.secret}`, ...(a.enable ? [`enable password ${a.enable}`] : []), ...(yes(a.snmp) ? [`snmp-server community ${a.community} RO`] : []), 'line vty 0 4', ...(a.vty ? [` password ${a.vty}`] : []), ' login', `interface ${i.name}`, ' no shutdown', ...(a.ip ? [` ip address ${a.ip} ${a.mask}`] : [' no ip address'])];
        const show = script.map((l) => (l.startsWith('enable secret') ? `enable secret 5 ${type5(a.secret)}` : l));
        askAll(s, [{ k: 'n', q: '\n[0] Go to the IOS command prompt without saving this config.\n[1] Return back to the setup without saving this config.\n[2] Save this configuration to nvram and exit.\n\nEnter your selection [2]: ', def: '2' }], (x) => {
          if (x.n === '1') return basic();
          if (start) s.ready = false;
          if (x.n === '0') return start ? done : '';
          const e = applyConfig(s.topo, d.id, script.join('\n'));
          saveStartup(s.d);
          return `Building configuration...\n[OK]\nUse the enabled mode 'configure' command to modify this configuration.${e.length ? '\n' + e.join('\n') : ''}${start ? done : ''}`;
        });
        return `\nThe following configuration command script was created:\n\n${show.join('\n')}\n!\nend\n`;
      },
    );
    void sw;
    return intro;
  };
  return first();
}
