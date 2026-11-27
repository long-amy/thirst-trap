import { useRef } from 'react';

/**
 * Press-and-hold for touch and mouse.
 *
 * Returns `bind(arg)`, which gives the props to spread on an element; holding it
 * calls `onLongPress(arg)`. The click that follows a hold is swallowed so the
 * same press doesn't also count as a tap. Right-click (and Android's own
 * long-press context menu) trigger it too, instead of the browser menu.
 */
export function useLongPress(onLongPress, ms = 500, { isolate = false } = {}) {
  const timer = useRef(null);
  const fired = useRef(false);

  function cancel() {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }

  function fire(arg) {
    cancel();
    if (fired.current) return;
    fired.current = true;
    if (navigator.vibrate) navigator.vibrate(15);
    onLongPress(arg);
  }

  return function bind(arg) {
    // isolate: for a control inside another pressable thing (a button on a
    // row), so pressing it doesn't also start the row's own hold.
    const stop = e => { if (isolate) e.stopPropagation(); };
    const start = e => {
      stop(e);
      fired.current = false;
      cancel();
      timer.current = setTimeout(() => fire(arg), ms);
    };
    return {
      onTouchStart: start,
      onTouchEnd: cancel,
      onTouchMove: cancel,
      onMouseDown: e => { if (e.button === 0) start(e); else stop(e); },
      onMouseUp: cancel,
      onMouseLeave: cancel,
      onContextMenu: e => { e.preventDefault(); stop(e); fire(arg); },
      onClickCapture: e => {
        if (fired.current) {
          e.stopPropagation();
          e.preventDefault();
          fired.current = false;
        }
      },
    };
  };
}

// Keeps a held element from selecting text or popping the iOS callout.
export const noSelect = { userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none' };
