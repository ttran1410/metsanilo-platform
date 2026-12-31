"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CircleAlert, CircleCheck, Info } from "lucide-react";
import type { StorefrontThemeKey } from "@/domain/storefront-themes";
import { checkAdminConnection } from "../ui/admin-connection-bar";
import { AdminBadge, AdminButton } from "../ui/admin-controls";
import { AdminHeaderActions } from "../ui/admin-header-actions";
import { AdminListState, usePhone } from "../ui/admin-list";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import { AdminDialog } from "../presentation";
import { StorefrontTabs, type StorefrontAccess } from "./storefront-tabs";
import { discardDraft, goBackTo, loadThemes, publishDraft, refusal, saveDraft, THEME_NAMES, themeMoment, type ThemeState, type ThemeVersion } from "./theme-requests";
import "../../[locale]/_looks/classic/themes.css";
import "../settings/settings.css";

type Question = { kind: "publish"; draftId: string; themeKey: StorefrontThemeKey } | { kind: "back"; version: ThemeVersion };
type Problem = { title: string; text: string };

const THEME_KEYS = Object.keys(THEME_NAMES) as StorefrontThemeKey[];
const Live = () => <AdminBadge tone="good" icon={<CircleCheck aria-hidden="true" />}>Live</AdminBadge>;
/** Takes its colours from the shop's own styles. */
const Swatch = ({ theme }: { theme: StorefrontThemeKey }) => <span className="ui-theme-swatch storefront" data-theme={theme} aria-hidden="true"><i /><i /><i /></span>;

