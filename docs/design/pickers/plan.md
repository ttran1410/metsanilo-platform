---
status: future
area: design
code:
  - src/app/[locale]
  - src/app/admin
last_verified: 2026-12-31
---

# Picker team: the plan

People sign up in the shop, the owner chooses who joins the team, checks the quality, and buys the berries that pass. Pickers get no account. Each one has a private link to a page with their own trips, litres and money.

"You" in this document means the shop owner or a manager. Pictures: [screens.md](screens.md). For building: [technical.md](technical.md).

## Decisions

### Said by the owner

- Pickers join your team and pick with you.
- You check the quality first and buy only the berries that pass. You pay no wages.
- You pay less than the shop price, because packing, delivery and advertising cost money too.
- Somebody in the team may also sell berries picked alone. This is rare, and the berries must pass the same check. You pay your usual price.

### Accepted together with the plan

| Question | Answer |
|---|---|
| Litres or kilos? | Litres, like the rest of the shop. |
| Who may apply? | Adults of 18 or over who live in Finland. Younger people may come with a parent, agreed by phone. |
| Is the page on from the start? | No. You turn it on in Settings when you are ready. |
| How many quality levels? | Two: Clean and Needs cleaning. Spoiled berries are not bought. |
| What are your usual prices? | You write them in Settings. The numbers in the prototype are only examples. The real ones are needed before step 2 goes live. |
| Can a price change after people said yes? | Up at any time. Down only if they are asked again. |
| When do you pay? | The same day at the meeting place when you can. Otherwise it waits in To pay. |
| What does “this year” mean in the totals? | The calendar year, from January to December. It is the same for you, the picker and your accountant. |
| Do pickers see the forest on the page? | No, only the meeting place. The forest is told on the day. |
| Must pickers sell to you? | No. They may keep or sell their berries elsewhere. |

## Who sees what

| Person | Sees | Can do |
|---|---|---|
| Admin, Manager | All pickers, trips, litres and money | Everything in the Pickers area |
| Staff | Nothing at first. With your permission: the trips, the names and the prices of the trip. Never applications, phone numbers or what you owe | Record litres, and write a yes or no for somebody who calls. They cannot pay, change a price or cancel a record |
| Content creator | Nothing |  |
| Picker | Their own trips, litres and payments. Never the names of others, customers or orders | Say “I'm coming” or “I can't come” |

### Why no account

The Staff role can open orders and customers. The shop also cannot send email, so you would hand out and reset every password yourself. A picker needs only one page.

### When an account makes sense

When pickers must do more than answer trips, for example record litres themselves. Then we add a role called Picker that opens only their own page. The data stays the same, so nothing is lost by waiting.

## The form in the shop

### We ask

- Name, phone number and town. The phone field is the one you already have, with the country and its flag
- When they can pick: weekdays, evenings, weekends
- Whether they have a car
- Whether they have picked before
- A free message, if they want
- That they are 18 or over and live in Finland

### We do not ask

- Personal identity code
- Bank account
- Health information
- Nationality. If the law needs it, you ask in person

### Where people find it

A link at the bottom of every shop page, next to About us. Not in the menu at the top, so that customers still see “Reserve” first. You can also share the address on Facebook or WhatsApp.

### When you have enough people

Turn the page off in Settings, in the same place as About us.

### Turning the page on and off

One tick, “Become a picker”, in Settings, Storefront, Pages, beside How it works, Reviews and About us. It works the same way as those. There is no second switch in the Pickers area, so two places can never say different things.

| When it is off | What happens |
|---|---|
| Links in the shop | They disappear from every page, in both languages and in every look of the new design |
| The old address, for example shared on Facebook | Shows the shop's normal “page not found”, with your phone number |
| Somebody is filling in the form at that moment | Sending is refused. They read that you take no new pickers now, and what they typed stays |
| People already in the team | Nothing changes. Their private page, trips and money keep working |
| People who already applied | They stay in To decide. You can still answer them, and add a person by hand |
| The Pickers area in the admin | Says that the page is hidden, with a button to Settings. Reviews does the same today |
| Privacy notice | Keeps its part about pickers, because you still hold their data |

