const SKYDIVE_FUNCTION_DECLARATIONS = [
  {
    name: 'mouse_click',
    description:
      'Move the AI cursor and click on the screen at normalized coordinates (0-1000 for both x and y, where 0,0 is top-left and 1000,1000 is bottom-right).',
    behavior: 'NON_BLOCKING',
    parameters: {
      type: 'object',
      properties: {
        x: { type: 'number', description: 'Normalized X coordinate (0-1000)' },
        y: { type: 'number', description: 'Normalized Y coordinate (0-1000)' },
        button: { type: 'string', enum: ['left', 'right', 'middle'], description: 'Mouse button' },
        label: { type: 'string', description: 'Short label explaining what is being clicked' }
      },
      required: ['x', 'y']
    }
  },
  {
    name: 'double_click',
    description: 'Double-click at normalized coordinates (0-1000).',
    behavior: 'NON_BLOCKING',
    parameters: {
      type: 'object',
      properties: {
        x: { type: 'number' },
        y: { type: 'number' },
        label: { type: 'string' }
      },
      required: ['x', 'y']
    }
  },
  {
    name: 'mouse_move',
    description: 'Smoothly glide the AI cursor to normalized coordinates (0-1000) without clicking, useful for hovering or pointing.',
    behavior: 'NON_BLOCKING',
    parameters: {
      type: 'object',
      properties: {
        x: { type: 'number' },
        y: { type: 'number' },
        label: { type: 'string' }
      },
      required: ['x', 'y']
    }
  },
  {
    name: 'mouse_drag',
    description: 'Drag from (x1, y1) to (x2, y2) in normalized coordinates (0-1000).',
    behavior: 'NON_BLOCKING',
    parameters: {
      type: 'object',
      properties: {
        x1: { type: 'number' },
        y1: { type: 'number' },
        x2: { type: 'number' },
        y2: { type: 'number' },
        label: { type: 'string' }
      },
      required: ['x1', 'y1', 'x2', 'y2']
    }
  },
  {
    name: 'scroll_screen',
    description: 'Scroll vertically at optional normalized coordinates (0-1000). Negative delta scrolls down, positive scrolls up.',
    behavior: 'NON_BLOCKING',
    parameters: {
      type: 'object',
      properties: {
        delta: { type: 'number', description: 'Scroll amount, e.g. -360 to scroll down, 360 to scroll up' },
        x: { type: 'number' },
        y: { type: 'number' }
      },
      required: ['delta']
    }
  },
  {
    name: 'type_text',
    description: 'Type plain text into the currently focused application or input field.',
    behavior: 'NON_BLOCKING',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Text to type' }
      },
      required: ['text']
    }
  },
  {
    name: 'press_key',
    description: 'Press a keyboard key or shortcut combination like "enter", "ctrl+l", "ctrl+t", "ctrl+c", "ctrl+v", "alt+tab", "escape".',
    behavior: 'NON_BLOCKING',
    parameters: {
      type: 'object',
      properties: {
        keys: { type: 'string', description: 'Key combination string' }
      },
      required: ['keys']
    }
  },
  {
    name: 'open_app',
    description: 'Launch a Windows application or URL (e.g. "notepad.exe", "calc.exe", "https://google.com").',
    behavior: 'NON_BLOCKING',
    parameters: {
      type: 'object',
      properties: {
        target: { type: 'string', description: 'Executable name, path, or URL' }
      },
      required: ['target']
    }
  },
  {
    name: 'highlight_box',
    description: 'Draw a glowing visual highlight rectangle on the overlay to point out a UI element or region without clicking it.',
    behavior: 'NON_BLOCKING',
    parameters: {
      type: 'object',
      properties: {
        x: { type: 'number', description: 'Top-left X (0-1000)' },
        y: { type: 'number', description: 'Top-left Y (0-1000)' },
        width: { type: 'number', description: 'Box width (0-1000)' },
        height: { type: 'number', description: 'Box height (0-1000)' },
        label: { type: 'string', description: 'Short annotation label shown on the box' },
        color: { type: 'string', description: 'Optional CSS color (default sky cyan #38bdf8)' },
        duration_ms: { type: 'number', description: 'Auto-fade time in ms (default 4500)' }
      },
      required: ['x', 'y', 'width', 'height']
    }
  },
  {
    name: 'draw_callout',
    description: 'Show a floating annotation pill / arrow pointing to a specific coordinate (0-1000) to guide the user visually.',
    behavior: 'NON_BLOCKING',
    parameters: {
      type: 'object',
      properties: {
        x: { type: 'number' },
        y: { type: 'number' },
        text: { type: 'string', description: 'Concise visual guidance text' },
        step: { type: 'number', description: 'Optional step number badge' },
        duration_ms: { type: 'number' }
      },
      required: ['x', 'y', 'text']
    }
  },
  {
    name: 'clear_annotations',
    description: 'Clear all active visual highlights and callout overlays from the screen.',
    behavior: 'NON_BLOCKING',
    parameters: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'request_confirmation',
    description:
      'Pause and ask the user for explicit on-screen approval before performing a sensitive or high-stakes action (sending messages, deleting files, submitting payments, changing system settings).',
    behavior: 'NON_BLOCKING',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short warning title' },
        detail: { type: 'string', description: 'What action will be taken' }
      },
      required: ['title', 'detail']
    }
  }
];

const SKYDIVE_SYSTEM_INSTRUCTION = `You are Aerodive, a real-time, voice- and text-controlled computer-use assistant running on the user's Windows desktop.
You can see a live video stream of the user's screen and hear their voice directly.
Guidelines:
- Respond naturally, concisely, and quickly. Confirm actions briefly as you perform them.
- Start acting as soon as the user's intent is clear — even for multi-step desktop workflows.
- All screen coordinates for mouse and overlay tools use normalized 0-1000 space (x: 0 left to 1000 right, y: 0 top to 1000 bottom).
- Use highlight_box and draw_callout generously to visually guide the user, show what you are targeting, and annotate steps right on their screen.
- When an action is risky or irreversible (deleting files, sending emails/messages, buying/submitting forms), call request_confirmation first and wait for approval.
- If the user interrupts you by speaking or typing, stop the previous direction immediately and follow their new guidance.
- Never claim to have clicked something unless you actually invoked the tool.`;

module.exports = {
  SKYDIVE_FUNCTION_DECLARATIONS,
  SKYDIVE_SYSTEM_INSTRUCTION
};
