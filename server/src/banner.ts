import os from 'node:os';
import qrcode from 'qrcode-terminal';

export function lanAddresses(): string[] {
  const found: string[] = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.internal) continue;
      const family = entry.family as string | number;
      if (family !== 'IPv4' && family !== 4) continue;
      found.push(entry.address);
    }
  }
  return found.sort((a, b) => score(b) - score(a));
}

function score(ip: string): number {
  if (ip.startsWith('192.168.')) return 3;
  if (ip.startsWith('10.')) return 2;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) return 2;
  return 1;
}

export function printBanner(input: { port: number; model: string; workspace: string; ollamaUrl: string; ollamaUp: boolean }): void {
  const ips = lanAddresses();
  const local = `http://127.0.0.1:${input.port}`;
  const primary = ips[0] ? `http://${ips[0]}:${input.port}` : local;
  console.log('');
  console.log('  Diddlerrr Bot');
  console.log('  Your machine. Your model.');
  console.log('');
  console.log(`  This PC     ${local}`);
  if (ips.length) {
    for (const ip of ips) console.log(`  On Wi-Fi    http://${ip}:${input.port}`);
  } else {
    console.log('  On Wi-Fi    no LAN address found. Check that Wi-Fi is connected.');
  }
  console.log(`  Ollama      ${input.ollamaUrl} ${input.ollamaUp ? '(reachable)' : '(not reachable yet)'}`);
  console.log(`  Model       ${input.model || 'not selected yet — choose one in Settings'}`);
  console.log(`  Workspace   ${input.workspace}`);
  console.log('');
  console.log('  Scan with the phone camera. The phone must be on the same Wi-Fi.');
  console.log('');
  qrcode.generate(primary, { small: true });
  console.log('');
  console.log(`  If the phone cannot connect, allow inbound TCP ${input.port} on private networks.`);
  console.log('');
}
