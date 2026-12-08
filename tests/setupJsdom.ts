import { JSDOM } from 'jsdom';

// Minimal browser globals so React Testing Library can render components under `tsx --test`.
const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/',
  pretendToBeVisual: true,
});

const g = globalThis as Record<string, unknown>;
const define = (key: string, value: unknown) => {
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
};

define('window', dom.window);
define('document', dom.window.document);
define('navigator', dom.window.navigator);
for (const key of [
  'HTMLElement',
  'HTMLInputElement',
  'HTMLTextAreaElement',
  'HTMLButtonElement',
  'Node',
  'Element',
  'Event',
  'KeyboardEvent',
  'MouseEvent',
  'MutationObserver',
  'getComputedStyle',
  'localStorage',
  'sessionStorage',
  'requestAnimationFrame',
  'cancelAnimationFrame',
]) {
  if (!(key in g) || key === 'localStorage' || key === 'sessionStorage') {
    define(key, (dom.window as unknown as Record<string, unknown>)[key]);
  }
}