### It starts off

The other pages are on by default. This one must be off when the new version goes live. You turn it on when you have checked the rules and the privacy notice is ready.

### When the web shop is paused

“The web shop takes orders” is a different setting. Pausing orders does not open or close this page.

### When something is not as usual

| What happens | What they see | What you see |
|---|---|---|
| The number is already in your list | The normal thank-you page. It never says that the number is known | “New answers” on that person, with the old and the new side by side. You choose. If you had said “Not now”, the person is back in To decide |
| The number is wrong | What is wrong with it: too short, too long, a service number | Nothing |
| The connection is lost | “We do not know if your sign-up arrived. Press Send again.” They are never signed up twice | One application |
| Too many tries from one place | Wait 15 minutes or call. What they wrote stays | Nothing. This stops robots |

### What the page promises

The heading is “Become a picker” (Tule poimijaksi). The text under it says: “Join our picking team and come to the forest with us. We check the quality and buy the berries that pass.” Further down it says which berries you buy, which you do not, and why you pay less than the shop price.

The page never promises that you buy everything, and never uses the words job, salary or hours.

## In the admin

Pickers is a new item in the menu, under Daily work after Customers. Every screen uses the parts the admin already has, so there is nothing new to learn.

| Screen | Works like | What you do there |
|---|---|---|
| Pickers | Customers | See everybody, open one at the side, change the details, write a note only you see, add a person who called you, see if the page in the shop is hidden |
| To decide | To confirm, in Orders | Answer new applications. The number shows in the menu |
| Trips | Seasons | Plan a trip, move it, change its places or prices, see who is coming, write a yes or no for somebody who calls, record litres |
| To pay | Unpaid, in Orders | See who you owe, mark it as paid, buy berries without a trip, cancel a wrong record, download the list for your accountant |
| Notifications | Notifications today | “New picker application”, without a name. Opens the person |
| Picker prices, in Settings | Customer levels | Write the usual price of each berry and what the two levels mean, in Finnish and English |

On a phone the five buttons at the bottom stay as they are. Pickers opens from Menu.

Loading, a list that does not load, a save that fails and two people changing the same picker work as in the rest of the admin. The prototype shows each one.

## Quality and prices

Two quality levels, one exact price for each, set for each trip. Not a price range: a range makes people hope for the top and feel cheated below it.

**Clean (Puhdistetut).** Ripe and whole, almost no leaves. Ready to sell. Example: 2,50 € per litre.

**Needs cleaning (Puhdistamattomat).** Good berries, with some leaves or unripe ones. You clean them. Example: 2,00 € per litre.

### The quality check

| Berries | Result | Then |
|---|---|---|
| Ripe and whole, almost no leaves | Pass, Clean | You buy them at the higher price |
| Good, with some leaves or unripe ones | Pass, Needs cleaning | You buy them at the lower price, or the picker cleans them first |
| Spoiled, crushed or wet | Do not pass | You do not buy them. The picker keeps them |

Litres cannot be saved before you tick “We looked at the berries together, and they pass”. It is the same for a trip and for berries picked alone.

### Why only two

Anybody can see the difference in a few seconds, so there is little to argue about. With three or more, the middle one becomes a discussion at every bucket. A third level can be added later.

### How to choose your prices

Start from what you sell a litre for. Take away packing, travel and what goes bad, and what you want to keep. The gap between the two levels should be what the cleaning costs you. If it is smaller, nobody has a reason to clean.

### Where the price comes from

| Step | What happens | What stays safe |
|---|---|---|
| 1. Usual price | You write it once for each berry in Settings, Picker prices. For a berry you only buy clean, leave the second price empty | Changing it never touches trips or berries that already exist |
| 2. Price of the trip | A new trip starts with the usual prices. You change them if that day is different | Pickers see this exact price before they answer |
| 3. Price of the purchase | You write the litres for each level. The admin counts: 10 L clean and 8 L that need cleaning is 41 € | The purchase keeps its own price for ever |

### If something must change after people said yes

**Up:** they see the new price. They do not need to answer again.

