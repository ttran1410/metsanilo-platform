"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { CircleAlert, CircleCheck, Info } from "lucide-react";
import { appearanceName, defaultAppearance, isFinishedLook, newStorefrontLooks, sameAppearance, storefrontLook, type StorefrontAppearance, type StorefrontLookKey } from "@/domain/storefront-looks";
import { checkAdminConnection } from "../ui/admin-connection-bar";
import { AdminBadge, AdminButton } from "../ui/admin-controls";
import { AdminListState, usePhone } from "../ui/admin-list";
import { AdminNote, showAdminToast } from "../ui/admin-messages";
import { AdminDialog } from "../presentation";
import { StorefrontTabs, type StorefrontAccess } from "./storefront-tabs";
import { discardDraft, goBackTo, loadThemes, publishDraft, refusal, saveDraft, startTrying, themeMoment, type ThemeState, type ThemeVersion } from "./theme-requests";
import "../../[locale]/_looks/classic/themes.css";
import "../settings/settings.css";

type Question = { kind: "publish"; draftId: string; appearance: StorefrontAppearance } | { kind: "back"; version: ThemeVersion };
type Problem = { title: string; text: string };

const published = (state: ThemeState): StorefrontAppearance => ({ lookKey: state.publishedLook, themeKey: state.publishedTheme });
const BEFORE_REDESIGN = storefrontLook("classic").name;
const Live = () => <AdminBadge tone="good" icon={<CircleCheck aria-hidden="true" />}>Live</AdminBadge>;
/** Takes its colours from the shop's own styles. */
const Swatch = ({ appearance }: { appearance: StorefrontAppearance }) => <span className="ui-theme-swatch storefront" data-theme={appearance.themeKey} aria-hidden="true"><i /><i /><i /></span>;

