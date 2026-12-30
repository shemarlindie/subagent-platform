import { onTestFinished, vi } from "vitest";

/** The first element matching `selector`, failing the test when there is none. */
export function getElement<E extends Element = Element>(
  parent: ParentNode,
  selector: string,
) {
  const element = parent.querySelector<E>(selector);
  if (!element) throw new Error(`No element matches ${selector}`);

  return element;
}

/** The element a control names in `aria-controls`. */
export function controlledElement(control: Element) {
  const id = control.getAttribute("aria-controls");
  const element = id && document.getElementById(id);
  if (!element) throw new Error(`No element has the id "${id}"`);

  return element;
}

/** Override a browser property for this test and restore its original descriptor. */
export function stubProperty(object: object, key: string, value: unknown) {
  const previous = Object.getOwnPropertyDescriptor(object, key);

  Object.defineProperty(object, key, { configurable: true, value });

  onTestFinished(() => {
    if (previous) Object.defineProperty(object, key, previous);
    else Reflect.deleteProperty(object, key);
  });
}

/** An isolated browser storage area for persistence tests. */
export function memoryStorage(): Storage {
  const values = new Map<string, string>();

  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => values.set(key, value),
  };
}

export type AnimationCall = {
  element: HTMLElement;
  frames: Keyframe[];
  animation: { onfinish: (() => void) | null; cancel(): void };
};

/** Record jsdom animations so tests can finish them or switch to reduced motion. */
export function captureAnimations() {
  const calls: AnimationCall[] = [];
  const media = { matches: false };

  stubProperty(
    HTMLElement.prototype,
    "animate",
    function (this: HTMLElement, frames: Keyframe[]) {
      const animation = {
        onfinish: null,
        playState: "running",
        cancel: vi.fn(),
      };

      calls.push({ element: this, frames, animation });

      return animation;
    },
  );

  stubProperty(window, "matchMedia", () => media);

  return { calls, media };
}
