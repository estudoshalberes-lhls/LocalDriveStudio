// Runs in the transparent page over the video. On Windows mpv does not take
// mouse or keyboard when embedded, so this passes them on to it.
const { ipcRenderer } = require('electron');

const send = (event) => ipcRenderer.send('ld:player:input', event);
let idle = null;
const showCursor = () => {
  document.documentElement.style.cursor = '';
  clearTimeout(idle);
  idle = setTimeout(() => {
    document.documentElement.style.cursor = 'none';
  }, 2000);
};

window.addEventListener('mousemove', (e) => {
  showCursor();
  send({ type: 'move', x: e.clientX * devicePixelRatio, y: e.clientY * devicePixelRatio });
});
for (const [name, type] of [['mousedown', 'down'], ['mouseup', 'up']]) {
  window.addEventListener(name, (e) => {
    e.preventDefault();
    send({ type: 'move', x: e.clientX * devicePixelRatio, y: e.clientY * devicePixelRatio });
    send({ type, button: e.button });
  });
}
window.addEventListener('contextmenu', (e) => e.preventDefault());
window.addEventListener('wheel', (e) => send({ type: 'wheel', deltaY: e.deltaY }), { passive: true });
window.addEventListener('keydown', (e) => {
  // Alt+F4 closes the window as usual.
  if (e.altKey && e.key === 'F4') return;
  e.preventDefault();
  send({ type: 'key', key: e.key, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey });
});
