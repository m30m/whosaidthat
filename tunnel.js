// Public https link through a free Cloudflare quick tunnel. No account needed.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { bin, install } from 'cloudflared';

export async function startTunnel(port, { onUrl, onDown, onFail }) {
  try {
    if (!existsSync(bin)) {
      console.log('  First run: downloading cloudflared...');
      await install(bin);
    }
  } catch (err) {
    return onFail(err.message);
  }

  let child = null;
  let failures = 0;
  let closing = false;

  const run = () => {
    let url = null, live = false, log = '';
    child = spawn(bin, ['tunnel', '--no-autoupdate', '--url', `http://localhost:${port}`], { stdio: ['ignore', 'ignore', 'pipe'] });
    child.stderr.on('data', (chunk) => {
      if (live) return;
      log += chunk;
      url ??= log.match(/https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/)?.[0] ?? null;
      if (url && log.includes('Registered tunnel connection')) {
        live = true;
        failures = 0;
        // Give DNS a moment. A phone that asks too early remembers "not found" for a while.
        const mine = child;
        setTimeout(() => { if (mine === child && !closing) onUrl(url); }, 4000);
      }
    });
    child.on('error', () => {});
    child.on('close', () => {
      child = null;
      if (closing) return;
      if (live) onDown();
      if (++failures === 3) onFail(log.trim().split('\n').at(-1) || 'cloudflared stopped');
      setTimeout(run, Math.min(30_000, 2000 * failures)); // keep trying; a new link replaces the old one
    });
  };

  const stop = () => { closing = true; child?.kill(); };
  process.on('exit', stop);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => process.exit(0));
  run();
}
