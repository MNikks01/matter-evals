import { review } from "./actions";
import { button, input } from "./forms";

/** A lawyer's verdict on one answer; it overrides the judge's. Works without JavaScript. */
export function ReviewForm({ runItemId, back, current }: { runItemId: number; back: string; current: string | null }) {
  return (
    <form action={review} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="runItemId" value={runItemId} />
      <input type="hidden" name="back" value={back} />
      <label className="flex flex-col gap-1 text-xs">
        Verdict
        <select name="verdict" required defaultValue={current ?? ""} className={input} aria-label={`Verdict for answer ${runItemId}`}>
          <option value="" disabled>
            Choose…
          </option>
          <option value="correct">Correct</option>
          <option value="partial">Partial</option>
          <option value="incorrect">Incorrect</option>
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs">
        Note
        <input name="note" maxLength={2000} className={`${input} w-48`} />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        Reviewer
        <input name="by" required maxLength={100} className={`${input} w-32`} aria-label={`Reviewer for answer ${runItemId}`} />
      </label>
      <button className={button}>Save</button>
    </form>
  );
}
