import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Local (browser) draft of an editor's unsaved work, kept in localStorage.
 * Used by the Pack builder (usePackDraft) and the combo builder.
 *
 * - The key names the shop and the thing being edited (`new` or its id), so one
 *   draft can never be restored into another.
 * - A draft found on open is only *offered* (`pendingDraft`): it is applied only
 *   when the merchant chooses Restore, and can always be discarded.
 * - Autosave is debounced and runs only while the form differs from the baseline
 *   (what the editor opened with, or last saved); it is paused while a found
 *   draft waits for a decision. After a save, `markSaved` moves the baseline and
 *   removes the draft; autosave keeps working for later edits.
 * - The stored value holds editor data only, no tokens or credentials.
 */

const AUTOSAVE_DELAY_MS = 600;

export function localDraftKey(prefix, shop, id) {
  return `${prefix}:${shop || 'shop'}:${id || 'new'}`;
}

export function readLocalDraft(key) {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !parsed.form) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeDraft(key, form) {
  try { window.localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), form })); } catch { /* storage full/blocked: a draft is best effort */ }
}

export function removeLocalDraft(key) {
  try { window.localStorage.removeItem(key); } catch { /* ignore */ }
}

/** Every draft of one editor for one shop: [{ key, id, savedAt, form }] (client only). */
export function listLocalDrafts(prefix, shop) {
  const start = `${prefix}:${shop || 'shop'}:`;
  const out = [];
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (!key || !key.startsWith(start)) continue;
      const draft = readLocalDraft(key);
      if (draft) out.push({ key, id: key.slice(start.length), savedAt: Number(draft.savedAt) || 0, form: draft.form });
    }
  } catch { /* storage blocked: no drafts */ }
  return out;
}

/**
 * @param {string} key                Result of localDraftKey()
 * @param {object} form               Current editor form state (JSON-serialisable)
 * @param {object} initial            Form the editor started from
 * @param {number|null} serverUpdatedAt  ms timestamp of the saved record: drafts from before it are dropped
 * @param {{ warnOnLeave?: boolean }} options  warnOnLeave: ask the browser to confirm closing / reloading the
 *   tab while there is unsaved work (default on; the combo builder keeps the draft instead)
 */
export default function useLocalDraft(key, form, initial, serverUpdatedAt = null, { warnOnLeave = true } = {}) {
  const [baselineJson, setBaselineJson] = useState(() => JSON.stringify(initial));
  const [pendingDraft, setPendingDraft] = useState(null);
  const [checked, setChecked] = useState(false);
  const [lastAutosave, setLastAutosave] = useState(null);
  const formJson = JSON.stringify(form);
  const dirty = formJson !== baselineJson;
  const keyRef = useRef(key);
  keyRef.current = key;
  const latestRef = useRef(null);
  // Form the merchant threw away (dropChanges): never written back as a draft.
  const droppedRef = useRef(null);

  // Look for an existing draft once per key (client only).
  useEffect(() => {
    const stored = readLocalDraft(key);
    const stale = stored && serverUpdatedAt && stored.savedAt <= serverUpdatedAt;
    const identical = stored && JSON.stringify(stored.form) === baselineJson;
    if (stale || identical) removeLocalDraft(key);
    setPendingDraft(stored && !stale && !identical ? stored : null);
    setChecked(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // Debounced autosave; paused while a stored draft is waiting for a decision.
  useEffect(() => {
    if (!checked || pendingDraft || droppedRef.current === formJson) return undefined;
    if (!dirty) { removeLocalDraft(keyRef.current); return undefined; }
    const timer = setTimeout(() => { writeDraft(keyRef.current, JSON.parse(formJson)); setLastAutosave(Date.now()); }, AUTOSAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [formJson, dirty, checked, pendingDraft]);

  // Leaving within the autosave delay (another admin page, closing the tab)
  // still keeps the last edit: written at once when the editor goes away.
  latestRef.current = { formJson, dirty, checked, pendingDraft };
  useEffect(() => {
    const flush = () => {
      const now = latestRef.current;
      if (!now || !now.checked || now.pendingDraft || !now.dirty || droppedRef.current === now.formJson) return;
      writeDraft(keyRef.current, JSON.parse(now.formJson));
    };
    window.addEventListener('pagehide', flush);
    return () => { window.removeEventListener('pagehide', flush); flush(); };
  }, []);

  // Warn on tab close / reload only when there is unsaved work.
  useEffect(() => {
    if (!dirty || !warnOnLeave) return undefined;
    const handler = (event) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty, warnOnLeave]);

  const discardDraft = useCallback(() => { removeLocalDraft(keyRef.current); setPendingDraft(null); }, []);
  const takeDraft = useCallback(() => { const draft = pendingDraft; setPendingDraft(null); return draft; }, [pendingDraft]);
  /** Call after a successful server save with the form the server now holds. */
  const markSaved = useCallback((savedForm) => { removeLocalDraft(keyRef.current); setBaselineJson(JSON.stringify(savedForm)); setLastAutosave(null); }, []);
  /** The editor's starting point changed without the merchant editing (e.g. a template was picked): nothing to keep yet. */
  const rebase = useCallback((startForm) => { setBaselineJson(JSON.stringify(startForm)); }, []);
  /** The merchant threw the current changes away (e.g. the save bar's Discard): remove the draft and don't write it back. */
  const dropChanges = useCallback(() => { droppedRef.current = latestRef.current?.formJson ?? null; removeLocalDraft(keyRef.current); setPendingDraft(null); setLastAutosave(null); }, []);
  /** Drop another key's draft (e.g. the `new` draft after the first save). */
  const clearKey = useCallback((otherKey) => removeLocalDraft(otherKey), []);

  // checked: the look for a stored draft has run (pendingDraft is final for this key).
  return { dirty, checked, pendingDraft, lastAutosave, discardDraft, takeDraft, markSaved, rebase, dropChanges, clearKey };
}
