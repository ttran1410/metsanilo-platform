import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowDown, ArrowRight, ArrowUpRight, BadgeCheck, CalendarDays, CreditCard, Leaf, Mail, PackageOpen, Phone, Truck } from "lucide-react";
import { db } from "@/db/client";
import { getPublicCatalog } from "@/domain/availability";
import { formatPhone } from "@/domain/phone-number";
import { formatEuros, formatLitres, formatStorefrontDate, isLocale, type Locale } from "@/lib/format";
import { copy } from "@/lib/i18n";
import { addCalendarDays, suggestedFulfillmentDate } from "@/lib/calendar-date";
import type { PublicProduct } from "./order-form";
import { ProductGallery } from "./product-gallery";
import { PausedNotice } from "./paused-notice";
import { LocaleDocument } from "./locale-document";
import { MobileNav } from "./mobile-nav";
import { getReviewRollup, listFeaturedReviews } from "@/domain/reviews";
import { resolveStorefrontTheme, isStorefrontThemeKey } from "@/domain/storefront-themes";
import { HighlightReviews, type FeaturedReviewItem } from "./reviews/highlight-reviews";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** `seasonEnded`: staff completed or archived the last harvest, maybe before its last day (#784). */
type HomeProduct = PublicProduct & { seasonEnded?: boolean; /** Off: only staff take orders for it, so its card asks customers to get in touch (#745). */ reservable: boolean };

type AvailabilityStatus = "paused" | "upcoming" | "available" | "ask" | "batches_updating" | "season_ended";

const availabilityLabels: Record<Locale, Record<AvailabilityStatus, (fromDateFormatted?: string) => string>> = {
  fi: {
    paused: () => "Varaukset tauolla",
    upcoming: (fromDate) => fromDate ? `Sato alkaa ${fromDate}` : "Sato alkaa pian",
    available: () => "Saatavilla",
    ask: () => "Kysy meiltä",
    batches_updating: () => "Uusia satoeriä päivitetään",
    season_ended: () => "Saatavuus päättynyt tältä kaudelta",
  },
  en: {
    paused: () => "Reservations paused",
    upcoming: (fromDate) => fromDate ? `Season starts ${fromDate}` : "Season starts soon",
    available: () => "Available",
    ask: () => "Ask us",
    batches_updating: () => "New harvest batches updating",
    season_ended: () => "Seasonal availability ended",
  },
};

function getAvailabilityStatus(product: HomeProduct, locale: Locale, today: string, paused: boolean, volumeMl?: number): { status: AvailabilityStatus; fromDateFormatted?: string } {
  if (paused) return { status: "paused" };

  const from = product.availableFrom;
  const through = product.availableThrough;

  if (from && today < from) {
    return { status: "upcoming", fromDateFormatted: formatStorefrontDate(from, locale, { day: "numeric", month: "numeric" }) };
  }

  if (product.seasonEnded || (through && today > through)) {
    return { status: "season_ended" };
  }

  const hasOpenCapacity = product.dates.some(
    (date) => date.acceptsOrders && !date.soldOut && (volumeMl === undefined || date.remainingMl >= volumeMl)
  );

  if (hasOpenCapacity) {
    return { status: product.reservable ? "available" : "ask" };
  }

  return { status: "batches_updating" };
}

export default async function ShopPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ "theme-preview"?: string }> }) {
  const { locale: rawLocale } = await params;
  if (!isLocale(rawLocale)) notFound();
  const locale: Locale = rawLocale;
  const t = copy[locale];
  const data = await getPublicCatalog(db());
  const query = await searchParams;
  const otherLocale = locale === "fi" ? "en" : "fi";

  if (!data) {
    return <main className="shell py-12"><div className="card">{locale === "fi" ? "Kauppaa ei ole määritetty." : "Shop is not configured."}</div></main>;
  }

  const productMap = new Map<string, HomeProduct>();
  for (const row of data.rows) {
    if (!row.product.showOnHomepage) continue;
    let product = productMap.get(row.product.id);
    if (!product) {
      product = {
        id: row.product.id,
        name: locale === "fi" ? row.product.nameFi : row.product.nameEn,
        description: locale === "fi" ? row.product.descriptionFi : row.product.descriptionEn,
        // After the shared-seasons cutover the labels follow the current or next orderable harvest window (#483).
        availableFrom: data.saleWindows ? data.saleWindows[row.product.id]?.startDate : row.product.availableFrom,
        availableThrough: data.saleWindows ? data.saleWindows[row.product.id]?.endDate : row.product.availableThrough,
        seasonEnded: data.saleWindows?.[row.product.id]?.ended,
        media: data.media.filter((image) => image.productId === row.product.id).map((image) => ({ id: image.id, url: image.url, alt: locale === "fi" ? image.altFi : image.altEn, isPrimary: image.isPrimary })),
        packages: [],
        dates: [],
        reservable: row.product.showOnReserve,
      };
      productMap.set(row.product.id, product);
    }
    if (!product.packages.some((item) => item.id === row.package.id)) {
      product.packages.push({
        id: row.package.id,
        label: locale === "fi" ? row.package.labelFi : row.package.labelEn,
        volumeMl: row.package.volumeMl,
        priceCents: row.package.priceCents,
        isDefault: row.package.isDefault,
        sortOrder: row.package.sortOrder,
      });
    }
    const availabilityRow = row.availability;
    if (availabilityRow && !product.dates.some((item) => item.date === availabilityRow.businessDate)) {
      product.dates.push({
        date: availabilityRow.businessDate,
        remainingMl: availabilityRow.capacityMl - availabilityRow.reservedMl,
        acceptsOrders: availabilityRow.acceptsOrders,
        soldOut: availabilityRow.manualSoldOut || availabilityRow.capacityMl === availabilityRow.reservedMl,
      });
    }
  }

  const paused = !data.shop.active;
  const shopName = locale === "fi" ? data.shop.nameFi : data.shop.nameEn;
  const products = [...productMap.values()];
   const publishedReviews = data.shop.reviewsVisible ? await listFeaturedReviews(db(), 3, locale) : [];
  const rollup = await getReviewRollup(db());
  const contactHref = data.shop.contactPhone || data.shop.contactEmail ? "#contact" : undefined;
  const reservable = products.filter((product) => product.reservable);
  const nextPickupDates = reservable.flatMap((product) => product.dates.filter((date) => date.acceptsOrders && !date.soldOut).map((date) => date.date)).filter((date, index, dates) => dates.indexOf(date) === index).sort();
  const tomorrowIso = addCalendarDays(data.today, 1);
  const nextPickupDate = paused ? undefined : suggestedFulfillmentDate(nextPickupDates, data.today);
  const nextPickupLabel = nextPickupDate ? `${nextPickupDate === tomorrowIso ? (locale === "fi" ? "Huomenna" : "Tomorrow") : formatStorefrontDate(nextPickupDate, locale)}` : (locale === "fi" ? "Ei noutopäivää saatavilla" : "No pickup date available");
  const nextPickupRemainingMl = nextPickupDate ? reservable.reduce((total, product) => total + (product.dates.find((date) => date.date === nextPickupDate && date.acceptsOrders && !date.soldOut)?.remainingMl ?? 0), 0) : 0;
  const nextPickupCapacityLabel = nextPickupDate ? `${formatLitres(nextPickupRemainingMl, locale)} l ${locale === "fi" ? "jäljellä" : "remaining"}` : "";
  const heroImage = products.flatMap((product) => product.media).find((image) => image.isPrimary) ?? products[0]?.media[0];
  const seasonYear = Number(data.today.slice(0, 4));
  const promiseItems = [
    { Icon: Leaf, label: locale === "fi" ? "Suoraan Satakunnan metsistä" : "Direct from Satakunta forests" },
    { Icon: Truck, label: locale === "fi" ? "Poimittu ja toimitettu samana päivänä" : "Picked and delivered the same day" },
    { Icon: CreditCard, label: locale === "fi" ? "Ei ennakkomaksua" : "No prepayment" },
  ];
  const theme = isStorefrontThemeKey(query["theme-preview"])
    ? query["theme-preview"]
    : resolveStorefrontTheme(data.shop.storefrontTheme);
  return (
    <main className="storefront" data-theme={theme}>
      <LocaleDocument locale={locale} />
      <header className="storefront-header">
        <div className="shell storefront-nav">
          <Link className="brand-lockup" href={`/${locale}`} aria-label={`${shopName} — ${locale === "fi" ? "etusivu" : "home"}`}>
            <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
            <span><strong>METSÄNILO</strong></span>
          </Link>
          <nav className="storefront-nav-links" aria-label={locale === "fi" ? "Päävalikko" : "Main navigation"}>
            <Link className="nav-link-active" href={`/${locale}`}>{locale === "fi" ? "Etusivu" : "Home"}</Link>
            <Link href={`/${locale}/reserve`}>{locale === "fi" ? "Varaa marjoja" : "Reserve berries"}</Link>
            {data.shop.howItWorksVisible && <Link href={`/${locale}/how-it-works`}>{locale === "fi" ? "Miten toimii" : "How it works"}</Link>}
            {data.shop.reviewsVisible && <Link href={`/${locale}/reviews`}>{locale === "fi" ? "Arvostelut" : "Reviews"}</Link>}
            {data.shop.aboutUsVisible && <Link href={`/${locale}/about`}>{locale === "fi" ? "Meistä" : "About us"}</Link>}
          </nav>
          <MobileNav locale={locale} active="home" reviewsVisible={data.shop.reviewsVisible} howItWorksVisible={data.shop.howItWorksVisible} aboutUsVisible={data.shop.aboutUsVisible} />
          <Link className="locale-switch" href={`/${otherLocale}`} hrefLang={otherLocale}>
            {t.switchLocale}<ArrowUpRight aria-hidden="true" />
          </Link>
        </div>
      </header>

      {paused && <PausedNotice locale={locale} phone={data.shop.contactPhone} email={data.shop.contactEmail} />}

      <section className="storefront-hero" aria-labelledby="hero-title">
        <div className="hero-copy">
          <p className="eyebrow">{locale === "fi" ? "Satakunnan luonnonmarjat" : "Satakunta wild berries"}</p>
          <h1 id="hero-title">{locale === "fi" ? "Tuoreita metsämarjoja" : "Fresh wild berries"}<br />{locale === "fi" ? "suoraan poimijalta" : "straight from the picker"}</h1>
          <p className="hero-lede">{locale === "fi" ? "Tilaa puhdistetut 100 % suomalaiset metsämustikat ja puolukat. Nouto Porin torilta tai kotiintoimitus Satakunnan alueella." : "Order cleaned 100% Finnish wild blueberries and lingonberries. Pickup from Pori market or home delivery in Satakunta."}</p>

          <div className="hero-highlights" aria-label={locale === "fi" ? "Tärkeät tiedot" : "Key information"}>
            <span className="highlight-chip"><span>100%</span><strong>{locale === "fi" ? "Kotimaista" : "Finnish"}</strong></span>
            {!paused && <span className="highlight-chip highlight-chip-availability"><CalendarDays aria-hidden="true" />{locale === "fi" ? "Seuraava nouto" : "Next pickup"}: <strong>{nextPickupLabel}</strong></span>}
            {nextPickupCapacityLabel && <span className="highlight-chip highlight-chip-availability"><PackageOpen aria-hidden="true" /><strong>{formatLitres(nextPickupRemainingMl, locale)} l</strong> {locale === "fi" ? "jäljellä" : "remaining"}</span>}
            <span className="highlight-chip"><BadgeCheck aria-hidden="true" />{locale === "fi" ? "Maksu noudettaessa tai toimitettaessa" : "Pay at pickup or delivery"}</span>
          </div>

          <div className="hero-actions">
            {!paused && <Link className="btn btn-light hero-primary-cta" href={`/${locale}/reserve`}>{locale === "fi" ? "Varaa marjoja" : "Reserve berries"}<ArrowRight aria-hidden="true" /></Link>}
            <a className="btn btn-hero-secondary" href="#catalog">{locale === "fi" ? "Katso valikoima" : "Explore harvest"}<ArrowDown aria-hidden="true" /></a>
          </div>
        </div>

        <div className="hero-visual" aria-hidden={!heroImage}>
          {heroImage ? <Image src={heroImage.url} alt={heroImage.alt || (locale === "fi" ? "Tuoreita puhdistettuja metsämarjoja Satakunnasta" : "Fresh cleaned wild berries from Satakunta")} fill priority loading="eager" unoptimized sizes="(max-width: 960px) 100vw, 48vw" /> : <div className="hero-placeholder"><span>M</span></div>}
          <div className="harvest-seal"><span>{locale === "fi" ? "Kauden" : "Seasonal"}</span><strong>{locale === "fi" ? "SATO" : "HARVEST"}</strong><span>{seasonYear}</span></div>
          <p className="hero-caption">{locale === "fi" ? "Puhdistettu ja valmis pakastettavaksi" : "Cleaned and ready for freezing"}</p>
          <div className="harvest-band" role="region" aria-label={locale === "fi" ? "Satotilanne" : "Harvest status"}>
            <div className="harvest-band-edge" aria-hidden="true" />
            <div className="harvest-band-item">
              <span>{locale === "fi" ? "Poimittu" : "Harvested"}:</span>
              <strong>{locale === "fi" ? "Päivittäin Satakunnasta" : "Daily from Satakunta"}</strong>
            </div>
            {nextPickupDate && (
              <div className="harvest-band-item">
                <span>{locale === "fi" ? "Nouto" : "Pickup"}:</span>
                <strong>{nextPickupLabel}</strong>
              </div>
            )}
            {nextPickupRemainingMl > 0 && (
              <div className="harvest-band-item">
                <span>{locale === "fi" ? "Jäljellä" : "Remaining"}:</span>
                <strong>{formatLitres(nextPickupRemainingMl, locale)} l</strong>
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="promise-strip" aria-label={locale === "fi" ? "Metsänilon lupaus" : "The Metsänilo promise"}>
        <div className="shell">
          {promiseItems.map(({ Icon, label }) => <p key={label}><Icon aria-hidden="true" />{label}</p>)}
        </div>
      </section>

      <section id="catalog" className="shell storefront-section catalog-section" aria-labelledby="catalog-title">
        <div className="section-heading">
          <div><p className="eyebrow">{locale === "fi" ? "Tämän hetken sato" : "This season's harvest"}</p><h2 id="catalog-title">{paused ? (locale === "fi" ? "Marjat ja hinnat" : "Berries and prices") : locale === "fi" ? "Valitse omasi" : "Choose yours"}</h2></div>
          <p>{paused ? (locale === "fi" ? "Tästä näet marjat ja hinnat. Verkossa ei voi juuri nyt varata." : "Here are our berries and prices. You cannot reserve online right now.") : locale === "fi" ? "Saatavuus päivittyy varauksien mukaan. Valitse sopiva pakkaus ja tarkista vapaa noutopäivä." : "Availability updates as reservations arrive. Choose a package and check the available pickup dates."}</p>
        </div>
        <div className="catalog-grid">{products.map((product) => {
          const { status: productStatus, fromDateFormatted } = getAvailabilityStatus(product, locale, data.today, paused);
          const badgeLabel = availabilityLabels[locale][productStatus](fromDateFormatted);
          const badgeClass = `availability-badge catalog-availability-badge${
            productStatus === "available" || productStatus === "ask"
              ? ""
              : productStatus === "upcoming"
              ? " upcoming-badge"
              : productStatus === "batches_updating" || productStatus === "paused"
              ? " updating-badge"
              : " unavailable"
          }`;

          const availablePackages = product.packages.filter((pkg) => product.dates.some((date) => date.acceptsOrders && !date.soldOut && date.remainingMl >= pkg.volumeMl));
          const bestValueId = availablePackages.reduce((best, pkg) => !best || pkg.priceCents / pkg.volumeMl < best.priceCents / best.volumeMl ? pkg : best, availablePackages[0])?.id;
          const fullDescription = product.description?.trim() ?? "";
          return <article className="catalog-card" key={product.id}>
          <div className="catalog-media"><ProductGallery images={product.media} previousLabel={locale === "fi" ? "Edellinen kuva" : "Previous image"} nextLabel={locale === "fi" ? "Seuraava kuva" : "Next image"} slideLabel={locale === "fi" ? "Tuotekuva" : "Product image"} /><span className={badgeClass}>{badgeLabel}</span></div>
          <div className="catalog-content">
            <div className="catalog-title-row"><div><p className="product-kicker">{locale === "fi" ? "Metsämarja" : "Wild berry"}</p><h3>{product.name}</h3></div></div>
            {fullDescription && <p className="catalog-description whitespace-pre-line">{fullDescription}</p>}
            <div className="package-list">{(paused ? product.packages : product.packages.slice(0, 3)).map((pkg) => { const litres = pkg.volumeMl / 1000; const unitPriceCents = litres > 0 ? Math.round(pkg.priceCents / litres) : pkg.priceCents; const packageInfo = getAvailabilityStatus(product, locale, data.today, paused, pkg.volumeMl); const packageAvailable = packageInfo.status === "available"; const packageStatusText = availabilityLabels[locale][packageInfo.status](packageInfo.fromDateFormatted); const packageContent = <><span className="package-info"><strong>{pkg.label}</strong><small>{formatLitres(pkg.volumeMl, locale)} l · {formatEuros(unitPriceCents, locale)}/{locale === "fi" ? "l" : "L"}</small></span><span className="package-price-block"><strong className="package-price">{formatEuros(pkg.priceCents, locale)}</strong>{packageAvailable ? <span className="package-action">{locale === "fi" ? "Valitse" : "Select"}<span aria-hidden="true">↗</span></span> : packageInfo.status === "ask" ? <span className="package-action">{packageStatusText}</span> : !paused && <span className="package-status">{packageStatusText}</span>}</span>{bestValueId === pkg.id && packageAvailable && <span className="package-best-value">{locale === "fi" ? "Paras hinta / l" : "Best value"}</span>}</>; return packageAvailable ? <a className="package-card" href={`/${locale}/reserve?product=${encodeURIComponent(product.id)}&package=${encodeURIComponent(pkg.id)}`} key={pkg.id}>{packageContent}</a> : packageInfo.status === "ask" ? (contactHref ? <a className="package-card" href={contactHref} key={pkg.id}>{packageContent}</a> : <div className="package-card" key={pkg.id}>{packageContent}</div>) : <div className="package-card package-card-unavailable" key={pkg.id}>{packageContent}</div>; })}{!paused && product.packages.length > 3 && (product.reservable ? <Link className="package-more-note" href={`/${locale}/reserve?product=${encodeURIComponent(product.id)}`}>{locale === "fi" ? `+ ${product.packages.length - 3} pakkausta varauslomakkeella` : `+ ${product.packages.length - 3} more packages on the reservation page`}<span aria-hidden="true">→</span></Link> : contactHref && <a className="package-more-note" href={contactHref}>{locale === "fi" ? `+ ${product.packages.length - 3} pakkausta. Kysy meiltä` : `+ ${product.packages.length - 3} more packages. Ask us`}<span aria-hidden="true">→</span></a>)}</div>
            <p className="food-safe-note">{locale === "fi" ? "Pakattu puhtaisiin elintarvikekäyttöön hyväksyttyihin pakkauksiin." : "Packed in clean, food-safe containers."}</p>
          </div>
        </article>})}{Array.from({ length: Math.max(0, 3 - products.length) }).map((_, index) => <article className="catalog-card coming-soon-card" key={`coming-soon-${index}`}><div className="catalog-media"><div className="hero-placeholder"><span>+</span></div></div><div className="catalog-content"><p className="eyebrow">{locale === "fi" ? "Tulossa pian" : "Coming soon"}</p><h3>{locale === "fi" ? "Uusi sato" : "New harvest"}</h3><p className="catalog-description">{locale === "fi" ? "Valikoimamme täydentyy kauden aikana." : "Our seasonal selection will grow during the harvest."}</p></div></article>)}</div>
      </section>

      {data.shop.reviewsVisible && publishedReviews.length > 0 && (
        <HighlightReviews
          locale={locale}
          reviews={publishedReviews satisfies FeaturedReviewItem[]}
          ratingAvg={rollup.ratingAvg}
          reviewCount={rollup.reviewCount}
        />
      )}

      <footer className="storefront-footer">
        <div className="shell">
          <div className="footer-tier-top">
            <div className="footer-brand-summary">
              <strong>METSÄNILO</strong>
              <p>{locale === "fi" ? `Satakunnan metsästä pöytään · Kausi ${seasonYear}` : `From Satakunta forest to table · Season ${seasonYear}`}</p>
            </div>
            <div id="contact" className="footer-contact-links">
              {data.shop.contactPhone && (
                <a className="footer-contact-item" href={`tel:${data.shop.contactPhone}`}>
                  <Phone aria-hidden="true" /> {formatPhone(data.shop.contactPhone)}
                </a>
              )}
              {data.shop.contactEmail && (
                <a className="footer-contact-item" href={`mailto:${data.shop.contactEmail}`}>
                  <Mail aria-hidden="true" /> {data.shop.contactEmail}
                </a>
              )}
            </div>
          </div>

          <div className="footer-tier-bottom">
            <nav className="footer-inline-nav" aria-label={locale === "fi" ? "Alatunnisteen valikko" : "Footer links"}>
              <Link href={`/${locale}`}>{locale === "fi" ? "Etusivu" : "Home"}</Link>
              <Link href={`/${locale}/reserve`}>{locale === "fi" ? "Varaa marjoja" : "Reserve berries"}</Link>
              {data.shop.howItWorksVisible && <Link href={`/${locale}/how-it-works`}>{locale === "fi" ? "Miten toimii" : "How it works"}</Link>}
              {data.shop.reviewsVisible && <Link href={`/${locale}/reviews`}>{locale === "fi" ? "Arvostelut" : "Reviews"}</Link>}
              {data.shop.aboutUsVisible && <Link href={`/${locale}/about`}>{locale === "fi" ? "Meistä" : "About us"}</Link>}
              <Link href={locale === "fi" ? "/fi/tietosuoja" : "/en/privacy"}>{locale === "fi" ? "Tietosuojaseloste" : "Privacy notice"}</Link>
              <Link href={locale === "fi" ? "/fi/evasteet" : "/en/cookies"}>{locale === "fi" ? "Evästeet" : "Cookies"}</Link>
            </nav>
            <span className="footer-copy-note">© {seasonYear} METSÄNILO</span>
          </div>
        </div>
      </footer>
    </main>
  );
}
