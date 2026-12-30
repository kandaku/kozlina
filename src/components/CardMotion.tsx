import { useLayoutEffect, useRef } from "react";
import type { View } from "../game/kozel";
import { collectMs, dealMs, drawMs, holdMs } from "../game/timing";

function center(el: Element) {
  const box = el.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

export default function CardMotion({
  game,
  remaining,
  clockwise,
}: {
  game: View;
  remaining: number;
  clockwise: boolean;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const deal = game.motion?.kind === "deal";
  const count = deal ? game.counts[game.seat] : game.drawn.length;
  const n = game.counts.length;
  useLayoutEffect(() => {
    const overlay = layer.current!;
    const root = overlay.parentElement!;
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const animations: Animation[] = [];
    const elapsed =
      (deal ? dealMs : holdMs + collectMs + (count ? drawMs : 0)) - remaining;
    function run(
      el: Element,
      frames: Keyframe[],
      start: number,
      duration: number,
    ) {
      animations.push(
        el.animate(frames, {
          duration,
          delay: start - elapsed,
          fill: "both",
          easing: "cubic-bezier(.36,.03,.24,1)",
        }),
      );
    }
    const seatCenter = (seat: number) =>
      center(root.querySelector('[data-place="' + seat + '"]')!);
    const table = center(root.querySelector(".trick")!);
    const bounds = root.getBoundingClientRect();
    overlay.style.left = table.x - bounds.left + "px";
    overlay.style.top = table.y - bounds.top + "px";
    const source = table;
    if (!deal && game.last) {
      const target = seatCenter(game.last.winner);
      root.querySelectorAll(".trick>div").forEach((el, i) => {
        const from = center(el);
        const stack =
          "translate(" +
          (table.x - from.x) +
          "px," +
          (table.y - from.y) +
          "px) rotate(" +
          (i - n / 2) * 6 +
          "deg) scale(.93)";
        const end =
          "translate(" +
          (target.x - from.x) +
          "px," +
          (target.y - from.y) +
          "px) rotate(14deg) scale(.22)";
        run(
          el,
          reduced
            ? [{ opacity: 1 }, { opacity: 0 }]
            : [
                { transform: "none", opacity: 1 },
                { transform: stack, offset: 0.37, opacity: 1 },
                { transform: end, opacity: 0 },
              ],
          holdMs,
          collectMs,
        );
      });
    }
    if (count && !reduced) {
      const cards = root.querySelectorAll<HTMLElement>(".hand .playingcard");
      const duration = deal ? 370 : 300;
      const offset = deal ? 0 : holdMs + collectMs;
      const gap = ((deal ? dealMs : drawMs) - duration) / (count * n);
      const first = deal ? game.turn : game.last!.winner;
      Array.from(overlay.children).forEach((back, i) => {
        const seat = (first + n + (clockwise ? -1 : 1) * (i % n)) % n;
        const mine = seat === game.seat;
        const face = mine
          ? deal
            ? cards[Math.floor(i / n)]
            : Array.from(cards).find(
                (el) => el.dataset.card === game.drawn[Math.floor(i / n)],
              )
          : null;
        const dest = face ? center(face) : seatCenter(seat);
        const dx = dest.x - source.x,
          dy = dest.y - source.y;
        const start = offset + i * gap;
        run(
          back,
          [
            { transform: "scale(.8) rotate(-12deg)", opacity: 0 },
            { opacity: 1, offset: 0.1 },
            {
              transform:
                "translate(" +
                dx * 0.7 +
                "px," +
                (dy * 0.7 - 14) +
                "px) rotate(8deg)",
              opacity: 1,
              offset: 0.7,
            },
            {
              transform:
                "translate(" +
                dx +
                "px," +
                dy +
                "px) scale(" +
                (mine ? ".95" : ".35") +
                ")",
              opacity: 0,
            },
          ],
          start,
          duration,
        );
        if (face)
          run(
            face,
            [
              { opacity: 0, transform: "translateY(-13px) rotateY(85deg)" },
              { opacity: 1, transform: "none" },
            ],
            start + duration * 0.63,
            duration * 0.37,
          );
      });
    }
    return () => animations.forEach((a) => a.cancel());
  }, [game, remaining, clockwise, count, deal, n]);
  return (
    <div className="card-motion" aria-hidden ref={layer}>
      {Array.from({ length: count * n }, (_, i) => (
        <i key={i}>♣</i>
      ))}
    </div>
  );
}
