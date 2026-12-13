// Edits show on the page at once and go to the keyboard in the background. Everything that came in while the keyboard
// was busy is saved together, as one write of the last state; each edit stays its own undo step.
// `history` is only what the keyboard has accepted. A failed write drops the edits in it, so the page shows the truth again.
//   enqueue(job)  runs keyboard jobs one at a time
//   prepare()     runs before the edits are replayed, e.g. to notice a change made on the keyboard itself
//   save(state)   brings the keyboard to that state
// An edit can run more than once, so it must depend on nothing but the history it is given.
export function createEdits({ history, enqueue, prepare = () => {}, save }) {
  let waiting = [];
  let scheduled = false;
  let preview = null;

  async function flush() {
    scheduled = false;
    const batch = [...waiting];
    const settled = [];
    try {
      await prepare();
      const draft = history.fork();
      const good = [];
      for (const edit of batch) {
        try {
          edit.act(draft);
          good.push(edit);
        } catch (error) {
          settled.push(() => edit.reject(error));
        }
      }
      if (good.length) {
        try {
          await save(draft.current);
          history.adopt(draft);
          settled.push(...good.map(edit => edit.resolve));
        } catch (error) {
          settled.push(...good.map(edit => () => edit.reject(error)));
        }
      }
    } catch (error) {
      settled.push(...batch.map(edit => () => edit.reject(error)));
    }
    waiting = waiting.slice(batch.length);
    preview = null;
    settled.forEach(settle => settle());
  }

  return {
    // `act(history)` commits, undoes or redoes on the history it is given, or throws.
    add(act) {
      preview = null;
      return new Promise((resolve, reject) => {
        waiting.push({ act, resolve, reject });
        if (scheduled) return;
        scheduled = true;
        enqueue(flush);
      });
    },
    get saving() { return waiting.length > 0; },
    // The history as it will be once everything is saved.
    get shown() {
      if (!waiting.length) return history;
      if (!preview) {
        preview = history.fork();
        for (const { act } of waiting) try { act(preview); } catch { /* reported when it is its turn to be saved */ }
      }
      return preview;
    },
  };
}
