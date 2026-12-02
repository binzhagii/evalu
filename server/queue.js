// Changes run one at a time, so two requests never edit the data at the same moment.
// Shared by the API (server/api.js) and sign-in (server/auth.js).
let queue = Promise.resolve();
export const oneAtATime = (fn) => { const p = queue.then(fn); queue = p.catch(() => {}); return p; };
