import { CONTACT_CONFIRMATION_MONTHS, PROFILE_KEPT_MONTHS } from "@/domain/customer-data-periods";
import { Block } from "./settings-sections";

const Text = ({ children }: { children: string }) => <p className="ui-settings-wide">{children}</p>;

/** Text only: ADR-0016, 0018 and 0019 decide the periods, not a setting (#1120). */
export function CustomerData() {
  return <>
    <Block title="Customer profiles" help="Name, phone, email, address and notes.">
      <Text>{`Can be erased ${PROFILE_KEPT_MONTHS} months after the day of the customer’s last order, also when it was cancelled. Not while an order is open.`}</Text>
      <Text>{`Without any order, the ${PROFILE_KEPT_MONTHS} months count from the day the profile was added.`}</Text>
      <Text>Nothing is erased by itself. Somebody has to start it.</Text>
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
  </>;
}
