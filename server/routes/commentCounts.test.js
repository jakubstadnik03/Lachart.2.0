/**
 * Comment counts for a long history: the ids travel in the body, and the
 * route is not mistaken for a comment on a training called "counts".
 *
 *   node routes/commentCounts.test.js
 */
'use strict';
const assert = require('assert');
const path = require('path');

const stub = (rel, exports) => {
  const id = require.resolve(path.join(__dirname, rel));
  require.cache[id] = { id, filename: id, loaded: true, exports };
};
let asked = null;
stub('../middleware/verifyToken', (req, res, next) => { req.user = { userId: 'u' }; next(); });
stub('../models/TrainingComment', {
  aggregate: async ([{ $match }]) => { asked = $match.trainingId.$in; return [{ _id: 'a1', count: 2 }]; },
});

const router = require('./commentRoutes');

function call(method, { body = {}, query = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = { method, url: '/training/counts', headers: {}, body, query };
    const res = {
      code: 200,
      status(c) { this.code = c; return this; },
      json(data) { resolve({ code: this.code, data }); return this; },
    };
    router.handle(req, res, (err) => reject(err || new Error('no route answered')));
  });
}

(async () => {
  const ids = Array.from({ length: 1500 }, (_, i) => `a${i}`);
  let r = await call('POST', { body: { ids } });
  assert.deepStrictEqual(r, { code: 200, data: { a1: 2 } });
  assert.strictEqual(asked.length, 1500);

  r = await call('GET', { query: { ids: 'a1, a2,' } });
  assert.deepStrictEqual(r, { code: 200, data: { a1: 2 } });
  assert.deepStrictEqual(asked, ['a1', 'a2']);

  asked = null;
  r = await call('POST', { body: { ids: 'a1' } });
  assert.deepStrictEqual(r, { code: 200, data: {} });
  assert.strictEqual(asked, null);
  console.log('commentCounts: all passed');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
