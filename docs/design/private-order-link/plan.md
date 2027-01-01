---
status: future
area: design
code:
  - src/domain/orders.ts
  - src/domain/reviews.ts
  - src/domain/order-intake.ts
  - src/app/admin/orders/detail
  - src/app/admin/customers
  - src/app/admin/reviews
  - src/app/[locale]
last_verified: 2027-01-01
---

# Private order link: the plan

From the reservation to the review. The technical part is in [technical.md](technical.md), what it touches in today's system in [side-effects.md](side-effects.md).

## Three ways to a review, one place to decide

| Way | Who writes it | Verified buyer? | Today |
|---|---|---|---|
| **1. Open form in the shop** | Anybody. They may give a phone number, email, Facebook username or order number. | Yes, when it finds a finished order without a review, for a contact within 3 months. Otherwise staff can connect one, or publish it without the badge. A person's name alone never counts. The rules: [open-form.md](open-form.md). | Built (#1216). |
| **2. Added by staff** | Staff, after a talk by WhatsApp, text message or phone. | Yes, when staff choose a finished order without a review, or a saved customer who bought before the website. Otherwise no. | Works: Reviews, Add a review. |
| **3. The order's link** | The buyer, on a phone or a computer. | Always. The link belongs to one order, and the form opens only after the handover. | Built (#1218, #1219, #1220). |

All three wait in Reviews, To decide. “Came through” tells staff which way it was: the shop's form, the channel staff chose, or the order's link.

## What is decided
- **One link per order** _Agreed._ The same link shows the reservation, then the review form. Turning it off stops both; a new one can be made.

- **It works for 3 months** _The owner's idea._ It works while the order is open, then to the end of the day 3 months after the handover. Asking for a review starts the 3 months again.

- **A typed phone, email, Facebook username or order number counts** _Decided by the owner._ On the open form, a match makes the buyer verified. A contact finds orders of the last 3 months; staff connect an older one with one press. An order number has no limit.

- **The private link is stronger than the open form** _Agreed, 30 December 2026._ A typed number does not prove who is writing, so a review from the open form takes the order only when staff publish it. Until then the link still shows its form.

- **Only a finished order gives the badge** _Agreed._ Built in #1216.

- **One order verifies one review** _Agreed._ On the open form a second review still arrives, but without the badge. Badges already given stay.

- **“Added by the shop” on staff reviews** _Later._ When the shop has more than 200 reviews or has done at least 3 seasons. Every review already keeps which way it came.

- **“I can't come” is only a request** _Decided by the owner._ Staff approve it first; until then the order and its litres stay reserved. Changing the day or litres stays a phone call. The answer to “How do I cancel?” in the new shop design now says only call or message, so it got one more sentence in step 6.

- **Staff approve every review** _Decided by the owner, 30 December._ In all three ways, before anything shows in the shop. This is how it works today.