/** Try a look and its themes, publish, and go back to an earlier choice (#956, #1140). */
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
  const [choosing, setChoosing] = useState<StorefrontAppearance | null>(null);
  const wanted = useRef<StorefrontAppearance | null>(null);
  /** The theme last chosen in each look, so it is there again when somebody compares looks. */
  const [lastTried, setLastTried] = useState<Partial<Record<StorefrontLookKey, StorefrontAppearance>>>({});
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

  async function choose(appearance: StorefrontAppearance) {
    setLastTried((tried) => ({ ...tried, [appearance.lookKey]: appearance }));
    wanted.current = appearance;
    setChoosing(appearance);
    if (saving.current) return;
    saving.current = true;
    setProblem(null);
    let now = state!;
    try {
      while (wanted.current) {
        const next: StorefrontAppearance = wanted.current;
        // The live one needs no draft.
        if (!sameAppearance(next, published(now))) now = await saveDraft(next);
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
    const target = asked.kind === "publish" ? asked.appearance : asked.version;
    const name = appearanceName(target);
    setAsking(true);
    setProblem(null);
    let now: ThemeState | null;
    let failure: unknown = null;
    try {
      now = asked.kind === "publish" ? await publishDraft(asked.draftId, asked.appearance) : await goBackTo(asked.version.id);
      setState(now);
    } catch (error) {
      failure = error;
      now = await look();
    }
    setAsking(false);
    setQuestion(null);
    if (!now) setProblem({ title: `It is not known if ${name} is live.`, text: "The shop did not answer. Trying again is safe." });
    // The answer can get lost after the work is done.
    else if (sameAppearance(published(now), target)) {
      const before = now.versions.find((version) => version.status === "SUPERSEDED" && !sameAppearance(version, target));
      showAdminToast(`${name} is live`, asked.kind === "publish" && before ? { label: "Undo", onClick: () => mounted.current ? setQuestion({ kind: "back", version: before }) : router.push("/admin/theme?view=history") } : undefined);
    } else setProblem({ title: `${name} is not live.`, text: refusal(failure) ?? (asked.kind === "publish" ? changedMeanwhile(now, target) : null) ?? "Nothing was changed. Try again." });
  }

  async function tryInShop() {
    setProblem(null);
    // Opened at once, because a browser blocks a tab that opens after waiting.
    const tab = window.open("", "_blank");
    try {
      await startTrying();
      if (tab) tab.location.href = "/fi"; else router.push("/fi");
    } catch (error) {
      tab?.close();
      setProblem({ title: "The shop did not open.", text: refusal(error) ?? "The shop did not answer. Try again." });
    }
  }

  const live = state && published(state);
  const liveName = live && appearanceName(live);
  const draft = state?.draft && !sameAppearance(state.draft, live!) ? state.draft : null;
  const shown = choosing ?? draft ?? live;
  const looks = newStorefrontLooks();
  const themes = shown ? storefrontLook(shown.lookKey).themes : [];
  const ready = draft !== null && choosing === null;
  const canPublish = ready && isFinishedLook(draft.lookKey);
  const publish = <AdminButton kind="main" aria-disabled={!canPublish || undefined} onClick={() => { if (canPublish) setQuestion({ kind: "publish", draftId: draft.id, appearance: draft }); }}>Publish</AdminButton>;
  const tryOut = view === "theme" && shown && !sameAppearance(shown, live!) ? { ready, onStart: () => void tryInShop() } : undefined;
  /** What a look shows when it is chosen: its last tried theme, the live one, or its first. */
  const inLook = (lookKey: StorefrontLookKey) => lastTried[lookKey] ?? (live?.lookKey === lookKey ? live : defaultAppearance(lookKey));

  return <main className="ui-theme" data-view={view}>
    {view === "theme" && draft && !choosing && <div className="ui-theme-banner"><AdminNote kind="blocking-warning" title="Not published." text={`Customers still see ${liveName}.${isFinishedLook(draft.lookKey) ? "" : ` ${storefrontLook(draft.lookKey).name} is not finished, so you can try it but not publish it yet.`}`} action={<AdminButton size="small" onClick={() => {
      // The button goes away.
      (choices.current?.querySelector<HTMLElement>(`[value="${live!.lookKey}"], [value="${live!.themeKey}"]`) ?? choices.current)?.focus();
      void choose(live!);
    }}>Discard</AdminButton>} /></div>}
    <div className="ui-theme-main">
      <StorefrontTabs current={view} access={access} tryOut={tryOut}>{view === "theme" && !phone && publish}</StorefrontTabs>
      {problem && <AdminNote kind="partial-failure" title={problem.title} text={problem.text} onClose={() => setProblem(null)} />}
      {!state ? notLoaded
        ? <AdminListState icon={<CircleAlert aria-hidden="true" />} tone="blocked" title="The themes did not load" text="Nothing was lost or changed. Check your connection and try again."><AdminButton kind="main" onClick={() => { setNotLoaded(false); void load(); }}>Try again</AdminButton></AdminListState>
        : <div className="ui-theme-loading" role="status"><span className="sr-only">Loading themes</span></div>
        : view === "theme" ? <Preview appearance={shown!} /> : <History state={state} onGoBack={(version) => setQuestion({ kind: "back", version })} />}
    </div>
    {view === "theme" && live && shown && <section ref={choices} tabIndex={-1} className="ui-theme-choice" aria-label={looks.length > 0 ? "Look and theme" : "Theme"}>
      {looks.length > 0 && <Choices name="look" title="Choose a look" text="Pick one to see it here. Customers see it only after you publish." options={looks.map((lookKey) => ({ appearance: inLook(lookKey), name: storefrontLook(lookKey).name, about: storefrontLook(lookKey).about, live: lookKey === live.lookKey, unfinished: !isFinishedLook(lookKey) }))} isShown={({ lookKey }) => lookKey === shown.lookKey} onChoose={choose} />}
      {themes.length > 1 && <Choices name="theme" options={themes.map(({ key, name }) => { const appearance = { lookKey: shown.lookKey, themeKey: key }; return { appearance, name, live: sameAppearance(appearance, live) }; })} isShown={(appearance) => sameAppearance(appearance, shown)} onChoose={choose}
        {...looks.length === 0 ? { title: "Choose a theme", text: "Pick one to see it here. Customers see it only after you publish." } : { title: `Theme in ${shown.lookKey === "classic" ? BEFORE_REDESIGN.toLowerCase() : storefrontLook(shown.lookKey).name}`, text: "Only colours that suit this look are here." }} />}
    </section>}
    {view === "theme" && phone && <div className="ui-settings-bar">{publish}</div>}
    {question?.kind === "publish" && <AdminDialog title={`Publish ${appearanceName(question.appearance)}?`} description="Every customer sees it at once. Reservations already started are not lost." busy={asking} cancelLabel="Not yet" onClose={() => setQuestion(null)} onSubmit={() => void answer(question)} actions={<AdminButton type="submit" kind="main" saving={asking}>Publish</AdminButton>}>
      <div className="ui-note ui-note-new"><Info aria-hidden="true" /><p>{`You can go back to ${liveName} in History.`}</p></div>
    </AdminDialog>}
    {question?.kind === "back" && <AdminDialog title={`Go back to ${versionName(question.version, state)}?`} description={`It was live until ${themeMoment(question.version.updatedAt)}.`} busy={asking} cancelLabel={`Keep ${liveName}`} onClose={() => setQuestion(null)} onSubmit={() => void answer(question)} actions={<AdminButton type="submit" kind="main" saving={asking}>Go back</AdminButton>}>
      <div className="ui-note ui-note-new"><Info aria-hidden="true" /><p>{`${liveName} stays in History.${draft ? ` ${appearanceName(draft)}, which is not published, is discarded.` : ""}`}</p></div>
    </AdminDialog>}
  </main>;
}

/** Not before a new look can be published: until then a theme in History is only an earlier theme. */
const isRedesigned = () => newStorefrontLooks().some(isFinishedLook);
/** The last line of History has its own name once there is a redesign. */
const versionName = (version: ThemeVersion, state: ThemeState | null) => isRedesigned() && version.id === state?.beforeRedesign?.id ? BEFORE_REDESIGN : appearanceName(version);

function changedMeanwhile(now: ThemeState, reviewed: StorefrontAppearance) {
  if (now.draft && !sameAppearance(now.draft, reviewed)) return `Somebody chose ${appearanceName(now.draft)} meanwhile. Check it, or choose ${appearanceName(reviewed)} again.`;
  return now.draft ? null : `Somebody published or discarded the choice meanwhile. Customers see ${appearanceName(published(now))}.`;
}

type Option = { appearance: StorefrontAppearance; name: string; about?: string; live: boolean; unfinished?: boolean };

function Choices({ name, title, text, options, isShown, onChoose }: { name: string; title: string; text: string; options: Option[]; isShown: (appearance: StorefrontAppearance) => boolean; onChoose: (appearance: StorefrontAppearance) => Promise<void> }) {
  const id = `${name}-choice-title`;
  return <>
    <header><h2 id={id}>{title}</h2><p>{text}</p></header>
    <div role="radiogroup" aria-labelledby={id}>{options.map(({ appearance, name: label, about, live, unfinished }) => {
      const value = name === "look" ? appearance.lookKey : appearance.themeKey;
      return <label key={value}>
        <input type="radio" name={name} value={value} checked={isShown(appearance)} onChange={() => void onChoose(appearance)} />
        <Swatch appearance={appearance} /><span><strong>{label}</strong>{about && <small>{about}</small>}</span>{live && <Live />}{unfinished && <AdminBadge icon={<Info aria-hidden="true" />}>Not finished</AdminBadge>}
      </label>;
    })}</div>
  </>;
}

/** The widths at which the shop's front page is drawn before it is made smaller. */
const PREVIEW_WIDTH = { phone: 390, computer: 1180 };

/** The shop's own front page in this look, smaller. It cannot be used: "Try in the shop" is for that. */
function Preview({ appearance }: { appearance: StorefrontAppearance }) {
  const frame = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const observer = new ResizeObserver(([{ contentRect }]) => setSize({ width: contentRect.width, height: contentRect.height }));
    observer.observe(frame.current!);
    return () => observer.disconnect();
  }, []);
  const width = size.width < 480 ? PREVIEW_WIDTH.phone : PREVIEW_WIDTH.computer;
  const scale = size.width / width;
  const src = `/fi?look-preview=${appearance.lookKey}.${appearance.themeKey}`;
  return <div ref={frame} className="ui-theme-preview" role="img" aria-label={`The shop in ${appearanceName(appearance)}`}>
    {/* A new frame for each choice, because a changed address would be a step for the Back button. */}
    {scale > 0 && <iframe key={src} src={src} title="" inert tabIndex={-1} style={{ width, height: size.height / scale, transform: `scale(${scale})` } satisfies CSSProperties} />}
  </div>;
}

