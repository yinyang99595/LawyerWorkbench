import { useEffect, useRef } from 'react';

interface Actions {
  create(): void;
  back(): void;
  search(): void;
}

export function useShortcuts(actions: Actions) {
  const composingRef = useRef(false);
  useEffect(() => {
    const composing = composingRef;
    const start = () => { composing.current = true; };
    const end = () => { composing.current = false; };
    const keydown = (event: KeyboardEvent) => {
      if (composing.current || event.defaultPrevented || event.metaKey || event.shiftKey || event.isComposing || event.keyCode === 229) return;
      const key = event.key.toLowerCase();
      const dialog = document.querySelector('[role="dialog"],[role="alertdialog"]');
      if (dialog) {
        if (key === 'escape') dialog.querySelector<HTMLButtonElement>('[data-continue]')?.click();
        return;
      }
      const target = event.target instanceof HTMLElement ? event.target : null;
      const multiline = target instanceof HTMLTextAreaElement || target?.isContentEditable;
      const find = (selector: string) => document.querySelector<HTMLElement>(selector);
      if (event.altKey && !event.ctrlKey && key === 'arrowleft') {
        event.preventDefault();
        if (!event.repeat) actions.back();
        return;
      }
      if (event.altKey) return;
      if (!event.ctrlKey) {
        if (key === 'escape' && !event.repeat) {
          const cancel = find('[data-quick-menu][aria-expanded="true"]') ?? find('main [data-cancel]');
          if (cancel) { event.preventDefault(); cancel.click(); }
        }
        return;
      }
      if (key === 'k') { event.preventDefault(); actions.search(); return; }
      if (key === 'f') {
        event.preventDefault();
        const input = document.querySelector<HTMLInputElement>('main .case-search input, main input.case-search, main input[placeholder^="搜索"]')
          ?? document.querySelector<HTMLInputElement>('main .case-picker input');
        if (input) { input.focus(); input.select(); } else actions.search();
        return;
      }
      if (key === 'n') {
        event.preventDefault();
        if (!event.repeat && !multiline) actions.create();
        return;
      }
      if (key !== 's' && key !== 'enter') return;
      if (key === 'enter' && multiline) return;
      event.preventDefault();
      if (event.repeat || target?.closest('.global-search')) return;
      const scope = target?.closest('[data-editor], .document-upload-form, form.case-form');
      const submit = scope?.querySelector<HTMLButtonElement>('[data-save],button[type="submit"]:not([data-more])')
        ?? find('main form.case-form button[type="submit"]:not([data-more])');
      submit?.click();
    };
    window.addEventListener('keydown', keydown);
    window.addEventListener('compositionstart', start);
    window.addEventListener('compositionend', end);
    return () => {
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('compositionstart', start);
      window.removeEventListener('compositionend', end);
    };
  }, [actions]);
}