**Down:** they see the old and the new price and answer again. Their place is kept while they decide. You see who has not answered yet.

**Another day, time or place:** the same as a lower price. They see the old and the new, answer again, and keep their place.

**More or fewer places:** nobody is asked again. You cannot go under the number of people who said yes.

When a trip is full, the picker's page says so. If somebody cancels, the place is free for the first one who says yes. Nobody gets a message by itself, because the shop cannot send any.

### How people use it

| Moment | You, in the admin | Picker, on the phone |
|---|---|---|
| Before signing up | Nothing to do | Reads what the two levels mean, with a drawing of each, and that the price changes by berry and day. No numbers yet, because they would be out of date |
| Before the trip | Make the trip. The prices are already filled in | Sees “Price for you” with both prices above the button “I'm coming” |
| At the meeting place | Look at the berries together and tick that they pass. Measure, then write the litres for each level. The sum shows while you type | Sees the bucket judged in front of them, before anything is saved |
| You do not agree | Choose the level after both have looked. You decide what you pay, they decide if they sell | May clean the berries there and get the higher price, or keep them |
| After | To pay shows the litres of each level and the sum | Sees litres, level, price and sum for every trip, and whether it is paid |

### Who may change prices

Admin and Manager: the usual prices and the price of a trip. A staff member you allow to record litres chooses the level, but cannot change a price. Pickers only see the prices.

### How it follows the two designs

**Admin:** Picker prices is one more section in today's Settings, with the same layout, the same “1 change not saved” and Save button, and the same phone version. New trip, Change the prices and Record litres use today's dialogs.

**Shop:** the picker's page uses the approved look Sato: large text, one card for each level, words next to every drawing, big buttons and your phone number. If you choose another look, only the colours and shapes change.

## Buying berries

10 L × 2,50 € + 8 L × 2,00 € = 41 €. An example, not suggested prices.

- The trip has a price for each quality level. Pickers see them before they say yes.
- After picking, you measure and write the litres for each level. The admin counts the sum.
- Extra clean berries are paid through the level, not with a special price for one person. So everybody gets the same price for the same berries.

- You pay outside the system with MobilePay, cash or bank transfer, then mark it as paid. The admin never moves money.
- “To pay” shows everyone you still owe.
- A wrong record is cancelled with a reason and written again. The old one stays under Cancelled. The picker sees that it was cancelled, but not your reason. If it was already paid, you agree about the money yourselves.
- Berries without a trip are rare, and only from people in the team. You tick the same quality check, then choose the person, the berry and the day. The usual price is filled in and cannot be changed there.
- With litres recorded, only the places of a trip can change. Everything else waits until the records are cancelled.
- For cash, the picker signs a paper receipt with the number of the record.
- The list for your accountant has one row for each purchase: day, name, berry, litres and price of each level, sum, and how it was paid.

The litres you buy do not change what the shop has for sale. You still set that in Availability. Comparing the two can come later in Reports.

## Side effects on what exists today

The plan was compared with the shop and the admin as they were on 30 December 2026.

| Where | What could go wrong | What the plan does |
|---|---|---|
| Words in the shop | How it works and About us say “our own picking team”. The front page says “straight from the picker” | These stay as they are. They are true, because pickers join your team. The page “Become a picker” explains the quality check and the price instead |
| Notifications | Staff can open Notifications, so they would see new applications | Only people who may see pickers get this one, and it has no name in it. The number on the bell follows the same rule |
| Deleting a berry in Products | A berry that nobody uses can be deleted. Trips and purchases would lose it | Trips and purchases block the deletion, as orders do. You can still archive the berry. An archived berry cannot get a new trip |
| Deleting old data | Some people sign up and never join. You would keep their name, phone number and town for ever, because nothing in the system deletes by itself today. The law says you may keep personal data only as long as you need it | After 12 months Pickers shows a yellow note with one button to see and delete them. Your team and what you have paid are not touched |
| Users and permissions | Every manager gets the new rights when the version goes live, because managers get nearly all rights by default | This is what the plan wants. If a manager must not see pickers, you take the right away in Users |
| Customers | The same person can be both a customer and a picker | The two are kept apart. Erasing one does not touch the other, so if somebody asks you to delete everything, look in both |
| Search (⌘K) | Somebody looks for a picker there and finds nothing | Pickers have their own search. The big search can learn them later |
| Reports, Availability and orders | You could think that bought litres change them | They change nothing there. What you pay pickers is not in Reports yet |
| Privacy notice | It speaks only about reservations and must also be corrected for #730 and the Cookies page | The part for pickers is added in the same way. The prototype has a first text in both languages. It must be checked |
| The other looks | The prototype shows only Sato | The new page, the private page and the link must work in every look, also in “The shop before the redesign”. The four other looks are drawn when they are built |