function History({ state, onGoBack }: { state: ThemeState; onGoBack: (version: ThemeVersion) => void }) {
  const { versions, beforeRedesign } = state;
  const live = published(state);
  const redesigned = isRedesigned();
  if (versions.length === 0 && !redesigned) return <AdminListState icon={<CircleCheck aria-hidden="true" />} title={`${appearanceName(live)} is the first theme`} text="When you publish another one, you can go back to this one here." />;
  const line = (version: ThemeVersion) => {
    const { id, status, publishedAt, publishedByName, updatedAt } = version;
    const name = versionName(version, state);
    const last = name === BEFORE_REDESIGN;
    const isLive = status === "PUBLISHED";
    const by = publishedByName ? ` Published by ${publishedByName}.` : "";
    return <li key={id}>
      <Swatch appearance={version} />
      <div><strong>{name}</strong><p>{isLive ? `Since ${themeMoment(publishedAt!)}.${by}` : last ? `Until ${themeMoment(updatedAt)}.` : `${publishedAt ? `From ${themeMoment(publishedAt)} until ${themeMoment(updatedAt)}.` : `The first look of the shop, until ${themeMoment(updatedAt)}.`}${by}`}{last && " It is always here."}</p></div>
      {isLive ? <Live /> : !sameAppearance(version, live) && <AdminButton aria-label={`Go back to ${name}`} onClick={() => onGoBack(version)}>Go back</AdminButton>}
    </li>;
  };
  return <ul className="ui-theme-history">
    {versions.filter(({ id }) => !redesigned || id !== beforeRedesign?.id).map(line)}
    {redesigned && (beforeRedesign ? line(beforeRedesign) : <li><Swatch appearance={live} /><div><strong>{BEFORE_REDESIGN}</strong><p>It is always here.</p></div><Live /></li>)}
  </ul>;
}
