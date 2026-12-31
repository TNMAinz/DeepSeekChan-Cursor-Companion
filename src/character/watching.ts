/** How long she sits and watches the screen once she reaches her corner. */
export const WATCHING_WATCH_MS = 20_000;
/** Budget for the walk to the corner, used by the idle scheduler to reserve a full slot. */
export const WATCHING_WALK_BUDGET_MS = 8_000;
/** Total length of the screen-watching idle from leaving her spot to standing back up. */
export const WATCHING_DURATION_MS = WATCHING_WATCH_MS + WATCHING_WALK_BUDGET_MS;
/** Quiet gap after a completed watch session at 1×; scaled inversely by the frequency multiplier. */
export const WATCHING_REASK_GAP_MS = 10_000;
/** Quiet cooldown after an interrupted watch session at 1×. */
export const WATCHING_CANCEL_COOLDOWN_MS = 16_000;
/** Direct walk speed toward the corner, in character heights per second. */
export const WATCHING_WALK_SPEED_RATIO = 2.05;
/** Distance over which the walk eases into the corner, in character heights. */
export const WATCHING_WALK_EASE_RATIO = 0.55;
/** She counts as seated once this close to the corner anchor, in character heights. */
export const WATCHING_ARRIVE_RATIO = 0.085;
/** How far the seated W-sit sinks below the standing root, as a fraction of character height (0.34 / 2.2). */
export const WATCHING_SIT_DROP_RATIO = 0.34 / 2.2;
/** How far past facing away from the user she turns, toward the screen centre. */
export const WATCHING_BACK_YAW = 2.52;

export type WatchingPhase = "off" | "walking" | "watching";
export type WatchingCorner = "left" | "right";

/** Pick the bottom corner nearest her current side so she never crosses the whole screen. */
export function watchingCornerFor(charX: number, monitorX: number, monitorWidth: number): WatchingCorner {
  return charX <= monitorX + monitorWidth / 2 ? "left" : "right";
}

/** Back-facing three-quarter yaw that looks toward the screen from a corner. */
export function watchingBackYaw(corner: WatchingCorner): number {
  return corner === "left" ? WATCHING_BACK_YAW : -WATCHING_BACK_YAW;
}
