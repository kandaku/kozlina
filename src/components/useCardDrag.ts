import { useRef, useState, type RefObject, type HTMLAttributes } from "react";

type Drag<T> = {
  card: T;
  pointer: number;
  x: number;
  y: number;
  inside: boolean;
};

// T can be an instance ID or the mode's own card object. Targeting, effects
// and legality belong to the caller, including how to interpret a tap.
export function useCardDrag<T>({
  table,
  onDrop,
  onTap,
  onDrag,
}: {
  table: RefObject<HTMLElement | null>;
  onDrop: (card: T, target: Element | null) => void;
  onTap?: (card: T) => void;
  onDrag?: (card?: T) => void;
}) {
  const [drag, set] = useState<Drag<T> | null>(null);
  const origin = useRef({ x: 0, y: 0 });
  function hit(x: number, y: number) {
    const rect = table.current?.getBoundingClientRect();
    return (
      !!rect &&
      x >= rect.left &&
      x <= rect.right &&
      y >= rect.top &&
      y <= rect.bottom
    );
  }
  function cancel() {
    set(null);
    onDrag?.();
  }
  function bind(card: T, enabled = true): HTMLAttributes<HTMLElement> {
    return {
      onContextMenu: (e) => e.preventDefault(),
      onPointerDown(e) {
        if (!enabled || !e.isPrimary || e.button !== 0 || drag) return;
        origin.current = { x: e.clientX, y: e.clientY };
        e.currentTarget.setPointerCapture(e.pointerId);
        onDrag?.(card);
        set({
          pointer: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          card,
          inside: false,
        });
      },
      onPointerMove(e) {
        if (drag?.pointer === e.pointerId)
          set({
            ...drag,
            x: e.clientX,
            y: e.clientY,
            inside: hit(e.clientX, e.clientY),
          });
      },
      onPointerUp(e) {
        if (drag?.pointer !== e.pointerId) return;
        cancel();
        if (!enabled) return;
        if (hit(e.clientX, e.clientY))
          onDrop(card, document.elementFromPoint(e.clientX, e.clientY));
        else if (
          Math.hypot(
            e.clientX - origin.current.x,
            e.clientY - origin.current.y,
          ) < 10
        )
          onTap?.(card);
      },
      onPointerCancel: cancel,
      onLostPointerCapture: cancel,
    };
  }
  return { drag, bind };
}