- **No permission box** _Agreed._ The server takes only reviews that may be published, so an empty box could only stop people. The sentence above the button replaces it, in both review forms. `publicationAcknowledgement` stays in the data. The legal adviser should read the sentence (#730).

- **Which name is filled in?** _Decided by the owner: the short one, “Päivi M.”_ The customer can change it. The review is public, so a full surname should be the customer's own choice. In a small count of 72 reviews in one Finnish shop, nobody typed a full name. A company name can look odd (“Porin O.”), but it can be changed.

- **Every finished buyer may be asked** _From the owner's answer, 30 December 2026._ Before the website the shop always asked customers after the delivery, by WhatsApp or phone. The button is the same personal follow-up: staff send one message by hand, with neutral words and no reward. The legal adviser can still look at the text together with #730. If they want consent first, the button can be limited later.

- **Some customers only answer in the chat** _The shop's situation, 30 December 2026._ They do not need the form. Staff press “Add their answer”, copy the words, and first ask if they may be published. An answer that is only for the shop goes to Notes on the order.

- **Staff contact the customer before they confirm** _Decided by the owner, 30 December._ Always, also when the website chat made the order. “Confirm” opens one small window with a ready message.

- **The order remembers how, not the message** _Suggested to the owner, 30 December 2026._ Messages sent outside the system cannot be kept. So staff choose Phone, Text message, WhatsApp or Facebook when they confirm, and only that is saved. When the Inbox (#1192) sends messages itself, it can fill this in.

- **“Asked” means staff used the message** _Decided by the owner, 31 December 2026._ Text message, WhatsApp, Email, Facebook or Copy. Opening the window is not asking.

- **The question before publishing also asks for stars** _Decided by the owner, 31 December 2026._ Staff do not guess them.

- **After a rejection the card says so and offers Ask again** _Decided by the owner, 31 December 2026._

- **The link in “Confirm the order” and after “Mark ready” comes with #1220** _Decided by the owner, 31 December 2026._
- **The page before the handover** (#1220) _Decided by the owner, 31 December 2026._ One latest time ("klo 20.00 mennessä"), not a range, because the shop stores one. How to pay is the shop's one sentence. A part payment says what is left. The page loads again when somebody comes back to it. 
- **A delivery has its own words** (#1221) _Decided by the owner, 1 January 2027._ "I can't come" / "En pääse tulemaan" fits only a pickup. A delivery says "I can't take the delivery" / "En voi ottaa toimitusta vastaan". Changing the day stays a call or a message, and the page says so beside the button. The owner accepted the two additions to the privacy notice the same day.

- **One switch in Settings** _The owner's rule for new shop pages._ “Customers can follow their order” starts off. Off means: no link on the reservation's last page or in messages, and old links show the shop's phone number. Nothing is deleted, so turning it on brings every link back.

## How it works from start to end

- **Customer reserves** The link is made in the same step as the order. The “sent” page shows it right under the reservation, with a button to open the page and one to keep the link.
- **Staff confirm** Staff contact the customer first: they call, or open the ready message with the same link. Then they choose how, and confirm. The page changes by itself. This is issue #925.
- **Berries are ready** The page says so, with the time and place. A second ready message is there if staff want it.
- **Handover** The page thanks the customer and shows the review form. Nothing new is made or sent, so handing over stays exactly as it is today.
- **Staff ask** Best one to three days later, when the berries have been tasted. Same link, new words. The system cannot know if the message was really sent, so it says “Asked”, never “Sent”.
- **Customer reviews** In one transaction the server checks the link, marks the review as sent, and saves it with order, customer, berry and day. If any part fails, nothing is saved and the form still works.
- **Staff decide** The review waits in Reviews, To decide, as today, already with a verified buyer.

What the page shows. It is worked out from the order each time, never stored, so it cannot disagree with the order.

## Where it lives in the admin

| Place | What it shows | Why there |
|---|---|---|
| **Order page, “Customer's link” card** | One button that fits the moment: Write to the customer, or Ask for a review. More has Open the page, Copy the link and Turn off the link. Under Ask for a review stands “Add their answer”. After a review: the stars and its state. On a computer in the right column under Payment; on a phone after Payment. | The link belongs to one order. This is its permanent home. |
| **“Confirm the order” window** | “How did you contact Päivi?” Phone, Text message, WhatsApp or Facebook. For all but Phone, the ready message and a button that opens it. The same window opens everywhere an order is confirmed: the order page, the orders list and the dashboard. The day board has no new orders. For several orders at once it asks one time for all. “Create and confirm” does not ask: the source of the order already says it. | Staff cannot forget to tell the customer. |
| **“Add their answer” window** | The window that exists today under Reviews, Add a review, already filled in: the order, short name, verified buyer. On top: “Did they agree to publish it?” with a ready question to copy. | The answer is in the chat, and the order is open. |
| **Settings, Storefront** | “Customer's order page”, with one tick: Customers can follow their order. | The same place as the other pages of the shop. |
| **Customer, Orders tab** | A Review column: “Ask for a review”, “Ask again”, or the stars. Same window as on the order. | The owner's idea. Good when talking with a regular customer about several orders. |
| **Reviews** | The review arrives in To decide. “Came through” says “Order link”. | Deciding already happens here. |
| **Shop, “sent” page** | “Your reservation page” with two buttons: open it, and keep the link. On a phone the second one opens the phone's own share menu (text message, WhatsApp, email); on a computer it copies the link. | The only moment the shop can give it without a message. |
| **Reviews, “To ask” (later)** | Orders finished 1 to 14 days ago that nobody has asked about. | Worth adding when staff want a daily list. |

The card never has the page's main button. That stays with the order's next step, such as Confirm or Hand over.

## What people see and do

### Staff

- One card and one window for every message. The text fits the order's state and language, and any word can be changed.
- On a phone the main button is Text message. On a computer it is Copy the message, because a text message often cannot be sent from there.
- If somebody deletes [linkki] from the text, the window says that the link is missing.
- Confirm needs an answer to “How did you contact the customer?”. Without it the order is not confirmed.
- After Mark ready and Send out, the success message offers “Write to” the customer. Nothing opens by itself.
- “Turn off the link” is for a message sent to the wrong person. It asks first.
- People without the permission see the state, not the link or the button.

### Customer

- No login and no order number to type. One link to keep.
- The heading says the most important thing: “Marjasi ovat valmiina”.
- “I can't come” asks once more before it is sent, so a wrong press loses nothing.
- Berry, day, time, place, price and how to pay, then a large phone number. 19 px text, 60 px main button.
- The review form asks three things: how it was, a few words and a name. No stars are chosen beforehand (#930). The name is filled in from the reservation in a short form, “Päivi M.”, and can be changed. “Publish without a name” replaces the field with “Anonyymi asiakas”, the words the shop shows; unticking brings the name back. There is no box for the permission: a sentence above the button says that sending allows publishing. The form in the shop works the same way.
- A mistake is shown at its field. What was typed stays, also when the connection fails, and sending again is safe.
- Finnish or English, as the order was made. The customer can switch.

### What the page says

| Order is | Finnish | English |
|---|---|---|
| New | Hei Päivi, saimme varauksesi | Hello Päivi, we have your reservation |
| Confirmed or being picked | Varauksesi on vahvistettu | Your reservation is confirmed |
| Ready, pickup | Marjasi ovat valmiina | Your berries are ready |
| Ready, delivery | Marjasi on pakattu | Your berries are packed |
| Out for delivery | Marjasi ovat matkalla | Your berries are on the way |
| Picked up or delivered | Kiitos, Päivi! Then the review form | Thank you, Päivi! Then the review form |
| Review sent | Kiitos arvostelusta! Luemme sen ennen julkaisua. | Thank you for the review! We read it before it is published. |
| Cancelled, declined or rejected | Varauksesi on peruttu | Your reservation is cancelled |
| Not picked up | Varausta ei noudettu. Soita, jos haluat vielä marjoja. | The reservation was not picked up. Call us if you still want berries. |
| Reviews hidden in the shop | Kiitos, Päivi! Without the form | Thank you, Päivi! Without the form |
| Link ended | Linkki on vanhentunut. Soita tai laita viesti, niin autamme. | This link has ended. Call or message us and we will help. |
| Unknown or turned off | Linkki ei toimi. Tarkista viesti tai soita meille. | This link does not work. Check the message or call us. |

Every version shows the shop's phone number. All texts need the owner's check before they go live.

### The messages

| Moment | Text |
|---|---|
| Confirmed | Hei Päivi! Varauksesi on vahvistettu: Mustikka 10 l, torstai 12.8. klo 16.00–18.00, Porin tori. Hinta 47 €. Tiedot löydät täältä: [linkki] Terveisin Metsänilo |
| Ready | Hei Päivi! Marjasi ovat valmiina: Mustikka 10 l. Voit noutaa ne tänään klo 16.00–18.00, Porin tori. Tiedot löydät täältä: [linkki] Terveisin Metsänilo |
| Ask for a review | Hei Päivi! Kiitos tilauksesta: Mustikka 10 l. Millainen kokemus oli? Voit kirjoittaa arvostelun täällä: [linkki] Voit myös vain vastata tähän viestiin. Terveisin Metsänilo |

The berry stands in its basic form, because the system cannot bend Finnish words such as “mustikoita”. The review text has no reward and does not ask for good stars. Ask happy and unhappy buyers alike.

## How the big systems do it

| Way | What they do | What we take from it |
|---|---|---|
| **1. Open form** | [Judge.me](https://judge.me/help/en/articles/8287248-how-do-we-verify-reviews) verifies only after the person confirms by email and the email matches an order. One purchase verifies one review. [WooCommerce](https://github.com/woocommerce/woocommerce/blob/trunk/plugins/woocommerce/includes/wc-user-functions.php) counts only paid orders. | The matching rule stays. We add: a finished order, and one verified review per order. We send no email, so we cannot prove the phone number is theirs. That is one more reason for staff to approve. |
| **2. Added by staff** | They differ. Judge.me never lets the shop mark a buyer verified. [Loox](https://help.loox.io/article/523-review-transparency) allows it, but tells readers that the shop did it. [Fera](https://help.fera.ai/articles/6004281-verified-reviews) asks for proof, such as a picture of the chat. | Staff may verify, as the owner wants. We keep the order and the note staff must write today, and may tell readers “Added by the shop” later, when the shop has more reviews of its own. |
| **3. The order's link** | [WooCommerce](https://woocommerce.com/document/managing-products/product-reviews/) (a test feature) sends a link to a page for that one finished order, 7 days after it by default. Judge.me's request links work for [180 days](https://judge.me/help/en/articles/8379844-setting-up-your-review-requests). [Booking.com](https://www.booking.com/content-moderation-policy/guest-reviews-standards.html) takes reviews within three months of check-out. | The same idea: one order, one page, no typing of order numbers. Three months is a normal limit. Berries are eaten fast, so staff can ask after 1 to 3 days. |

The difference: those systems send the request by themselves. Here staff send it, because the shop has no email or SMS service. Automatic sending can be added later with the same link.

Judge.me also has a [general review link](https://judge.me/help/en/articles/11994357-collecting-reviews-using-a-review-link) that anybody can use. It proves nothing by itself, so it is our way 1, not way 3.

## Build order: the review part first, the reservation part on top

- **1. Two fixes.** *Deleting (#738).* An order with a linked review cannot be deleted today. Links make this common. The review stays and loses its order. `src/domain/orders.ts` *Verified buyer (#1216).* On the open form only a picked up or delivered order gives the badge, and one order verifies one review: a phone number, email or Facebook username uses the newest finished order of the last 3 months without a review. All rules and screens: [open-form.md](open-form.md). Staff cannot tie a second review to the same order either. They can still verify a saved customer without an order, which purchases from before the website need. `src/domain/reviews.ts`
- **2. Shared base (#1217).** The table and migration, `order-links.ts`, both admin calls, the longer review call, `customerLink` in two answers, erasing links with the customer, audit words, and a new decision record with the next free number. Nobody sees a change yet. The migration only adds a table and one switch that is off, so the live code keeps working with it.
- **3a. The page, after the handover (#1218).** `/fi/order/[token]` and `/en/order/[token]`: thank you, review form, review sent, ended, does not work. For an open order it already shows a simple version: number, berry, day and phone number. Use the shared form of the “Kirjoita arvostelu” page, `_shop/review-form.tsx` (#1143). It must also work in the shop design that is live then, in every look, and in the old design that is kept as a way back: links that were sent must never stop working because of a design. The tick in Settings comes here.
- **3b. The admin part (#1219).** Built: the Customer's link card, the message window, “Add their answer” and the Review column (`orders/detail/customer-link.tsx`, `customers/[id]/customer-cards.tsx`). The review link is now live, also for past orders, before the season starts.
- **4. The page, before the handover (#1220).** All stages of the reservation, the link made with every reservation, and the block on the “sent” page. Built.
- **5. Contact before Confirm, and the ready message (#925)** The “Confirm the order” window, the rule in the server, and the text for ready berries. It does not need the link: it can be built at any time, and the link comes into the text when step 3a is live and turned on.
- **6. “I can't come” (#1221).** A button on the page, a yellow note and a notification for staff, who cancel or keep the order with the actions that exist today. One new column: when the customer asked. The button shows until the berries are out for delivery or handed over. If staff keep the order, they contact the customer first and say how. Built.
- **7. Compare (#1215).** After every step the result is put beside the prototype, case by case. The plan's issue stays open until that is done.
- **Later, if useful** The “To ask” list, a QR code for the pickup point, how many links led to a review, and the line “Added by the shop” at 200 reviews or 3 seasons.

On GitHub: one main issue (#1214), and a small issue and pull request for each step. 1 is two pull requests that do not depend on anything.

Going back: bringing back the release before 3b removes the buttons, and links already sent keep working. After going back before 3a, sent links do not open until it is released again.

## What could go wrong

| Risk | What we do |
|---|---|
| Asking may count as marketing | The shop already asks customers personally after the delivery. The text stays neutral, one message, no reward. The adviser can check it together with #730. |
| The link reaches the wrong person | The page shows no contact details, staff can turn it off, and staff read every review first. |
| The customer loses the link | Staff send the same one again. Calling always works. |
| The message is long | With the link it is about two text messages. Staff can shorten it. |
| Older customers distrust links | It comes from the shop's own number, with a first name and the berry. The address is the shop's own. |
| Staff choose a way without contacting | The system cannot prove it. It saves who confirmed and what they chose. |
| Staff forget to ask | The page shows the form anyway after the handover, and the “To ask” list can come later. |
| The shop's address changes | If the shop moves from vercel.app to its own address, old links must keep leading to the new one. |
