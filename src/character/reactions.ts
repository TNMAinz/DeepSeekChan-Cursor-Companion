import {
  DIZZY_DURATION_MS,
  SHOE_PICKUP_DURATION_MS,
  SHOE_THROW_DURATION_MS,
  STEAL_DURATION_MS,
} from "./simulation";
import { UPPIES_PREVIEW_DURATION_MS } from "./uppies";
import { RICE_PREVIEW_DURATION_MS } from "./riceMeal";

/** Reactions that can be previewed on demand in the settings gallery. */
export type GalleryReaction =
  | "slapLeft"
  | "slapRight"
  | "catch"
  | "shoeThrow"
  | "shoePickup"
  | "swipeUp"
  | "swipeDown"
  | "carry"
  | "grab"
  | "steal"
  | "uppies"
  | "dizzy"
  | "rice";

export interface GalleryReactionSpec {
  id: GalleryReaction;
  label: string;
  hint: string;
  durationMs: number;
}

export const GALLERY_REACTIONS: GalleryReactionSpec[] = [
  {
    id: "slapLeft",
    label: "Left slap",
    hint: "Left click: she stays on her own side, turns toward the point, hops and swats it with her left hand.",
    durationMs: 1080,
  },
  {
    id: "slapRight",
    label: "Right slap",
    hint: "Right click: the mirrored right-hand backhand swat, turning toward the point instead of walking around you.",
    durationMs: 1140,
  },
  {
    id: "swipeUp",
    label: "Swipe up",
    hint: "Scroll up burst: a big swipe with the hand on the cursor's side and a little hop.",
    durationMs: 920,
  },
  {
    id: "swipeDown",
    label: "Swipe down",
    hint: "Scroll down burst: the same swipe sweeping downward with the other arm.",
    durationMs: 920,
  },
  {
    id: "catch",
    label: "Catch",
    hint: "Middle click: both hands scoop down and catch the point in front of her apron.",
    durationMs: 1120,
  },
  {
    id: "shoeThrow",
    label: "Shoe throw",
    hint: "A click too far to reach: she pops off one shoe and flings it at the distant point — it hits exactly where you clicked, falls straight down beneath the click (or settles right where it struck when you click below her), and stays there. Another far click flings her other shoe to its own spot.",
    durationMs: SHOE_THROW_DURATION_MS,
  },
  {
    id: "shoePickup",
    label: "Shoe pick-up",
    hint: "Back at a fallen shoe: she bends down, scoops it up, slips it back on and does a happy hop — after fetching the nearest one first if both are out.",
    durationMs: SHOE_PICKUP_DURATION_MS,
  },
  {
    id: "carry",
    label: "Grab & carry",
    hint: "Press and hold on her model: a little white hand pinches the top of her head between two fingers, hoists her off her feet to dangle and sway from your cursor, then lets go — she flops down with dizzy stars and pushes herself back up.",
    durationMs: 3400,
  },
  {
    id: "grab",
    label: "Grab & haul",
    hint: "Press and drag anywhere: she stands on the opposite side of the grip, grips the cursor with both hands, keeps both shoes planted side by side and leans back to haul it against the drag through all 360° of pull direction, then lets go, rebalances and settles.",
    durationMs: 2500,
  },
  {
    id: "steal",
    label: "Cursor steal",
    hint: "Playful idle prank (set its frequency in Behavior): once she is idly playing, she smirks, two-hand-grabs the stolen cursor and skips off to drop it somewhere random — and if you move it while she is carrying it, she tucks her hands behind her back and whistles innocently with floating notes.",
    durationMs: STEAL_DURATION_MS,
  },
  {
    id: "uppies",
    label: "Uppies",
    hint: "Playful idle request (set its frequency in Behavior) and right-click hold: she asks “Uppies?”, bounces happily while held, then skips around for three seconds when you let go.",
    durationMs: UPPIES_PREVIEW_DURATION_MS,
  },
  {
    id: "dizzy",
    label: "Dizzy",
    hint: "Circle her a few times: wobble with dizzy stars, plop onto her bum with a bounce, then sit there rocking, rolling her head and wiggling her feet with one of two animated dizzy faces picked at random for each spell — spiral eyes with a pink triangle mouth, or uneven swirls with a wavy mouth and blue sweat drops — before she tucks her feet under and gets up cutely.",
    durationMs: DIZZY_DURATION_MS,
  },
  {
    id: "rice",
    label: "Rice bowl",
    hint: "Playful idle request (set its frequency in Behavior): she lifts an empty blue whale bowl in both hands and looks up expectantly. One left click fills it with white rice — she hops happily, steadies the bowl, then eats six spoonfuls over ten seconds before tipping the empty bowl with a smile and a little heart.",
    durationMs: RICE_PREVIEW_DURATION_MS,
  },
];
