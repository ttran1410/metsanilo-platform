import type { VisitPage, VisitSource } from "./page-visits";

/** What staff read for each counted page and source, in the report and its file. No database here, so the screen can use it too. */
export const VISIT_PAGE_NAMES: Record<VisitPage, string> = { HOME: "Home", RESERVE: "Reserve", REVIEWS: "Reviews", HOW_IT_WORKS: "How it works", ABOUT: "About us", WRITE_REVIEW: "Write a review", BECOME_A_PICKER: "Become a picker" };
export const VISIT_SOURCE_NAMES: Record<VisitSource, string> = { FACEBOOK: "Facebook", INSTAGRAM: "Instagram", WHATSAPP: "WhatsApp", SMS: "SMS", GOOGLE: "Google", OTHER_SITE: "Other sites", UNKNOWN: "Unknown", INSIDE: "Another page of the shop" };
