import { useId } from 'react';
import { EXPLAIN, type Term } from '../explain';

// A ⓘ button (or a labelled chip) that opens a plain-language card. Uses the native popover
// attribute: top layer, closes on outside click or Esc, works with touch and keyboard.
export function Explain({ term, chip = false }: { term: Term; chip?: boolean }) {
  const id = useId();
  const e = EXPLAIN[term];
  return (
    <>
      <button
        type="button"
        popoverTarget={id}
        aria-label={`Explain: ${e.title}`}
        className={
          chip
            ? 'rounded-full border border-sky-400 px-2 py-0.5 text-xs text-sky-700 hover:bg-sky-50 dark:text-sky-300 dark:hover:bg-sky-950'
            : 'group inline-flex h-6 w-6 items-center justify-center align-middle'
        }
      >
        {chip ? (
          `${e.title} ?`
        ) : (
          <span className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-sky-500 text-[10px] font-bold leading-none text-sky-700 group-hover:bg-sky-50 dark:text-sky-300 dark:group-hover:bg-sky-950">
            ?
          </span>
        )}
      </button>
      <div
        id={id}
        popover="auto"
        className="m-auto max-w-md rounded-lg border border-slate-300 bg-white p-4 text-left text-sm font-normal text-slate-900 shadow-xl backdrop:bg-black/30 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
      >
        <h3 className="mb-2 font-semibold">{e.title}</h3>
        {e.body.map((p, i) => <p key={i} className="mb-2">{p}</p>)}
        <button type="button" popoverTarget={id} popoverTargetAction="hide" className="mt-1 rounded border border-slate-300 px-2 py-1 dark:border-slate-600">
          Got it
        </button>
      </div>
    </>
  );
}

// A row of labelled chips: "Key terms: [vruntime ?] [lag ?] ..."
export function Terms({ terms }: { terms: Term[] }) {
  return (
    <div className="flex flex-wrap items-center gap-1 text-xs">
      <span className="text-slate-500 dark:text-slate-400">Key terms:</span>
      {terms.map((t) => <Explain key={t} term={t} chip />)}
    </div>
  );
}
