import { FEATURES } from "../features";
import type { Profile } from "../types";
import { freelance } from "./freelance";
import { gig } from "./gig";
import { withTaxTracking } from "../engine/rules";
import { withPlaidSnapshot } from "./plaid";
import { steady } from "./steady";
import { student } from "./student";

/** The personas as written, before any bank data: the source for `npm run seed:plaid`. */
export const PERSONA_SOURCES: Profile[] = [freelance, gig, steady, student];
/** Every persona, including parked ones (tests use this so parked logic stays covered), with bank data from Plaid Sandbox where there's a snapshot. */
export const ALL_DEMO_PROFILES: Profile[] = PERSONA_SOURCES.map((p) => withTaxTracking(withPlaidSnapshot(p)));
/** The personas the app shows. Students and the steady persona are parked (FEATURES). */
export const DEMO_PROFILES: Profile[] = ALL_DEMO_PROFILES.filter(
  (p) => (FEATURES.students || p.profileType !== "student") && (FEATURES.steadyDemo || p.profileType !== "steady"),
);
export const DEFAULT_PERSONA = "freelance";

export function getDemoProfile(slug: string): Profile | undefined {
  return DEMO_PROFILES.find((p) => p.slug === slug);
}
