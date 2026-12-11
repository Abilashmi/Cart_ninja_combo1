// Fakes for the builder loader's server modules: Shopify calls wait 600 ms, the rest 200 ms; every call is logged.
const g = globalThis;
g.__calls = [];
const slow = (name, value) => async (...args) => {
  const start = Date.now() - g.__t0;
  await new Promise((r) => setTimeout(r, name === 'graphql' ? 600 : 200)); // Shopify loads are the slow part
  g.__calls.push({ name, start, end: Date.now() - g.__t0, args });
  if (g.__fail === name) throw new Error('boom ' + name);
  return typeof value === 'function' ? value(...args) : value;
};
const json = (data) => ({ json: async () => ({ data }) });
export const authenticate = { admin: async () => ({ session: { shop: 'demo.myshopify.com' }, admin: { graphql: slow('graphql', (q) => {
  if (/InitialCollections/.test(q)) return json({ collections: { nodes: [{ id: 'gid://shopify/Collection/1', title: 'Rice', handle: 'rice', productsCount: { count: 3 }, image: null }] } });
  if (/products\(first: 60\)/.test(q)) return json({ products: { nodes: [] } });
  return json({ discountNodes: { edges: [] } });
}) } }) };
export const getCodSettings = slow('cod', { enabled: true, surfaces: { combo: true }, comboPlacement: 'above', codFee: 0, buttons: {} });
export const getDb = slow('php', () => ({ templates: g.__phpTemplates || [], discounts: [] }));
export const sendToPhp = async () => ({});
export const checkComboPlanGate = slow('gate', () => g.__gate || null);
export const getComboWeightDiscountStatus = slow('weight', { state: 'active', verified: true, message: 'ok' });
export const isShiprocketEnabled = slow('shiprocket', true);
export default { $queryRawUnsafe: slow('sqlite', () => g.__sqliteRows || []) };