## Rules to check before you invite people

Pickers always choose freely, there is no minimum, and nobody records hours. A change to the plan must keep these three. The owner gets these answers:

| Ask | What | Found so far |
|---|---|---|
| KEHA Centre | Does the law on foreign pickers apply to our trips? Do we need its approval? | Foreign nationals living in Finland may pick and sell on their own. If a company organizes the picking, the law can apply, and the company then needs an approval that lasts one year. Pickers who come from outside the EU for the season must be employed. [Työmarkkinatori](https://tyomarkkinatori.fi/en/employers-and-entrepreneurs/information-on-being-an-employer-or-entrepreneur/international-recruitment/picking-of-natural-products/practices-for-companies-in-the-natural-product-collection-sector) |
| Vero | Do our group trips count as sales or as work? | Selling wild berries you picked yourself is tax-free if it is not wages and the berries are not processed. Freezing counts as processing. Cleaning berries and packing them in boxes does not, so clean berries stay tax-free for the picker. Pickers are generally not seen as employees of the buyer. The page does not discuss company group trips. [Vero](https://www.vero.fi/syventavat-vero-ohjeet/ohje-hakusivu/48538/luonnontuotetulojen-verotus3/) |
| Your accountant | What must a receipt show? How long do we keep it? Do we report what we paid? | No clear answer on the official pages |
| Your insurance company | What if somebody is hurt in the forest or in your car? | Not checked |
| Food inspector of your town | Must we record who picked each batch? | Not checked. The plan records it anyway |

The two official pages were read on 30 December 2026. This is not legal or tax advice.

## Personal data

| Data | Kept | Then |
|---|---|---|
| Application that did not lead to the team | 12 months | Deleted |
| Picker in the team | 24 months after the last trip or purchase, like customers | Deleted. With purchases: the phone and everything else is deleted, and the name stays on the purchases |
| Bought litres and payments, with the name | 6 years from the end of the year, for bookkeeping. Your accountant confirms | Deleted |

You delete with one button when the admin reminds you; nothing disappears by itself. The privacy notice must tell pickers this before the form opens. Pickers are kept apart from customers, even when it is the same person. The private link works while the person is in the team. If it goes to the wrong person, you make a new one and the old one stops at once.

## Building order

Each step is useful alone. You can stop after any of them.

### Step 1: people can sign up

The page and form in Finnish and English, the page setting in Settings, the Pickers list with adding a person by hand, changing details and notes, a notification for a new application, the updated privacy notice, and the reminder about old applications.

Until step 2 you agree trips by phone or WhatsApp.

### Step 2: trips and the private link

Built in #1188–1190. [The picker's own page](../../product/pickers.md#the-pickers-own-page-1190) takes answers until the trip starts by the shop's clock. Until purchases arrive, the 24 months for former members start on the later of leaving and the last trip they answered.

The usual prices in Settings, planning and moving trips, answers by phone, the picker's own page, “I'm coming” and “I can't come”, ready messages, and a new link when needed.

Shares its base with the order link you already agreed on. Whichever comes first builds it.

### Step 3: litres and money

Recording litres for each level, berries without a trip, To pay, marking as paid, cancelling a wrong record, the staff permission, and a list your accountant can open in Excel.

Recording, paying and cancelling are built in part A of #1191. The list for the accountant and the deleting are part B. Your accountant confirms the rules before the release.

The shop page should follow the new shop design, so it waits for #1139. The admin part does not have to wait.

### The issues

#1182 lists the issues in building order.
