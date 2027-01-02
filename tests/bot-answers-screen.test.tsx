// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Like Next, useSearchParams follows pushState, replaceState and Back.
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  const listeners = new Set<() => void>();
  for (const name of ["pushState", "replaceState"] as const) {
    const original = window.history[name].bind(window.history);
    window.history[name] = (...args) => { original(...args); listeners.forEach((notify) => notify()); };
  }
  const subscribe = (notify: () => void) => { listeners.add(notify); window.addEventListener("popstate", notify); return () => { listeners.delete(notify); window.removeEventListener("popstate", notify); }; };
  return { useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)), usePathname: () => "/admin/inbox/bot-answers" };
});

import { Say } from "@/app/admin/inbox/bot-answers/bot-presentation";
import { BotAnswersWorkspace } from "@/app/admin/inbox/bot-answers/bot-answers-workspace";
import type { AnswerItem, MissedQuestion } from "@/app/admin/inbox/bot-answers/bot-requests";
import { AdminToastRegion } from "@/app/admin/ui/admin-messages";
import { shownText } from "./shown-text";

const answer = (key: string, kind: AnswerItem["kind"], question: string, values: Partial<AnswerItem> = {}): AnswerItem => ({
  key, kind, question: { fi: `${question} (fi)`, en: question }, answer: { fi: "", en: "" }, original: null, changed: false, missing: [], words: [], knownWords: [], enabled: true, version: 0, asked: 0, helped: 0, notHelped: 0, ...values,
});

let container: HTMLDivElement;
let root: Root;
let answers: AnswerItem[];
let missed: MissedQuestion[];
let writes: Array<{ request: string; body: Record<string, unknown> }>;
/** Answers instead of the server, by "METHOD path after chat/". Used once. */
let instead: Record<string, () => Response | Promise<Response>>;
const data = (value: unknown) => Response.json({ data: value });
const detail = (item: AnswerItem) => ({ ...item, shown: { fi: [{ kind: "text", text: item.answer.fi }], en: [{ kind: "text", text: item.answer.en }] } });

