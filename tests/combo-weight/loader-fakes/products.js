const g = globalThis;
export const authenticate = { admin: async () => ({ admin: { graphql: async (q, { variables }) => {
  const start = Date.now() - g.__t0;
  g.__inFlight = (g.__inFlight || 0) + 1; g.__maxInFlight = Math.max(g.__maxInFlight || 0, g.__inFlight);
  await new Promise((r) => setTimeout(r, 500));
  g.__inFlight -= 1;
  (g.__calls = g.__calls || []).push({ h: variables.handle, start });
  if (variables.handle === 'broken') return { json: async () => ({ errors: [{ message: 'nope' }] }) };
  if (variables.handle === 'busy' && !g.__busyOnce) { g.__busyOnce = true; return { json: async () => ({ errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }], extensions: { cost: { requestedQueryCost: 10, throttleStatus: { currentlyAvailable: 0, restoreRate: 100 } } } }) }; }
  return { json: async () => ({ data: { collectionByHandle: { products: { edges: [{ node: { id: `gid://shopify/Product/${variables.handle.length}`, title: `${variables.handle} tee`, handle: `${variables.handle}-tee`, variants: { nodes: [] }, images: { nodes: [] }, tags: [] } }] } } } }) };
} } }) };
export const loadCollectionMembers = async () => ({});
