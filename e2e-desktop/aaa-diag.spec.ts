import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ffmpeg, launch, tempDir, test } from './app';

// TEMPORARY: finds out which way of embedding mpv is visible on Windows.
test('diag', async () => {
  test.skip(process.platform !== 'win32');
  test.setTimeout(240_000);
  const work = tempDir('diag');
  const red = path.join(work, 'red.mp4');
  ffmpeg('-f', 'lavfi', '-i', 'color=c=red:size=640x360:rate=25', '-t', '60', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', red);
  const program = await launch(path.join(work, 'perfil'), [work]);
  const mpv = path.resolve('desktop-app-mpv/mpv.exe');
  const ps = (script: string) => execFileSync('powershell', ['-NoProfile', '-Command', script]).toString().trim();
  const pixel = (x: number, y: number) => ps(`Add-Type -AssemblyName System.Drawing; $b = New-Object System.Drawing.Bitmap 1,1; [System.Drawing.Graphics]::FromImage($b).CopyFromScreen(${x}, ${y}, 0, 0, $b.Size); $c = $b.GetPixel(0,0); "$($c.R) $($c.G) $($c.B)"`);
  const tree = (hwnd: string) => ps(`Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public static class W {
  public delegate bool P(IntPtr h, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct R { public int l,t,r,b; }
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr h, P p, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll", EntryPoint="GetWindowLongW")] public static extern int Long(IntPtr h, int i);
  public static string Line(IntPtr h) { var s = new StringBuilder(128); GetClassName(h, s, 128); R r; GetWindowRect(h, out r); return s + " vis=" + IsWindowVisible(h) + " " + r.l + "," + r.t + "," + r.r + "," + r.b + " style=" + Long(h,-16).ToString("X8") + " ex=" + Long(h,-20).ToString("X8"); }
}
"@; $o = @('top ' + [W]::Line([IntPtr]${hwnd})); [W]::EnumChildWindows([IntPtr]${hwnd}, { param($h,$l) $script:o += [W]::Line($h); $true }, [IntPtr]::Zero) | Out-Null; $o -join [char]10`);
  const variants: [string, string, string[]][] = [
    ['sozinho', 'none', []],
    ['base-filha', 'base', []],
    ['pagina-filha', 'page', []],
    ['base-solta', 'loose', []],
    ['base-transparente', 'clear', []],
    ['base-sem-flip', 'base', ['--d3d11-flip=no']],
    ['base-opengl', 'base', ['--gpu-api=opengl']],
    ['base-direct3d', 'base', ['--vo=direct3d']],
  ];
  for (const [name, kind, extra] of variants) {
    const host = await program.app.evaluate(({ BaseWindow, BrowserWindow }, k) => {
      const main = BrowserWindow.getAllWindows()[0];
      const bounds = main.getContentBounds();
      (globalThis as any).__diagMain = bounds;
      if (k === 'none') return { bounds, id: '' };
      const options = { ...bounds, frame: false, resizable: false, hasShadow: false, roundedCorners: false, skipTaskbar: true, ...(k === 'loose' ? {} : { parent: main }), ...(k === 'clear' ? { transparent: true } : { backgroundColor: '#000000' }) };
      const win = k === 'page' ? new BrowserWindow(options) : new BaseWindow(options);
      (globalThis as any).__diagHost = win;
      return { bounds, id: String(win.getNativeWindowHandle().readUInt32LE(0)) };
    }, kind);
    const b = host.bounds;
    const log = path.join(work, `${name}.log`);
    const args = ['--no-config', '--force-window=immediate', `--log-file=${log}`, '--loop', ...extra];
    if (host.id) args.push(`--wid=${host.id}`, '--no-border');
    else args.push('--no-border', `--geometry=${b.width}x${b.height}+${b.x}+${b.y}`, '--ontop');
    const child = spawn(mpv, [...args, red], { stdio: 'ignore' });
    await new Promise((r) => setTimeout(r, 5000));
    console.log(`DIAG ${name}: pixel=${pixel(Math.round(b.x + b.width / 2), Math.round(b.y + b.height / 2))}`);
    if (name === 'base-filha' || name === 'pagina-filha') console.log(`DIAG tree ${name}:\n${tree(host.id)}`);
    if (name === 'base-filha' || name === 'sozinho') console.log(`DIAG log ${name}:\n${fs.readFileSync(log, 'utf8').split('\n').filter((l) => /vo\/|d3d11|win32|error|fatal/i.test(l)).slice(0, 25).join('\n')}`);
    child.kill();
    await program.app.evaluate(() => {
      (globalThis as any).__diagHost?.destroy();
      (globalThis as any).__diagHost = null;
    });
    await new Promise((r) => setTimeout(r, 1000));
  }
  await program.close();
});
