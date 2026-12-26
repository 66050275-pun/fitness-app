/** Where a window starts when it grows out of the thing that was tapped. Numbers only, so it needs no browser. */
import { MIDDLE_RADIUS, RIM, RING } from '../components/BottomSheets/addWheel.ts';

/** A box in the viewport. `radius` is the corner as it is seen, in pixels. */
export interface Box { left: number; top: number; width: number; height: number; radius: number }

/**
 * A window on its way: moved, scaled from its top left corner by one factor, and cut to a rounded box. One factor for both
 * directions, so words keep their shape. `inset` is top, right, bottom and left, in the window's own pixels.
 */
export interface Pose { x: number; y: number; scale: number; inset: readonly [number, number, number, number]; radius: number }

/** The part of the window with the button's proportions lies on the button: its top, and the middle of its width. */
export function startPose(origin: Box, panel: Box): Pose {
  const scale = Math.min(1, Math.max(origin.width / panel.width, origin.height / panel.height));
  const width = Math.min(panel.width, origin.width / scale);
  const height = Math.min(panel.height, origin.height / scale);
  const side = (panel.width - width) / 2;
  const left = origin.left + (origin.width - width * scale) / 2;
  return { x: left - side * scale - panel.left, y: origin.top - panel.top, scale, inset: [0, side, panel.height - height, side], radius: origin.radius / scale };
}

export function poseStyle({ x, y, scale, inset, radius }: Pose): { transform: string; clipPath: string } {
  return { transform: `translate(${x}px, ${y}px) scale(${scale})`, clipPath: `inset(${inset.map(value => `${value}px`).join(' ')} round ${radius}px)` };
}

/** Grow only out of something the user can see: at least half of it on the screen, and smaller than the screen. */
export function canMorph(origin: Box | null, view: { width: number; height: number }): origin is Box {
  if (!origin || origin.width < 8 || origin.height < 8) return false;
  const across = Math.min(origin.left + origin.width, view.width) - Math.max(origin.left, 0);
  const down = Math.min(origin.top + origin.height, view.height) - Math.max(origin.top, 0);
  const area = origin.width * origin.height;
  return across > 0 && down > 0 && across * down >= area / 2 && area < view.width * view.height * 0.8;
}

export interface WheelStart { /** From the wheel's own place, scaled about its middle. */ x: number; y: number; scale: number; /** The ring and the rim, in the wheel. */ ring: number; rim: number }

/** The wheel's middle covers the add button. The other parts are as small as the middle, so they come out from behind it. */
export function wheelStart(button: Box, wheel: Box): WheelStart {
  return {
    x: button.left + button.width / 2 - wheel.left - wheel.width / 2,
    y: button.top + button.height / 2 - wheel.top - wheel.height / 2,
    scale: button.width / (wheel.width * MIDDLE_RADIUS / 50),
    ring: MIDDLE_RADIUS / RING.outer,
    rim: MIDDLE_RADIUS / RIM.outer,
  };
}
