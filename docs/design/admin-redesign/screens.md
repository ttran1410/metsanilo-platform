---
status: historical
area: design
code:
  - src/app/admin
last_verified: 2026-12-31
---

# Admin redesign: screens

The pictures the admin was built from, grouped by the GitHub issue that built them. The code may have moved on since; [../../product/](../../product/overview.md) says how each screen behaves today. Names and amounts are examples. Layout and wording come from the picture, behaviour from [rules.md](rules.md) and [api-changes.md](api-changes.md).

## Shared colours, buttons, fields, badges and tooltips

Issue: [#941](https://github.com/ttran1410/metsanilo-platform/issues/941)

| Screen | Shows |
|---|---|
| [Colour, type and spacing](screens/RuleTokens.webp) |  |
| [Buttons and icons](screens/RuleActions.webp) |  |

## One way to show success, warnings and errors

Issue: [#942](https://github.com/ttran1410/metsanilo-platform/issues/942)

| Screen | Shows |
|---|---|
| [Success, warning, error and help](screens/RuleMessages.webp) |  |
| [Every state, every module](screens/StateMap.webp) |  |
| [How long messages stay](screens/StateTiming.webp) |  |
| [Warning: no connection](screens/StateOffline.webp) |  |
| [Error: one part did not load](screens/StatePart.webp) |  |

## One list for every module

Issue: [#943](https://github.com/ttran1410/metsanilo-platform/issues/943)

| Screen | Shows |
|---|---|
| [Lists, pages and forms](screens/RuleLists.webp) |  |
| [Loading: the list keeps its shape](screens/StateLoad.webp) |  |
| [Empty: no orders yet today](screens/StateEmpty.webp) |  |
| [No match: the filters hide everything](screens/StateNone.webp) |  |
| [Error: the list did not load](screens/StateFail.webp) |  |
| [View only: you can look, not change](screens/StateView.webp) |  |
| [No access: the page is not for you](screens/StateDenied.webp) |  |
| [Not found: wrong or old link](screens/StateMissing.webp) |  |
| [Phone: Loading](screens/PhLoad.webp) |  |
| [Phone: Nothing found](screens/PhNone.webp) |  |
| [Phone: All done](screens/PhEmpty.webp) |  |
| [Phone: Did not load](screens/PhFail.webp) |  |
| [Phone: No connection](screens/PhOffline.webp) |  |
| [Phone: Filter orders](screens/PhFilter.webp) |  |

## Left menu with shortcuts, header and phone tabs

Issue: [#944](https://github.com/ttran1410/metsanilo-platform/issues/944)

| Screen | Shows |
|---|---|
| [Left menu](screens/RuleMenu.webp) |  |
| [Orders, pointing at the arrow of Products](screens/MenuPeek.webp) |  |
| [Orders with the menu collapsed](screens/MenuSmall.webp) |  |
| [Phone rules](screens/RulePhone.webp) |  |
| [Phone: Menu: every other module](screens/PhMenu.webp) |  |
| [My profile: The menu at your name](screens/Prof1.webp) | Three things, and nothing that belongs to the shop. |

## New orders list with preview and bulk change

Issue: [#945](https://github.com/ttran1410/metsanilo-platform/issues/945)

| Screen | Shows |
|---|---|
| [Orders](screens/Orders.webp) |  |
| [Orders: to confirm](screens/ToConfirm.webp) |  |
| [Orders: unpaid](screens/Unpaid.webp) |  |
| [Work on many orders: Choose the orders](screens/Bulk1.webp) | The bar appears only when something is selected. |
| [Work on many orders: Check before it runs](screens/Bulk2.webp) | Shows exactly which orders will change. |
| [Work on many orders: It is working](screens/Bulk3.webp) | Progress is counted. The list stays readable. |
| [Work on many orders: Some did not work](screens/Bulk4.webp) | Names the order, says why, and offers the fix. The other three are done. |
| [Work on many orders: All done](screens/Bulk5.webp) | “To confirm” drops to 0, also in the menu. |
| [Success: the whole day is done](screens/StateDone.webp) |  |
| [Phone: Orders list](screens/PhOrders.webp) |  |
| [Phone: New order: confirm it](screens/PhToConfirm.webp) |  |
| [Phone: Order confirmed](screens/PhConfirmed.webp) |  |

## All orders, and several statuses at once

Issues: [#1167](https://github.com/ttran1410/metsanilo-platform/issues/1167), [#1168](https://github.com/ttran1410/metsanilo-platform/issues/1168)

| Screen | Shows |
|---|---|
| [All orders](screens/OrdersAll.webp) | The last tab, in place of Delivery. The line says how many archived orders are hidden. |
| [All orders: archived ones too](screens/OrdersArchived.webp) | Each archived order says so. |
| [Choose several statuses](screens/OrdersStatus.webp) | A group's own box ticks all of it. |
| [Phone: All orders](screens/PhOrdersAll.webp) | The same line and marks. |
| [Phone: several statuses](screens/PhOrdersStatus.webp) | The checkboxes open inside the filter panel. |

## New order page

Issue: [#946](https://github.com/ttran1410/metsanilo-platform/issues/946)

| Screen | Shows |
|---|---|
| [Order](screens/OrderDetail.webp) |  |
| [From new to handed over: New order](screens/OrderLife1.webp) | It has waited over 15 minutes, so the page says so once. |
| [From new to handed over: Confirmed](screens/OrderLife2.webp) | The step fills in, the message goes by itself, and the next button is ready. |
| [From new to handed over: Picking](screens/OrderLife3.webp) | Print the slip or mark it ready. |
| [From new to handed over: Ready](screens/OrderLife4.webp) | Packed and waiting for the customer. |
| [From new to handed over: Not paid yet](screens/OrderLife5.webp) | The app asks once, because 40 € is open. |
| [From new to handed over: Handed over, money open](screens/OrderLife6.webp) | The berries are gone, but the page keeps asking for the 40 €. |
| [From new to handed over: Complete](screens/OrderLife7.webp) | The finished state: all steps green, nothing owed, no button left to press. |
| [Take a payment: Check the amount](screens/Pay1.webp) | The full amount and the usual method are ready. |
| [Take a payment: Too much money](screens/Pay2.webp) | The message sits under the field it is about. |
| [Take a payment: Connection lost](screens/Pay3.webp) | Trying again cannot charge or record it twice. |
| [Take a payment: Paid](screens/Pay4.webp) | The payment card turns green and the unpaid warning goes away everywhere. |
| [Send a delivery: Fee is missing](screens/Deliver1.webp) | The main button fixes the problem. Dispatch is not shown until it can work. |
| [Send a delivery: Set the fee](screens/Deliver2.webp) | The new total updates as you type. The fee can be set once. |
| [Send a delivery: Ready to leave](screens/Deliver3.webp) | The total is known and Dispatch appears. |
| [Cancel and refund: Say what happened](screens/Cancel1.webp) | It tells you what goes back on sale, and that money must be returned. |
| [Cancel and refund: Reason is missing](screens/Cancel2.webp) | The field turns red and says what to write. |
| [Cancel and refund: Cancelled, money to return](screens/Cancel3.webp) | The order is closed, but one thing is still open. |
| [Cancel and refund: Return the money](screens/Cancel4.webp) | It cannot be more than the customer paid. |
| [Cancel and refund: Finished](screens/Cancel5.webp) | Closed and settled. Nothing is waiting. |
| [Phone: Order page](screens/PhOrder.webp) |  |
| [Phone: After one tap: picking](screens/PhPicking.webp) |  |
| [Phone: Ready: hand over next](screens/PhReady.webp) |  |
| [Phone: Take payment and hand over](screens/PhReadyPay.webp) |  |
| [Phone: Order complete](screens/PhComplete.webp) |  |
| [Phone: More actions](screens/PhMore.webp) |  |
| [Phone: Take payment early](screens/PhPay.webp) |  |
| [Phone: Payment recorded](screens/PhPaid.webp) |  |
| [Phone: Payment not saved](screens/PhPayFail.webp) |  |
| [Phone: A step is blocked](screens/PhBlocked.webp) |  |
| [Phone: Set the fee](screens/PhFee.webp) |  |
| [Phone: Cancel an order](screens/PhCancel.webp) |  |
| [Phone: After cancelling](screens/PhCancelled.webp) |  |

## Take, change and record an order on one screen

Issue: [#947](https://github.com/ttran1410/metsanilo-platform/issues/947)

| Screen | Shows |
|---|---|
| [New order](screens/NewOrder.webp) |  |
| [Take an order: Fill in the order](screens/NewOrder1.webp) | Customer, berries and day on one screen. The summary always shows what is left. |
| [Take an order: Not enough berries that day](screens/NewOrder2.webp) | Shown while you type. Create waits until the order fits. |
| [Take an order: Someone else took the litres](screens/NewOrder3.webp) | Nothing is saved, and everything you typed stays. |
| [Take an order: Connection lost](screens/NewOrder4.webp) | The app says plainly that it does not know, and that trying again is safe. |
| [Take an order: Order created](screens/NewOrder5.webp) | You land on the list, with the new order open and ready to confirm. |
| [Edit order](screens/EditOrder.webp) |  |
| [Change an order: Make the change](screens/Edit1.webp) | Changed values show the old one crossed out. |
| [Change an order: Someone else changed it first](screens/Edit2.webp) | Nobody’s work is overwritten. Your changes are listed so you can enter them again. |
| [Change an order: Saved](screens/Edit3.webp) | The order page shows the new values and who changed them. |
| [Record a past order: One screen, five questions](screens/Past1.webp) | Who, what, when, paid, and why it is recorded now. |
| [Record a past order: A day that has not come](screens/Past2.webp) | Each message sits at its field. A delivery also needs its fee. |
| [Record a past order: The connection failed](screens/Past3.webp) | Says plainly that we do not know, and that trying again is safe. |
| [Record a past order: Recorded](screens/Past4.webp) | Its number starts with H, so everybody sees it was added later. |
| [Phone: New order: customer](screens/PhNew1.webp) |  |
| [Phone: New order: berries and day](screens/PhNew2.webp) |  |
| [Phone: New order: handover and check](screens/PhNew3.webp) |  |
| [Phone: Order created](screens/PhCreated.webp) |  |
| [Phone: Edit order: same steps](screens/PhEdit.webp) |  |
| [Phone: Order changed](screens/PhSaved.webp) |  |
| [Phone: Past order: who](screens/PhPast1.webp) |  |
| [Phone: Past order: what and when](screens/PhPast2.webp) |  |
| [Phone: A day that has not come](screens/PhPastBad.webp) |  |
| [Phone: Past order: payment and reason](screens/PhPast3.webp) |  |
| [Phone: Past order: connection failed](screens/PhPastFail.webp) |  |
| [Phone: Past order recorded](screens/PhPastOk.webp) |  |

## Packing, pickup desk and deliveries

Issue: [#948](https://github.com/ttran1410/metsanilo-platform/issues/948)

| Screen | Shows |
|---|---|
| [Orders: packing](screens/Packing.webp) |  |
| [Orders: pickup desk](screens/Pickup.webp) |  |
| [Send a delivery: On the way](screens/Deliver4.webp) | At the door: take the money, mark delivered, or record that nobody was home. |
| [Send a delivery: Delivered](screens/Deliver5.webp) | Complete and paid. |
| [Phone: Packing: one big button per order](screens/PhPack.webp) |  |
| [Phone: Pickup desk](screens/PhPickup.webp) |  |
| [Phone: Take payment and hand over](screens/PhHand.webp) |  |
| [Phone: Hand over without payment](screens/PhLater.webp) |  |
| [Phone: Handed over](screens/PhHanded.webp) |  |
| [Phone: Handed over, still unpaid](screens/PhHanded2.webp) |  |
| [Phone: Deliveries: for the driver](screens/PhDrive.webp) |  |
| [Phone: Delivered: take the money first](screens/PhGiven.webp) |  |
| [Phone: Delivered](screens/PhDelivered.webp) |  |

## New dashboard

Issue: [#949](https://github.com/ttran1410/metsanilo-platform/issues/949)

| Screen | Shows |
|---|---|
| [Dashboard](screens/Main.webp) |  |
| [Phone: Today](screens/PhMain.webp) |  |

## Berry by day grid and safe planning

Issue: [#950](https://github.com/ttran1410/metsanilo-platform/issues/950)

| Screen | Shows |
|---|---|
| [Availability](screens/Availability.webp) |  |
| [Plan capacity: Choose berries and days](screens/Plan1.webp) | One short form. Dates start from what is on screen. |
| [Plan capacity: Some days are blocked](screens/Plan2.webp) | Says which day and why, with one button that solves it. |
| [Plan capacity: Ready to apply](screens/Plan3.webp) | Overwriting is a warning, not an error: you may want it. |
| [Plan capacity: A day changed meanwhile](screens/Plan4.webp) | Nothing is saved for any day, so the plan is never half done. |
| [Plan capacity: Plan applied](screens/Plan5.webp) | The week shows the new litres at once. |
| [Close and reopen a day: Say why](screens/Close1.webp) | Usual reasons are one click. The reason goes to the audit log. |
| [Close and reopen a day: Day is closed](screens/Close2.webp) | The day turns grey and says Closed, so it cannot be missed. |
| [Close and reopen a day: Reopen it](screens/Close3.webp) | Tells you what customers will see when you open it again. |
| [Close and reopen a day: Open again](screens/Close4.webp) | Back to normal. |
| [Phone: Availability: one day at a time](screens/PhAvail.webp) |  |
| [Phone: Change one day](screens/PhDay.webp) |  |
| [Phone: Day saved](screens/PhDaySaved.webp) |  |
| [Phone: Close a day](screens/PhClose.webp) |  |
| [Phone: Day closed](screens/PhClosed.webp) |  |
| [Phone: Plan many days](screens/PhPlan.webp) |  |
| [Phone: Too few litres for one day](screens/PhPlanBad.webp) |  |
| [Phone: Plan applied](screens/PhPlanOk.webp) |  |

Changed in [#1166](https://github.com/ttran1410/metsanilo-platform/issues/1166): − and + save each press at once, 5 L at a time. These pictures replace the litres field above.

| Screen | Shows |
|---|---|
| [Change one day by 5 L: Saving](screens/Step1.webp) | The pressed button turns. More presses still count. |
| [Change one day by 5 L: Saved](screens/Step2.webp) | A check on the button for a moment, and "Saved" as long as the message at the bottom. |
| [Change one day by 5 L: The day changed meanwhile](screens/Step3.webp) | The press is not saved, and the newest numbers show. |
| [Phone: Change one day by 5 L: Saving](screens/PhStep1.webp) | The day stays open, and Done works at once. |
| [Phone: Change one day by 5 L: Saved](screens/PhStep2.webp) | The panel covers the message at the bottom, so "Saved" stands under the litres. |
| [Phone: Change one day by 5 L: The day changed meanwhile](screens/PhStep3.webp) |  |

## New customer list, duplicates and erasing

Issue: [#951](https://github.com/ttran1410/metsanilo-platform/issues/951)

| Screen | Shows |
|---|---|
| [Customers](screens/Customers.webp) |  |
| [Join duplicate customers: Found by the system](screens/Merge1.webp) | Its own tab, with the reason in plain words. |
| [Join duplicate customers: Compare and choose](screens/Merge2.webp) | Shows what is kept and what is added. No value is lost silently. |
| [Join duplicate customers: A profile changed](screens/Merge3.webp) | The check runs again, so you never join old data. |
| [Join duplicate customers: Joined](screens/Merge4.webp) | The list of duplicates is empty, and it says so. |
| [Erase personal data: Not possible yet](screens/Erase1.webp) | Instead of a dead button, it says what to finish first. |
| [Erase personal data: Are you sure?](screens/Erase2.webp) | Lists what goes and what stays. Red, because it is final. |
| [Erase personal data: Erased](screens/Erase3.webp) | The page says it is done and does not offer it again. |
| [Change a setting: Customer levels](screens/Setting5.webp) | Who counts as VIP or regular. The numbers show the result before you save. |
| [Phone: Customers](screens/PhCust.webp) |  |
| [Phone: One customer](screens/PhPerson.webp) |  |
| [Phone: Join two profiles](screens/PhMerge.webp) |  |
| [Phone: Profiles joined](screens/PhJoined.webp) |  |

## New product list and editor

Issue: [#952](https://github.com/ttran1410/metsanilo-platform/issues/952)

| Screen | Shows |
|---|---|
| [Products](screens/Products.webp) |  |
| [Products: needs work](screens/NeedsWork.webp) |  |
| [Edit product](screens/ProductEdit.webp) |  |
| [Add a product: Name and first price](screens/Product1.webp) | Only what is needed to begin. |
| [Add a product: Fields to fix](screens/Product2.webp) | Each message is at its field, and the summary counts them. |
| [Add a product: Created, not on sale yet](screens/Product3.webp) | It worked, but the list shows honestly what is left to do. |
| [Add a product: On sale](screens/Product4.webp) | All five are done, so the whole card turns green. |
| [Remove a product: Delete?](screens/Remove1.webp) | Used only for a product nobody ever ordered. |
| [Remove a product: It is in use](screens/Remove2.webp) | Explains why, and offers what does work. |
| [Remove a product: Archived](screens/Remove3.webp) | It moves to the Archived tab, and one click brings it back. |
| [Phone: Products](screens/PhProducts.webp) |  |
| [Phone: Edit a product](screens/PhProduct.webp) |  |
| [Phone: A field is missing](screens/PhProductBad.webp) |  |
| [Phone: Product saved](screens/PhProductOk.webp) |  |

## Add photos from a computer or a phone

Issue: [#953](https://github.com/ttran1410/metsanilo-platform/issues/953)

| Screen | Shows |
|---|---|
| [Add and change photos: No photo yet](screens/Photo1.webp) | The empty area says what to do. The list on the right says what is missing. |
| [Add and change photos: Describe it](screens/Photo2.webp) | A short text in both languages, filled in with the product name. It is read aloud to people who cannot see. |
| [Add and change photos: Not a photo](screens/Photo3.webp) | Names the file and what works instead. Nothing else changes. |
| [Add and change photos: Photo added](screens/Photo4.webp) | The product is complete, so the card on the right turns green. |
| [Add and change photos: Change the order](screens/Photo5.webp) | Arrow buttons work with mouse, keyboard and touch. |
| [Add and change photos: Remove the main photo](screens/Photo6.webp) | When there are other photos, you choose the next main one in the same step. The only photo can also be removed; the product then shows under Needs work. |
| [Add and change photos: Removed](screens/Photo7.webp) | The next photo is now the main one. |
| [Add and change photos: Photos of the shop itself](screens/Photo8.webp) | Banner, story, logo and browser icon: one row each. |
| [Phone: Product without a photo](screens/PhPhoto.webp) |  |
| [Phone: Take or choose a photo](screens/PhPhotoFrom.webp) |  |
| [Phone: Describe the photo](screens/PhPhotoText.webp) |  |
| [Phone: Upload failed](screens/PhPhotoBad.webp) |  |
| [Phone: Photo added](screens/PhPhotoOk.webp) |  |
| [Phone: Photos of the shop itself](screens/PhStorePhotos.webp) |  |

## Simpler season page

Issues: [#954](https://github.com/ttran1410/metsanilo-platform/issues/954), and [#1070](https://github.com/ttran1410/metsanilo-platform/issues/1070) for many seasons

| Screen | Shows |
|---|---|
| [Seasons](screens/Seasons.webp) |  |
| [Seasons: many](screens/SeasonsMany.webp) | Only the rows scroll. The archived button stays under them. |
| [Tablet: Seasons, many](screens/SeasonsManyTablet.webp) | About three seasons above the open one. |
| [Open a season: Name and dates](screens/Season1.webp) | Nothing is visible to customers yet. |
| [Open a season: Add the berries](screens/Season2.webp) | An empty season shows the next step in the middle of the page. |
| [Open a season: Start, with one gap](screens/Season3.webp) | You may start anyway. It tells you who cannot be ordered yet. |
| [Open a season: Season is running](screens/Season4.webp) | Each berry shows if customers can buy it. |
| [Open a season: Pause everything](screens/Season5.webp) | Asks why, and promises that current orders are safe. |
| [Open a season: Paused](screens/Season6.webp) | A yellow state stays visible until you resume. |
| [Phone: Seasons](screens/PhSeasons.webp) |  |

## Decide on reviews one after another

Issue: [#955](https://github.com/ttran1410/metsanilo-platform/issues/955)

| Screen | Shows |
|---|---|
| [Reviews](screens/Reviews.webp) |  |
| [Decide on a review: Publish?](screens/Review1.webp) | Shows exactly what visitors will see, with the name. |
| [Decide on a review: Published](screens/Review2.webp) | The count goes down and the next review is open. |
| [Decide on a review: Reject it](screens/Review3.webp) | Pick a reason. The review is kept, so you can change your mind. |
| [Decide on a review: All decided](screens/Review4.webp) | An empty list that means “well done”, not “broken”. |
| [Phone: Reviews to decide](screens/PhReviews.webp) |  |
| [Phone: Decide on a review](screens/PhReview.webp) |  |
| [Phone: Review published](screens/PhReviewed.webp) |  |

## Try and publish a theme safely

Issue: [#956](https://github.com/ttran1410/metsanilo-platform/issues/956)

| Screen | Shows |
|---|---|
| [Storefront](screens/Storefront.webp) |  |
| [Change how the shop looks: Try a theme](screens/Theme1.webp) | The preview changes, and a line says that customers still see the old one. |
| [Change how the shop looks: Publish?](screens/Theme2.webp) | One short question. |
| [Change how the shop looks: It is live](screens/Theme3.webp) | The Live mark moves to the new theme. |
| [Change how the shop looks: Go back to the old one](screens/Theme4.webp) | Undo is safe here: it puts the earlier version back. |
| [Phone: Storefront theme](screens/PhStore.webp) |  |

## Reports on one screen

Issue: [#957](https://github.com/ttran1410/metsanilo-platform/issues/957)

| Screen | Shows |
|---|---|
| [Reports](screens/Reports.webp) |  |
| [Read and export a report: Loading](screens/Report1.webp) | Grey shapes where the numbers will be. Filters already work. |
| [Read and export a report: No sales in this period](screens/Report2.webp) | Says why it is empty and offers the nearest useful step. |
| [Read and export a report: Could not load](screens/Report3.webp) | Only the report failed. The menu and filters still work. |
| [Read and export a report: Exported](screens/Report4.webp) | Confirms what is in the file. |
| [Phone: Sales report](screens/PhReports.webp) |  |

## Users, roles and first passwords

Issue: [#958](https://github.com/ttran1410/metsanilo-platform/issues/958)

| Screen | Shows |
|---|---|
| [Users](screens/Users.webp) |  |
| [Add and suspend a user: Who, and what they do](screens/User1.webp) | Roles are explained in words, not as a permission list. |
| [Add and suspend a user: Email is in use](screens/User2.webp) | The message says who has it. |
| [Add and suspend a user: Account created](screens/User3.webp) | The one success that stays open: the password is shown only once. |
| [Add and suspend a user: Suspend](screens/User4.webp) | Says what happens to open sessions and old work. |
| [Add and suspend a user: Suspended](screens/User5.webp) | The state shows in the list and in the panel. |
| [Phone: Users](screens/PhUsers.webp) |  |
| [Phone: One user](screens/PhUser.webp) |  |

## An audit log people can read

Issue: [#959](https://github.com/ttran1410/metsanilo-platform/issues/959)

| Screen | Shows |
|---|---|
| [Audit log](screens/Audit.webp) |  |
| [Find out who did what: Open an event](screens/Audit1.webp) | Before and after, side by side, in the panel. The audit log opens like this, so it is the same picture. |
| [Find out who did what: Nothing found](screens/Audit2.webp) | Names the filters that hide the result, with one click to clear them. |
| [Find out who did what: Exported](screens/Audit3.webp) | Says how many events are in the file. |
| [Phone: Audit log](screens/PhAudit.webp) |  |
| [Phone: One event](screens/PhAuditOne.webp) |  |

## Settings in sections with one save button

Issue: [#960](https://github.com/ttran1410/metsanilo-platform/issues/960)

| Screen | Shows |
|---|---|
| [Settings](screens/Settings.webp) |  |
| [Change a setting: Something changed](screens/Setting1.webp) | The top bar counts what is not saved. |
| [Change a setting: A value is wrong](screens/Setting2.webp) | Points to the field and shows the right form. |
| [Change a setting: Leaving without saving](screens/Setting3.webp) | Asked only when there is something to lose. |
| [Change a setting: Saved](screens/Setting4.webp) | The bar goes back to quiet. |
| [Phone: Settings: pick a section](screens/PhSettings.webp) |  |
| [Phone: Change a setting](screens/PhShop.webp) |  |
| [Phone: Setting saved](screens/PhShopOk.webp) |  |

## Search everything, and notifications

Issue: [#961](https://github.com/ttran1410/metsanilo-platform/issues/961)

| Screen | Shows |
|---|---|
| [Notifications](screens/Notifications.webp) |  |
| [Clear notifications: Mark all as read?](screens/Note1.webp) | Says how many, and that the orders themselves do not change. |
| [Clear notifications: Up to date](screens/Note2.webp) | The blue dot on the bell is gone. |
| [Phone: Search everything](screens/PhSearch.webp) |  |
| [Phone: Notifications](screens/PhNotes.webp) |  |

## Sign-in, first password and my profile

Issue: [#962](https://github.com/ttran1410/metsanilo-platform/issues/962)

| Screen | Shows |
|---|---|
| [Sign in: Sign in](screens/Sign1.webp) | The cursor is already in the first empty field. |
| [Sign in: Wrong email or password](screens/Sign2.webp) | Does not say which one, so nobody can test who works here. |
| [Sign in: First time: choose your own](screens/Sign3.webp) | Each rule gets a tick while you type. One field and an eye button, no second field to repeat. |
| [Sign in: Password changed](screens/Sign4.webp) | Stays on the page, because the next step is right below it. |
| [Sign in: First password too old](screens/Sign5.webp) | It works for 24 hours. Says who can help. |
| [My profile: My profile](screens/Prof2.webp) | What you may not change is shown as text, not as a locked field. |
| [My profile: Sign out the other device](screens/Prof3.webp) | For a lost phone or a borrowed computer. |
| [My profile: Change password](screens/Prof4.webp) | The same rules and ticks as at the first sign-in. |
| [My profile: Name saved](screens/Prof5.webp) | The name in the left menu changes at once. |
| [My profile: Other device signed out](screens/Prof6.webp) | The list shows only this device. |
| [Signed out: come back to the same place](screens/StateSession.webp) |  |
| [Phone: Sign in](screens/PhSign.webp) |  |
| [Phone: Wrong email or password](screens/PhSignBad.webp) |  |
| [Phone: First time: choose your own](screens/PhFirst.webp) |  |
| [Phone: Password changed](screens/PhSignNew.webp) |  |
| [Phone: First password too old](screens/PhSignOld.webp) |  |
| [Phone: My profile](screens/PhProfile.webp) |  |
| [Phone: Sign out the other device](screens/PhDevice.webp) |  |
| [Phone: Other device signed out](screens/PhDeviceOk.webp) |  |
| [Phone: Change password](screens/PhPass.webp) |  |

## Country, usual city, time zone and postcodes

Issue: [#1172](https://github.com/ttran1410/metsanilo-platform/issues/1172). Clickable: [shop-location.tar.xz](shop-location.tar.xz).

| Screen | Shows |
|---|---|
| [Settings: Location](screens/LocSettings.webp) | A part of Shop details, under Contact. The time there now stands below the time zone. |
| [Settings: another country](screens/LocCountry.webp) | Selects a time zone of that country and empties the usual city. The note says what changes and what does not. |
| [Settings: a colleague changed it too](screens/LocConflict.webp) | The same message as for every other setting. |
| [Settings: may only read](screens/LocView.webp) | The same line as in every other section. |
| [New order: delivery](screens/LocOrder.webp) | The usual city is filled in. Clicking the field selects it, so typing replaces it. |
| [New order: a shop in Norway](screens/LocAbroad.webp) | A number without a country code is read as Norwegian, and a postcode of four digits is accepted. |
| [Shop: home delivery](screens/LocShop.webp) | The usual city is filled in, with a line that says when to change it. The page is the new reservation form (#1141). |
| [Phone: Settings: Location](screens/PhLocSettings.webp) |  |
| [Phone: Settings: another country](screens/PhLocCountry.webp) |  |
| [Phone: Settings: a colleague changed it too](screens/PhLocConflict.webp) |  |
| [Phone: Settings: may only read](screens/PhLocView.webp) |  |
| [Phone: New order: delivery](screens/PhLocOrder.webp) |  |
| [Phone: New order: a shop in Norway](screens/PhLocAbroad.webp) |  |
| [Phone: Shop: home delivery](screens/PhLocShop.webp) |  |

## Finding the country and the usual city

Issue: [#1229](https://github.com/ttran1410/metsanilo-platform/issues/1229). Clickable: [country-city.tar.xz](country-city.tar.xz).

| Screen | Shows |
|---|---|
| [Settings: the list of countries](screens/LocFlags.webp) | Flags, codes and a search, with the chosen country marked. |
| [Settings: towns for the usual city](screens/LocTowns.webp) | Up to six towns that start with the text. |
| [Settings: a name that is in no list](screens/LocOwnTown.webp) | It can be saved. The line only says that the list does not have it. |
| [Phone: Settings: the list of countries](screens/PhLocFlags.webp) | The page moves just enough to show the whole list above the Save bar. |
| [Phone: Settings: towns for the usual city](screens/PhLocTowns.webp) |  |
| [Phone: Settings: a name that is in no list](screens/PhLocOwnTown.webp) |  |

## Customer suggestions

Issue: [#1173](https://github.com/ttran1410/metsanilo-platform/issues/1173). The suggestions while typing ([#1174](https://github.com/ttran1410/metsanilo-platform/issues/1174)), second names ([#1175](https://github.com/ttran1410/metsanilo-platform/issues/1175)), the question who is ordering ([#1176](https://github.com/ttran1410/metsanilo-platform/issues/1176)), that question on a website order ([#1177](https://github.com/ttran1410/metsanilo-platform/issues/1177)) and changing the customer of an order ([#1178](https://github.com/ttran1410/metsanilo-platform/issues/1178)) are built. The pictures and the clickable prototype are in [customer-suggestions/](customer-suggestions/README.md).

## Data ends soon

The end day on the customer's page is built ([#1224](https://github.com/ttran1410/metsanilo-platform/issues/1224)), the list is not ([#1225](https://github.com/ttran1410/metsanilo-platform/issues/1225)). The plan, the pictures and the clickable prototype are in [data-ends-soon/](data-ends-soon/README.md#pictures).

## Remove the old design and check everything

Issue: [#963](https://github.com/ttran1410/metsanilo-platform/issues/963)

| Screen | Shows |
|---|---|
| [What changes in each module](screens/Review.webp) |  |
