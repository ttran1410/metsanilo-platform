/** The words of a picker that the admin's screens share with the server. Nothing here reads the database. */

export const PICKER_STATUSES = ["NEW", "CALLED", "TEAM", "DECLINED"] as const;
export type PickerStatus = (typeof PICKER_STATUSES)[number];
export const PICKER_EXPERIENCES = ["OFTEN", "SOMETIMES", "NEVER"] as const;
export type PickerExperience = (typeof PICKER_EXPERIENCES)[number];
/** When a person can come: each is a column of its own, so the list can filter by it. */
export const PICKER_TIMES = ["weekdays", "evenings", "weekends"] as const;
export type PickerTime = (typeof PICKER_TIMES)[number];
/** The tabs of the list. To decide is everybody who still waits for a yes or a no. */
export const PICKER_VIEWS = ["all", "decide", "team", "declined"] as const;
export type PickerView = (typeof PICKER_VIEWS)[number];

/** How long the privacy notice keeps somebody who never joined the team, and somebody who left it (#1187). */
export const APPLICATION_KEPT_MONTHS = 12;
export const FORMER_TEAM_KEPT_MONTHS = 24;

/**
 * The hidden field of the shop's form that only a robot fills in (#1186). A name that no browser fills in by itself,
 * such as `website` or `email` would be, so a real person is never thanked for nothing.
 */
export const PICKER_TRAP_FIELD = "berryBasketCode";
