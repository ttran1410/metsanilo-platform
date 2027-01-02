import { reservationWords } from "../../_shop/reservation-words";
import type { Look } from "../look";
import { LegalLinks, PausedNote, SeasonOverNote } from "./contact";
import { Footer, Frame } from "./frame";
import { Reservation } from "./reservation";
import { ReviewScore } from "./reviews";

const facts = {
  fi: ["Suoraan Satakunnan metsistä", "Poimittu ja toimitettu samana päivänä", "Ei ennakkomaksua. Maksat, kun saat marjat", "Pakattu puhtaisiin, elintarvikkeille hyväksyttyihin astioihin"],
  en: ["Direct from Satakunta forests", "Picked and delivered the same day", "No prepayment. You pay when you get the berries", "Packed in clean, food-safe containers"],
};

export const ReservePage: Look["ReservePage"] = ({ locale, theme, shop, today, reservation, seasonOver, notice, reviewScore }) => {
  const contact = { phone: shop.contactPhone, email: shop.contactEmail };
  return <Frame shop={shop} locale={locale} theme={theme} current="reserve">
    {reservation && !seasonOver
      // A new key comes with every load from the server, so the menu's own link to this page starts from the first step.
      ? <Reservation key={reservation.idempotencyKey} setup={reservation} notice={notice} footer={<Footer shop={shop} locale={locale} today={today} />}>
        <ul>{facts[locale].map((fact) => <li key={fact}>{fact}</li>)}</ul>
        {reviewScore && <ReviewScore locale={locale} {...reviewScore} />}
      </Reservation>
      : <>
        <main className="sato-width sato-step"><h1 className="sr-only">{reservationWords[locale].reserveTitle}</h1>{reservation ? <SeasonOverNote {...{ locale, contact }} /> : <PausedNote {...{ locale, contact }} />}<p className="sato-legal"><LegalLinks locale={locale} /></p></main>
        <Footer shop={shop} locale={locale} today={today} />
      </>}
  </Frame>;
};
