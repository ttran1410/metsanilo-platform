import { Inter } from "next/font/google";

/** Only the redesigned parts use Inter, so the browser fetches it when one is on the page. */
export const adminFont = Inter({ variable: "--ui-font", display: "swap", preload: false });