async function server(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const path = decodeURIComponent(new URL(String(input), "http://localhost").pathname).replace("/api/admin/chat/", "");
  const method = init?.method ?? "GET";
  const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
  if (method !== "GET") writes.push({ request: `${method} ${path}`, body });
  const planned = instead[`${method} ${path}`];
  if (planned) { delete instead[`${method} ${path}`]; return planned(); }
  if (method === "GET" && path === "topics") return data({ items: answers });
  if (method === "GET" && path === "unknown-questions") return data({ items: missed });
  if (path.startsWith("unknown-questions/")) { missed = missed.filter(({ id }) => !path.endsWith(id)); return data({ reached: null, taught: true }); }
  if (method === "POST" && path === "topics") {
    const created = answer(`custom:${body.idempotencyKey}`, "own", String(body.questionEn), { version: 1 });
    answers = [...answers, created];
    return data(detail(created));
  }
  const found = answers.find(({ key }) => path === `topics/${key}`)!;
  if (method === "PATCH") {
    if (body.expectedVersion !== found.version) return Response.json({ code: "STALE_VERSION", message: "Changed", detail: { changedFields: ["answerFi", "words"], updatedBy: "Aino Testi", updatedAt: null } }, { status: 409 });
    Object.assign(found, { version: found.version + 1, ...(body.enabled !== undefined && { enabled: body.enabled }) });
  }
  return data(detail(found));
}

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(5); });
async function open(query = "", canManage = true) {
  window.history.replaceState(null, "", `/admin/inbox/bot-answers${query}`);
  await act(async () => root.render(createElement("div", null, createElement("h1", { id: "ui-header-heading" }), createElement("div", { id: "ui-header-actions" }), createElement(BotAnswersWorkspace, { canManage }), createElement(AdminToastRegion))));
  await settle();
}
const text = (selector: string) => { const element = document.querySelector(selector); return element ? shownText(element) ?? "" : ""; };
const control = (label: string) => [...document.querySelectorAll<HTMLElement>("button, a")].findLast((item) => (item.getAttribute("aria-label") ?? shownText(item)) === label);
async function press(label: string) {
  expect(control(label), label).toBeDefined();
  await act(async () => control(label)!.click());
  await settle();
}
const field = (label: string) => document.getElementById([...document.querySelectorAll("label")].findLast((item) => shownText(item)?.startsWith(label))!.htmlFor) as HTMLInputElement;
async function type(label: string, value: string) {
  const input = field(label);
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
    input.dispatchEvent(new Event(input.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(HTMLElement.prototype, { showPopover() {}, hidePopover() {} });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  writes = []; instead = {};
  answers = [
    answer("price", "live", "What do the berries cost?"),
    answer("clean", "text", "Are the berries cleaned?", { answer: { fi: "Kyllä.", en: "Yes." }, original: { fi: "Kyllä.", en: "Yes." }, words: ["roska*"], version: 1 }),
    answer("custom:gift", "own", "Do you sell gift cards?", { answer: { fi: "Emme.", en: "" }, missing: ["en"], enabled: false, version: 1 }),
  ];
  missed = [{ id: "m1", text: "onko lahjakortteja", language: "fi", count: 2, firstDay: "2026-06-30", lastAskedAt: "2026-07-01T10:00:00.000Z", words: ["lahjakortteja"] }];
  vi.spyOn(window, "matchMedia").mockImplementation(() => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList);
  vi.spyOn(globalThis, "fetch").mockImplementation(server as typeof fetch);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Bot answers (#1206)", () => {
  it("keeps what was typed when a colleague saved first, shows theirs, and saves on top of it", async () => {
    await open("?open=clean");
    await press("Edit");
    await type("Answer in Finnish", "Puhdistamme ne.");
    Object.assign(answers[1], { version: 2, answer: { fi: "Ainon teksti.", en: "Yes." }, words: ["roska*", "lehti*"] });
    await press("Save");
    expect(field("Answer in Finnish").value).toBe("Puhdistamme ne.");
    expect(field("More words").value).toBe("roska*, lehti*");
    expect(text(".ui-dialog")).toContain("Aino Testi wrote: Ainon teksti.");
    await press("Save");
    // Only what this person changed goes out, on the colleague's version.
    expect(writes.at(-1)).toEqual({ request: "PATCH topics/clean", body: { answerFi: "Puhdistamme ne.", expectedVersion: 2 } });
    expect(document.querySelector(".ui-dialog")).toBeNull();
  });

  it("keeps the text still while it is saved, and takes an earlier try whose answer was lost as saved", async () => {
    await open("?open=clean");
    await press("Edit");
    await type("Answer in Finnish", "Puhdistamme ne.");
    instead["PATCH topics/clean"] = async () => {
      // Saved, but the answer never comes.
      Object.assign(answers[1], { version: 2, answer: { fi: "Puhdistamme ne.", en: "Yes." } });
      expect(field("Answer in Finnish").readOnly).toBe(true);
      throw new TypeError("offline");
    };
    await press("Save");
    expect(text(".ui-dialog")).toContain("We could not reach the shop.");
    expect(field("Answer in Finnish").readOnly).toBe(false);
    await press("Save");
    expect(document.querySelector(".ui-dialog")).toBeNull();
    expect(text(".ui-toast-region")).toContain("Saved.");
  });

  it("says that turning off failed also when another answer is open by then", async () => {
    await open("?open=clean");
    let refuse = () => {};
    instead["PATCH topics/clean"] = () => new Promise((done) => { refuse = () => done(Response.json({ code: "FORBIDDEN", message: "No" }, { status: 403 })); });
    await press("Turn off");
    await act(async () => document.querySelector<HTMLElement>('[data-row="price"]')!.click());
    refuse();
    await settle();
    expect(text(".ui-list-preview")).not.toContain("Not turned off.");
    expect(text("main")).toContain("Not turned off. “Are the berries cleaned?”: You no longer have the right to do this.");
  });

  it("leaves another question open, with its words, when the first one is gone", async () => {
    missed.push({ ...missed[0], id: "m2", text: "saako koiran tuoda", words: ["koiran"] });
    await open("?view=missed&open=m1");
    let answerNow = () => {};
    instead["POST unknown-questions/m1"] = () => new Promise((done) => { answerNow = () => { missed = missed.slice(1); done(data({ reached: null, taught: true })); }; });
    await press("Ignore");
    await act(async () => document.querySelector<HTMLElement>('[data-row="m2"]')!.click());
    await type("Words to save", "koira*");
    answerNow();
    await settle();
    expect(text(".ui-list-preview h2")).toBe("saako koiran tuoda");
    expect(field("Words to save").value).toBe("koira*");
  });

  it("asks before it leaves a question with a choice that is not saved (#1518)", async () => {
    missed.push({ ...missed[0], id: "m2", text: "saako koiran tuoda", words: ["koiran"] });
    await open("?view=missed&open=m1");
    const row = () => act(async () => document.querySelector<HTMLElement>('[data-row="m2"]')!.click());
    await type("Words to save", "lahja*");
    await row();
    expect(text(".ui-dialog")).toContain("Leave without saving?");
    await press("Keep writing");
    expect(text(".ui-list-preview h2")).toBe("onko lahjakortteja");
    expect(field("Words to save").value).toBe("lahja*");
    await row();
    await press("Discard it");
    expect(text(".ui-list-preview h2")).toBe("saako koiran tuoda");
    expect(field("Words to save").value).toBe("");
    expect(writes).toEqual([]);
  });

  it("does not ask about a choice when a new answer took the question (#1518)", async () => {
    await open("?view=missed&open=m1");
    await type("Words to save", "lahja*");
    await press("New answer");
    await type("Question in English", "Gift cards?");
    instead["POST topics"] = () => { const created = answer("custom:new", "own", "Gift cards?", { version: 1 }); answers = [...answers, created]; return data(detail(created)); };
    await press("Save");
    expect(text("main") + text(".ui-dialog")).not.toContain("Leave without saving?");
    expect(text(".ui-list-preview")).toContain("Gift cards?");
  });

  it("offers no field for the facts of a live answer", async () => {
    await open("?open=price");
    await press("Edit");
    expect([...document.querySelectorAll(".ui-dialog label")].map((label) => shownText(label))).toEqual(["Extra sentence in Finnish", "Extra sentence in English", "More words that lead here", "The bot uses this answer"]);
  });

  it("starts a new answer from a missed question with empty fields, and a second try makes no second answer", async () => {
    await open("?view=missed&open=m1");
    await press("New answer");
    expect(text(".ui-dialog")).toContain("onko lahjakortteja");
    expect([...document.querySelectorAll<HTMLInputElement>(".ui-dialog input:not([type=checkbox]), .ui-dialog textarea")].map(({ value }) => value)).toEqual(["", "", "", "", ""]);
    await type("Question in English", "Gift cards?");
    instead["POST topics"] = () => Promise.reject(new TypeError("offline"));
    await press("Save");
    expect(text(".ui-dialog")).toContain("We could not reach the shop.");
    expect(field("Question in English").value).toBe("Gift cards?");
    await press("Save");
    expect(writes.map(({ request }) => request)).toEqual(["POST topics", "POST topics"]);
    expect(writes[0].body).toMatchObject({ unknownQuestionId: "m1", questionEn: "Gift cards?" });
    expect(writes[1].body).toEqual(writes[0].body);
    expect(text(".ui-list-preview")).toContain("Gift cards?");
  });

  it("teaches the ticked words, and says so when the question still leads elsewhere", async () => {
    await open("?view=missed&open=m1");
    await press("Save");
    expect(writes).toEqual([]);
    expect(text(".ui-list-preview")).toContain("Choose an answer.");
    await type("Which answer fits?", "clean");
    await act(async () => document.querySelector<HTMLInputElement>(".ui-bot-words input")!.click());
    instead["POST unknown-questions/m1"] = () => { missed = []; return data({ reached: "What do the berries cost?", taught: false }); };
    await press("Save");
    expect(writes).toEqual([{ request: "POST unknown-questions/m1", body: { action: "TEACH", key: "clean", words: ["lahjakortteja"] } }]);
    expect(text("main")).toContain("The question still leads to “What do the berries cost?”.");
    await press("Open the answer");
    expect(text(".ui-list-preview")).toContain("Are the berries cleaned?");
    expect(document.activeElement).toBe(document.querySelector(".ui-list-preview h2"));
  });

  it("does not turn on an answer with a language missing", async () => {
    await open("?open=custom:gift");
    await press("Turn on");
    expect(writes).toEqual([]);
    expect(text(".ui-list-preview")).toContain("The question or the answer is missing in English.");
  });

  it("only shows the answers and questions to somebody who may not change them", async () => {
    await open("?open=clean", false);
    expect(text("main")).toContain("You can look, but not change");
    expect(["Edit", "Turn off", "New answer"].map(control)).toEqual([undefined, undefined, undefined]);
    expect(control("Try a question")).toBeDefined();
    await open("?view=missed&open=m1", false);
    expect(text(".ui-list-preview")).toContain("onko lahjakortteja");
    expect(["Save", "New answer", "Ignore"].map(control)).toEqual([undefined, undefined, undefined]);
  });
});

it("shows staff the same words for a paused berry as the customer reads (#1463)", () => {
  const berries = [{ kind: "berries" as const, items: [{ productId: "blue", name: "Bilberry", imageUrl: null, priceCents: 4700, volumeMl: 10_000, state: "paused" as const }] }];
  const said = (["fi", "en"] as const).map((locale) => renderToStaticMarkup(createElement(Say, { blocks: berries, locale })));
  expect([said[0].includes("Varaukset tauolla"), said[1].includes("Reservations paused")]).toEqual([true, true]);
});
