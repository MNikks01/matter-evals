"use client";

import { useActionState, useEffect, useRef } from "react";
import { addItem, createSet, createVendor, startRun, type FormState, type VendorState } from "./actions";

export const input = "rounded-md border border-zinc-300 bg-transparent px-2 py-1 text-sm dark:border-zinc-700";
export const button =
  "rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900";
const box = "rounded-lg border border-zinc-200 p-4 dark:border-zinc-800";
const initial: FormState = { error: null, done: 0 };

/** Clears the form after each success. */
function useReset(done: number) {
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (done) ref.current?.reset();
  }, [done]);
  return ref;
}

const FormError = ({ text }: { text: string | null }) => (text ? <p className="w-full text-sm text-red-600">{text}</p> : null);

export function NewSetForm() {
  const [state, action, pending] = useActionState(createSet, initial);
  const ref = useReset(state.done);
  return (
    <form ref={ref} action={action} className={`flex flex-wrap items-end gap-3 ${box}`}>
      <label className="flex flex-col gap-1 text-sm">
        Eval set name
        <input name="name" required maxLength={200} placeholder="Commercial contracts Q4" className={`${input} w-64`} />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Practice area
        <input name="practiceArea" maxLength={100} placeholder="Commercial" className={`${input} w-48`} />
      </label>
      <button disabled={pending} className={button}>
        {pending ? "Creating…" : "Create eval set"}
      </button>
      <FormError text={state.error} />
    </form>
  );
}

export function ItemBuilder({ setId }: { setId: number }) {
  const [state, action, pending] = useActionState(addItem, initial);
  const ref = useReset(state.done);
  const area = `${input} w-full`;
  return (
    <form ref={ref} action={action} className={`space-y-3 ${box}`}>
      <h2 className="text-lg font-semibold">Add a question</h2>
      <input type="hidden" name="setId" value={setId} />
      <label className="flex flex-col gap-1 text-sm">
        Question
        <textarea name="question" required rows={2} maxLength={4000} className={area} />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Matter context (optional, anonymised; sent to vendors)
        <textarea name="context" rows={2} maxLength={20000} className={area} />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Reference answer
        <textarea name="goldAnswer" required rows={3} maxLength={8000} className={area} />
      </label>
      <div className="grid gap-3 md:grid-cols-3">
        <label className="flex flex-col gap-1 text-sm">
          Key points (one per line)
          <textarea name="keyPoints" rows={3} placeholder="void under s. 27" className={area} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Required authorities (one per line)
          <textarea name="citations" rows={3} placeholder="Indian Contract Act 1872 Section 27" className={area} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Tags (one per line)
          <textarea name="tags" rows={3} placeholder="employment" className={area} />
        </label>
      </div>
      <button disabled={pending} className={button}>
        {pending ? "Adding…" : "Add question"}
      </button>
      <FormError text={state.error} />
    </form>
  );
}

export function NewVendorForm() {
  const [state, action, pending] = useActionState<VendorState, FormData>(createVendor, { ...initial, secret: null });
  const ref = useReset(state.done);
  return (
    <form ref={ref} action={action} className={`flex flex-wrap items-end gap-3 ${box}`}>
      <label className="flex flex-col gap-1 text-sm">
        Vendor name
        <input name="name" required maxLength={200} className={`${input} w-56`} />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        HTTPS endpoint (leave empty to upload answers instead)
        <input name="url" type="url" maxLength={2000} placeholder="https://vendor.example/answer" className={`${input} w-96`} />
      </label>
      <button disabled={pending} className={button}>
        {pending ? "Adding…" : "Add vendor"}
      </button>
      <FormError text={state.error} />
      {state.secret && (
        <p className="w-full text-sm">
          Signing secret, shown once: <code className="rounded bg-zinc-100 px-1 dark:bg-zinc-800">{state.secret}</code>. The vendor checks{" "}
          <code>x-mev-signature</code> with it.
        </p>
      )}
    </form>
  );
}

export function StartRunForm({ setId, vendors }: { setId: number; vendors: { id: number; name: string; api: boolean }[] }) {
  const [state, action, pending] = useActionState(startRun, initial);
  return (
    <form action={action} className={`space-y-3 ${box}`}>
      <h2 className="text-lg font-semibold">Run a vendor on this set</h2>
      <input type="hidden" name="setId" value={setId} />
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          Vendor
          <select name="vendorId" required className={input} defaultValue="">
            <option value="" disabled>
              Choose…
            </option>
            {vendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name} {v.api ? "(API)" : "(uploaded answers)"}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Label
          <input name="label" maxLength={200} placeholder="Pilot, week 1" className={`${input} w-48`} />
        </label>
        <button disabled={pending} className={button}>
          {pending ? "Starting…" : "Start run"}
        </button>
      </div>
      <label className="flex flex-col gap-1 text-sm">
        Uploaded answers (JSON, only for a vendor without an API)
        <textarea
          name="answers"
          rows={3}
          placeholder='[{"itemId": 1, "answer": "...", "citations": ["..."]}]'
          className={`${input} w-full font-mono`}
        />
      </label>
      <FormError text={state.error} />
    </form>
  );
}