/** Try a theme, publish it, and go back to an earlier one (#956). */
export function StorefrontTheme({ view, access }: { view: "theme" | "history"; access: StorefrontAccess }) {
  const router = useRouter();
  const phone = usePhone();
  const [state, setState] = useState<ThemeState | null>(null);
  const [notLoaded, setNotLoaded] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  // A message belongs to the tab where it happened.
  const [problemView, setProblemView] = useState(view);
  if (problemView !== view) { setProblemView(view); setProblem(null); }
  const [asking, setAsking] = useState(false);
  /** The choice on the screen while it is being saved. Arrow keys can choose faster than the server answers, so only the last one counts. */
  const [choosing, setChoosing] = useState<StorefrontThemeKey | null>(null);
  const wanted = useRef<StorefrontThemeKey | null>(null);
  const saving = useRef(false);
  const mounted = useRef(false);
  const choices = useRef<HTMLDivElement>(null);

  const load = useCallback(() => loadThemes().then((next) => { setState(next); setNotLoaded(false); }, () => setNotLoaded(true)), []);
  useEffect(() => {
    mounted.current = true;
    const timer = window.setTimeout(() => void load(), 0);
    return () => { mounted.current = false; window.clearTimeout(timer); };
  }, [load]);

  /** What is there now, after a request without a good answer. */
  async function look() {
    try {
      const now = await loadThemes();
      setState(now);
      return now;
    } catch {
      void checkAdminConnection();
      return null;
    }
  }

  async function choose(themeKey: StorefrontThemeKey) {
    wanted.current = themeKey;
    setChoosing(themeKey);
    if (saving.current) return;
    saving.current = true;
    setProblem(null);
    let now = state!;
    try {
      while (wanted.current) {
        const next: StorefrontThemeKey = wanted.current;
        // The live theme needs no draft.
        if (next !== now.publishedTheme) now = await saveDraft(next);
        else if (now.draft) now = await discardDraft(now.draft.id);
        if (wanted.current === next) wanted.current = null;
      }
      setState(now);
    } catch (error) {
      wanted.current = null;
      const found = await look();
      setProblem({ title: "Your choice was not saved.", text: refusal(error) ?? (found ? "The page shows what is there now. Choose again." : "The shop did not answer. Choose again.") });
    } finally {
      saving.current = false;
      setChoosing(null);
    }
  }

  async function answer(asked: Question) {
    const target = asked.kind === "publish" ? asked.themeKey : asked.version.themeKey;
    const name = THEME_NAMES[target];
    setAsking(true);
    setProblem(null);
    let now: ThemeState | null;
    let failure: unknown = null;
    try {
      now = asked.kind === "publish" ? await publishDraft(asked.draftId, asked.themeKey) : await goBackTo(asked.version.id);
      setState(now);
    } catch (error) {
      failure = error;
      now = await look();
    }
    setAsking(false);
    setQuestion(null);
    if (!now) setProblem({ title: `It is not known if ${name} is live.`, text: "The shop did not answer. Trying again is safe." });
    // The answer can get lost after the work is done.
    else if (now.publishedTheme === target) {
      const before = now.versions.find(({ status, themeKey }) => status === "SUPERSEDED" && themeKey !== target);
      showAdminToast(`${name} is live`, asked.kind === "publish" && before ? { label: "Undo", onClick: () => mounted.current ? setQuestion({ kind: "back", version: before }) : router.push("/admin/theme?view=history") } : undefined);
    } else setProblem({ title: `${name} is not live.`, text: refusal(failure) ?? (asked.kind === "publish" ? changedMeanwhile(now, target) : null) ?? "Nothing was changed. Try again." });
  }

  const draft = state?.draft && state.draft.themeKey !== state.publishedTheme ? state.draft : null;
  const shown = choosing ?? draft?.themeKey ?? state?.publishedTheme;
  const live = state && THEME_NAMES[state.publishedTheme];
  const canPublish = draft !== null && choosing === null;
  const publish = <AdminButton kind="main" aria-disabled={!canPublish || undefined} onClick={() => { if (canPublish) setQuestion({ kind: "publish", draftId: draft.id, themeKey: draft.themeKey }); }}>Publish theme</AdminButton>;
  const trying = shown && shown !== state?.publishedTheme ? shown : undefined;

  return <main className="ui-theme" data-view={view}>
    {view === "theme" && draft && !choosing && <div className="ui-theme-banner"><AdminNote kind="blocking-warning" title="Not published." text={`Customers still see ${live}.`} action={<AdminButton size="small" onClick={() => {
      // The button goes away.
      choices.current?.querySelector<HTMLElement>(`[value="${state!.publishedTheme}"]`)?.focus();
      void choose(state!.publishedTheme);
    }}>Discard</AdminButton>} /></div>}
    <div className="ui-theme-main">
      <StorefrontTabs current={view} access={access} trying={view === "theme" ? trying : undefined} />
      {view === "theme" && !phone && <AdminHeaderActions>{publish}</AdminHeaderActions>}
      {problem && <AdminNote kind="partial-failure" title={problem.title} text={problem.text} onClose={() => setProblem(null)} />}
      {!state ? notLoaded
        ? <AdminListState icon={<CircleAlert aria-hidden="true" />} tone="blocked" title="The themes did not load" text="Nothing was lost or changed. Check your connection and try again."><AdminButton kind="main" onClick={() => { setNotLoaded(false); void load(); }}>Try again</AdminButton></AdminListState>
        : <div className="ui-theme-loading" role="status"><span className="sr-only">Loading themes</span></div>
        : view === "theme" ? <Preview theme={shown!} /> : <History state={state} onGoBack={(version) => setQuestion({ kind: "back", version })} />}
    </div>
    {view === "theme" && state && <section className="ui-theme-choice" aria-labelledby="theme-choice-title">
      <header><h2 id="theme-choice-title">Choose a theme</h2><p>Pick one to see it here. Customers see it only after you publish.</p></header>
      <div ref={choices} role="radiogroup" aria-labelledby="theme-choice-title">{THEME_KEYS.map((key) => <label key={key}>
        <input type="radio" name="theme" value={key} checked={key === shown} onChange={() => void choose(key)} />
        <Swatch theme={key} /><strong>{THEME_NAMES[key]}</strong>{key === state.publishedTheme && <Live />}
      </label>)}</div>
    </section>}
    {view === "theme" && phone && <div className="ui-settings-bar">{publish}</div>}
    {question?.kind === "publish" && <AdminDialog title={`Publish ${THEME_NAMES[question.themeKey]}?`} description="Every customer sees it at once." busy={asking} cancelLabel="Not yet" onClose={() => setQuestion(null)} onSubmit={() => void answer(question)} actions={<AdminButton type="submit" kind="main" saving={asking}>Publish theme</AdminButton>}>
      <div className="ui-note ui-note-new"><Info aria-hidden="true" /><p>{`You can go back to ${live} in History.`}</p></div>
    </AdminDialog>}
    {question?.kind === "back" && <AdminDialog title={`Go back to ${THEME_NAMES[question.version.themeKey]}?`} description={`It was live until ${themeMoment(question.version.updatedAt)}.`} busy={asking} cancelLabel={`Keep ${live}`} onClose={() => setQuestion(null)} onSubmit={() => void answer(question)} actions={<AdminButton type="submit" kind="main" saving={asking}>Go back</AdminButton>}>
      <div className="ui-note ui-note-new"><Info aria-hidden="true" /><p>{`${live} stays in History.${draft ? ` ${THEME_NAMES[draft.themeKey]}, which is not published, is discarded.` : ""}`}</p></div>
    </AdminDialog>}
  </main>;
}

