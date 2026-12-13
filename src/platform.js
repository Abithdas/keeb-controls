// What a browser and the desktop app do differently: questions and saving files.

// Asks in the page itself. The webview on a Mac has no confirm(), and then nothing would happen at all.
// `yes` names what happens, e.g. "Delete".
export function ask(text, yesText = 'Continue') {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    dialog.className = 'ask';
    dialog.ariaLabel = text;
    const message = Object.assign(document.createElement('p'), { textContent: text });
    const row = Object.assign(document.createElement('div'), { className: 'buttons' });
    // Answers at once: the dialog's own close event can come late in a window that is not being drawn.
    const finish = answer => { dialog.close(); dialog.remove(); resolve(answer); };
    const yes = Object.assign(document.createElement('button'), { className: 'primary', textContent: yesText, onclick: () => finish(true) });
    const no = Object.assign(document.createElement('button'), { textContent: 'Cancel', onclick: () => finish(false) });
    row.append(no, yes);
    dialog.append(message, row);
    dialog.oncancel = () => finish(false); // Escape
    document.body.append(dialog);
    dialog.showModal();
    no.focus();
  });
}

// Gives back a sentence to show. The desktop app saves into the Downloads folder.
export async function saveFile(name, text) {
  const core = window.__TAURI__?.core;
  if (core) {
    try {
      return `Saved as ${await core.invoke('save_file', { name, text })}`;
    } catch (message) {
      throw new RangeError(`The file could not be saved: ${message}`);
    }
  }
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text], { type: 'application/json' })), download: name });
  link.click();
  URL.revokeObjectURL(link.href);
  return `Saved ${name} with your browser's downloads.`;
}
