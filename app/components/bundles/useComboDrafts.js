import { useCallback, useEffect, useState } from 'react';
import { listLocalDrafts, removeLocalDraft } from '../shared/useLocalDraft';

// The combo builder's browser drafts (app.bundles.customize.jsx, useLocalDraft):
// localStorage `brix-combo-draft:<shop>:<template id | new>` = { savedAt, form: { config, title } }.
export const COMBO_DRAFT_PREFIX = 'brix-combo-draft';

// Box templates on the picker: the layout a new combo's draft was started on → its card.
export const BOX_TEMPLATE_CARDS = {
  layout7: { block: 'combo_quantity_box', name: 'Quantity Box' },
  layout5: { block: 'combo_weight_box', name: 'Weight Box' },
  layout6: { block: 'combo_quick_shop', name: 'Value Box' },
};

/** Where "Continue editing" goes: the builder, which restores the draft (`draft=restore`). */
export function comboDraftLink(draft) {
  if (draft.id !== 'new') return `/app/bundles/customize?templateId=${encodeURIComponent(draft.id)}&draft=restore`;
  const card = BOX_TEMPLATE_CARDS[draft.form?.config?.layout];
  return card ? `/app/bundles/customize?layout=${card.block}&draft=restore` : '/app/bundles/customize?mode=template-picker';
}

/**
 * This browser's combo drafts for the shop, newest first, each with its saved
 * template (null for a new combo). A draft of a template not in the list is
 * left out (never removed: the list is empty when the dashboard's query fails).
 */
export default function useComboDrafts(shop, templates) {
  const [drafts, setDrafts] = useState([]);
  const load = useCallback(() => {
    if (typeof window === 'undefined') return;
    const byId = new Map((templates || []).map((t) => [String(t.id), t]));
    const list = [];
    listLocalDrafts(COMBO_DRAFT_PREFIX, shop).forEach((d) => {
      if (d.id === 'new') { list.push({ ...d, template: null }); return; }
      const template = byId.get(String(d.id));
      if (template) list.push({ ...d, template });
    });
    setDrafts(list.sort((a, b) => b.savedAt - a.savedAt));
  }, [shop, templates]);
  useEffect(() => { load(); }, [load]);
  const discard = useCallback((key) => { removeLocalDraft(key); load(); }, [load]);
  return { drafts, discard };
}