function changedMeanwhile(now: ThemeState, reviewed: StorefrontThemeKey) {
  if (now.draft && now.draft.themeKey !== reviewed) return `Somebody chose ${THEME_NAMES[now.draft.themeKey]} meanwhile. Check it, or choose ${THEME_NAMES[reviewed]} again.`;
  return now.draft ? null : `Somebody published or discarded the choice meanwhile. Customers see ${THEME_NAMES[now.publishedTheme]}.`;
}

/** The start of the shop's front page, with its real colours and example text. */
function Preview({ theme }: { theme: StorefrontThemeKey }) {
  return <div className="ui-theme-preview storefront" data-theme={theme} role="img" aria-label={`The shop in ${THEME_NAMES[theme]}`}>
    <div><strong>Metsänilo</strong><span>Suomeksi, English</span></div>
    <div><strong>Tuoreita metsämarjoja suoraan poimijalta</strong><p>Paikallinen sato, selkeä varaus ja maksu vasta noudettaessa.</p><span>Varaa marjoja</span></div>
    <div><span>Seuraava nouto</span><strong>Huomenna, 42 l jäljellä</strong></div>
  </div>;
}

function History({ state: { versions, publishedTheme }, onGoBack }: { state: ThemeState; onGoBack: (version: ThemeVersion) => void }) {
  if (versions.length === 0) return <AdminListState icon={<CircleCheck aria-hidden="true" />} title={`${THEME_NAMES[publishedTheme]} is the first theme`} text="When you publish another one, you can go back to this one here." />;
  return <ul className="ui-theme-history">{versions.map((version) => {
    const { id, themeKey, status, publishedAt, publishedByName, updatedAt } = version;
    const name = THEME_NAMES[themeKey];
    const live = status === "PUBLISHED";
    const by = publishedByName ? ` Published by ${publishedByName}.` : "";
    return <li key={id}>
      <Swatch theme={themeKey} />
      <div><strong>{name}</strong><p>{live ? `Since ${themeMoment(publishedAt!)}.` : publishedAt ? `From ${themeMoment(publishedAt)} until ${themeMoment(updatedAt)}.` : `The first look of the shop, until ${themeMoment(updatedAt)}.`}{by}</p></div>
      {live ? <Live /> : themeKey !== publishedTheme && <AdminButton aria-label={`Go back to ${name}`} onClick={() => onGoBack(version)}>Go back</AdminButton>}
    </li>;
  })}</ul>;
}
