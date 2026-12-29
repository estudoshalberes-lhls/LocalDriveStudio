import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ffmpeg, launch, tempDir, test } from './app';

// TEMPORARY: finds out who receives a click on the embedded video on Windows.
test('diag', async () => {
  test.skip(process.platform !== 'win32');
  test.setTimeout(240_000);
  const { createVideoPlayer } = createRequire(__filename)(path.resolve('desktop/videoPlayer.cjs'));
  const work = tempDir('diag');
  const red = path.join(work, 'red.mp4');
  ffmpeg('-f', 'lavfi', '-i', 'color=c=red:size=640x360:rate=25', '-t', '120', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', red);
  const program = await launch(path.join(work, 'perfil'), [work]);
  const ps = (script: string) => execFileSync('powershell', ['-NoProfile', '-Command', script]).toString().trim();
  const api = `Add-Type -AssemblyName System.Drawing; Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public static class W {
  [StructLayout(LayoutKind.Sequential)] public struct P { public int x, y; }
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(P p);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", EntryPoint="GetWindowLongW")] public static extern int Long(IntPtr h, int i);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, UIntPtr e);
  public static string Name(IntPtr h) { var s = new StringBuilder(128); GetClassName(h, s, 128); return h + " " + s + " style=" + Long(h,-16).ToString("X8") + " ex=" + Long(h,-20).ToString("X8"); }
  public static string At(int x, int y) { var p = new P(); p.x = x; p.y = y; return Name(WindowFromPoint(p)); }
}
"@;`;
  const variants: [string, Record<string, unknown> | null, boolean][] = [
    ['sozinho', null, false],
    ['transparente', { transparent: true }, false],
    ['alfa-1', { transparent: true, backgroundColor: '#01000000' }, false],
    ['ignore-false', { transparent: true }, true],
  ];
  for (const [name, extra, setIgnore] of variants) {
    const host = await program.app.evaluate(({ BaseWindow, BrowserWindow }, { extra, setIgnore }) => {
      const main = BrowserWindow.getAllWindows()[0];
      const bounds = main.getContentBounds();
      if (!extra) return { bounds, id: '' };
      const win = new BaseWindow({ ...bounds, parent: main, frame: false, resizable: false, hasShadow: false, roundedCorners: false, skipTaskbar: true, ...extra });
      if (setIgnore) win.setIgnoreMouseEvents(false);
      (globalThis as any).__diagHost = win;
      return { bounds, id: String(win.getNativeWindowHandle().readUInt32LE(0)) };
    }, { extra, setIgnore });
    const b = host.bounds;
    const player = createVideoPlayer({ mpvPath: path.resolve('desktop-app-mpv/mpv.exe'), configDir: path.join(work, `cfg-${name}`), extraArgs: host.id ? [] : [`--geometry=${b.width}x${b.height}+${b.x}+${b.y}`, '--ontop', '--no-border'] });
    await player.open([{ path: red }], 0, 'x', { wid: host.id });
    await new Promise((r) => setTimeout(r, 4000));
    const x = Math.round(b.x + b.width / 2);
    const y = Math.round(b.y + b.height / 2);
    console.log(`DIAG ${name}: host=${host.id}`);
    console.log(ps(`${api} $b = New-Object System.Drawing.Bitmap 1,1; [System.Drawing.Graphics]::FromImage($b).CopyFromScreen(${x}, ${y}, 0, 0, $b.Size); $c = $b.GetPixel(0,0); "DIAG pixel $($c.R) $($c.G) $($c.B)"; [W]::SetCursorPos(${x}, ${y}) | Out-Null; Start-Sleep -Milliseconds 300; "DIAG atPoint " + [W]::At(${x}, ${y}); "DIAG foreground " + [W]::Name([W]::GetForegroundWindow()); [W]::mouse_event(2,0,0,0,[UIntPtr]::Zero); [W]::mouse_event(4,0,0,0,[UIntPtr]::Zero)`));
    await new Promise((r) => setTimeout(r, 1000));
    console.log(`DIAG ${name}: pause after click 1 = ${(await player.command(['get_property', 'pause']))} mouse=${JSON.stringify(await player.command(['get_property', 'mouse-pos']))}`);
    ps(`${api} [W]::SetCursorPos(${x + 5}, ${y + 5}) | Out-Null; Start-Sleep -Milliseconds 700; [W]::mouse_event(2,0,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 80; [W]::mouse_event(4,0,0,0,[UIntPtr]::Zero)`);
    await new Promise((r) => setTimeout(r, 1000));
    console.log(`DIAG ${name}: pause after click 2 = ${(await player.command(['get_property', 'pause']))} bindings=${JSON.stringify((await player.command(['get_property', 'input-bindings']))?.filter?.((k: any) => k.key === 'MBTN_LEFT').map((k: any) => k.cmd))}`);
    await player.close();
    await program.app.evaluate(() => {
      (globalThis as any).__diagHost?.destroy();
      (globalThis as any).__diagHost = null;
    });
    await new Promise((r) => setTimeout(r, 1000));
  }
  await program.close();
});
