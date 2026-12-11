import useLocalDraft, { localDraftKey } from '../shared/useLocalDraft';

/**
 * Local (browser) draft persistence for the Pack builder: see shared/useLocalDraft.js.
 * Scoped per shop AND per Pack (`new` or the Pack id); a draft older than the saved
 * Pack is dropped, a found draft is only offered (Restore / Discard).
 */

const PREFIX = 'brix-packs-draft';

export function draftKey(shop, packId) {
  return localDraftKey(PREFIX, shop, packId);
}

/**
 * @param {string} key                Result of draftKey()
 * @param {object} form               Current builder form state (JSON-serialisable)
 * @param {object} initial            Server/default form the builder started from
 * @param {number|null} serverUpdatedAt  ms timestamp of the saved Pack (edit mode) — older drafts are ignored
 */
export default function usePackDraft(key, form, initial, serverUpdatedAt = null) {
  return useLocalDraft(key, form, initial, serverUpdatedAt);
}
