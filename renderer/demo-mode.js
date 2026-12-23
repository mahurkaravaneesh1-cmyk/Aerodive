// Choreographed visual demo so users can preview Skydive's cursor,
// highlight boxes, callouts, drag trail, and safety card without an API key.
window.runSkydiveDemo = async function ({ setState, addLog, requestConfirm }) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const ov = (e) => window.skydive.sendOverlay(e);

  setState('listening', 'Demo Mode');
  addLog('user', 'Show me how Aerodive guides & controls my desktop.');
  await sleep(600);

  setState('acting', 'Guiding');
  addLog('ai', 'Sure! Watch the live screen overlay and AI cursor.');
  ov({ type: 'cursor_move', nx: 180, ny: 240, label: 'Scanning screen' });
  await sleep(650);

  ov({
    type: 'highlight_box',
    x: 90,
    y: 160,
    width: 280,
    height: 150,
    label: 'Active Region',
    color: '#38bdf8',
    duration_ms: 4600
  });
  ov({
    type: 'draw_callout',
    x: 380,
    y: 235,
    step: 1,
    text: 'Aerodive highlights UI targets directly over your apps.',
    duration_ms: 4600
  });
  addLog('tool', 'highlight_box(x=90, y=160, label="Active Region")');
  await sleep(1100);

  ov({ type: 'cursor_move', nx: 520, ny: 420, label: 'Clicking target' });
  await sleep(500);
  ov({ type: 'cursor_click', nx: 520, ny: 420, button: 'left' });
  addLog('tool', 'mouse_click(x=520, y=420, button="left")');
  await sleep(800);

  ov({
    type: 'cursor_drag',
    x1: 520,
    y1: 420,
    x2: 740,
    y2: 560,
    label: 'Dragging item'
  });
  ov({
    type: 'draw_callout',
    x: 610,
    y: 620,
    step: 2,
    text: 'Smooth drag paths & instant mouse override anytime.',
    duration_ms: 4200
  });
  addLog('tool', 'mouse_drag(520,420 → 740,560)');
  await sleep(1300);

  setState('paused', 'Approval');
  const approved = await requestConfirm(
    'Safety Check Demo',
    'Before sensitive actions (deleting files, sending messages), Skydive pauses for your approval.'
  );
  addLog(approved ? 'tool' : 'warn', approved ? 'User approved demo action' : 'User denied demo action');

  await sleep(500);
  ov({ type: 'clear_annotations' });
  setState('idle', 'Ready');
};
