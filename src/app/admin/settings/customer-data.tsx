import { CHAT_COUNTS_KEPT_MONTHS, CHAT_QUESTIONS_KEPT_DAYS, CONTACT_CONFIRMATION_MONTHS, DATA_END_WARNING_MONTHS, PROFILE_KEPT_MONTHS } from "@/domain/customer-data-periods";
import type { CleanedKind } from "@/domain/data-cleanup";
import { MESSAGES_KEPT_MONTHS } from "@/domain/inbox/inbox-values";
import { ARCHIVE_DAYS } from "@/domain/waiting-list-values";
import { Block } from "./settings-sections";

const Text = ({ children }: { children: string }) => <p className="ui-settings-wide">{children}</p>;

/** What the cleanup deletes, and when (#1194). Another page that starts it also belongs in the sentence under these. */
const DELETED_BY_ITSELF: Record<CleanedKind, string> = {
  requestCounts: "Request counts: the next day. They count how often one visitor sends a form, to stop misuse. No network address is kept.",
  waitingPlaces: `Places in the waiting list: ${ARCHIVE_DAYS} days after they move to the Archive. Places without a day: also when their harvest ends.`,
  inboxMessages: `Messages and notes in the inbox: ${MESSAGES_KEPT_MONTHS} months after each one came, unless the customer has a hold. A conversation left without messages goes with them.`,
  chatCounts: `Chat counts: ${CHAT_COUNTS_KEPT_MONTHS} months after their day. They say how often each topic was asked and whether the answer helped, nothing about who asked.`,
  chatQuestions: `Questions the chat did not understand: ${CHAT_QUESTIONS_KEPT_DAYS} days after the first time. Numbers, addresses and words that look like names are taken out before they are kept.`,
};

/** Text only: ADR-0016, 0018, 0019 and 0025 decide the periods, not a setting (#1120). */
export function CustomerData() {
  return <>
    <Block title="Customer profiles" help="Name, phone, email, address and notes.">
      <Text>{`Can be erased ${PROFILE_KEPT_MONTHS} months after the day of the customer’s last order, also when it was cancelled, or their last message in the inbox, whichever is later. Not while an order is open or they wait in line.`}</Text>
      <Text>{`Without any order or message, the ${PROFILE_KEPT_MONTHS} months count from the day the profile was added.`}</Text>
      <Text>A profile is never erased by itself. Somebody has to start it.</Text>
      <Text>{`${DATA_END_WARNING_MONTHS} months before the end, the customer appears in Customers, under Data ends soon.`}</Text>
    </Block>
    <Block title="Kept longer" help="Set on the customer’s page.">
      <Text>{`A confirmed contact keeps the profile for ${CONTACT_CONFIRMATION_MONTHS} months from that day.`}</Text>
      <Text>A hold keeps it until the day you choose, for example during a dispute.</Text>
    </Block>
    <Block title="When a customer asks" help="Erase it on the customer’s page.">
      <Text>You do not have to wait. Only an open order or a hold stops it.</Text>
    </Block>
    <Block title="What stays" help="Also after a profile is erased.">
      <Text>Orders and their totals, with the name, contact details and address written on them. No end date is decided yet.</Text>
      <Text>The stars and text of reviews, without the name.</Text>
      <Text>The audit log.</Text>
    </Block>
    <Block title="Deleted by itself" help="Nobody has to start it.">
      {Object.values(DELETED_BY_ITSELF).map((line) => <Text key={line}>{line}</Text>)}
      <Text>It happens when somebody opens the dashboard, so it can come later than this. What is older is never shown.</Text>
      <Text>A day ends at midnight in the time zone of Shop details.</Text>
      <Text>The audit log shows how much was deleted each day, without names.</Text>
    </Block>
  </>;
}
