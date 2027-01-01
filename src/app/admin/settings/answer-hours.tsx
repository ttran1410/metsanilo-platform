import { WEEKDAYS, LATE_ANSWER_HOURS, type AnswerHours } from "@/domain/answer-hours";
import { answerHoursSchema } from "@/app/api/admin/shop-settings/schema";
import { AdminField } from "../ui/admin-controls";
import { fieldId } from "./settings-model";
import { change, type SettingsForm } from "./settings-sections";

/** When staff answer the website chat (#1438). The days and the two times are one setting, so its message goes to the part that is wrong. */
export function AnswerHoursFields({ form }: { form: SettingsForm }) {
  const row = form.state.draft.shop![0];
  const hours = row.answerHours;
  const canEdit = form.canEdit("shop");
  const set = (values: Partial<AnswerHours>) => change({ form, part: "shop", row }, { answerHours: { ...hours, ...values } });
  const checked = answerHoursSchema.safeParse(hours);
  const problem = form.errors[fieldId("shop", "shop", "answerHours")] && !checked.success ? checked.error.issues[0] : undefined;
  const wrong = (part: keyof AnswerHours) => problem?.path[0] === part ? problem.message : undefined;
  const time = (part: "from" | "to", label: string) => <AdminField label={label} error={wrong(part)}>{(control) => <input {...control} type="time" value={hours[part]} disabled={!canEdit} onChange={(event) => set({ [part]: event.target.value })} />}</AdminField>;
  return <>
    <fieldset className="ui-settings-wide ui-settings-days" aria-describedby={wrong("days") ? "answer-days-error" : undefined}>
      <legend className="ui-field-label">Days when we answer</legend>
      <div className="ui-settings-checks">{WEEKDAYS.map((name, index) => {
        const day = index + 1;
        return <label key={day} className="ui-settings-check"><input type="checkbox" checked={hours.days.includes(day)} disabled={!canEdit} aria-invalid={wrong("days") ? true : undefined} onChange={(event) => set({ days: event.target.checked ? [...hours.days, day].sort() : hours.days.filter((other) => other !== day) })} /><span>{name}</span></label>;
      })}</div>
      {wrong("days") && <span id="answer-days-error" className="ui-field-error" role="alert">{wrong("days")}</span>}
    </fieldset>
    {time("from", "From")}{time("to", "To")}
    <p className="ui-field-hint ui-settings-wide">After {LATE_ANSWER_HOURS} hours without an answer, the customer shows as late. Only these days and hours count.</p>
  </>;
}
