// Average each evaluator group's mean equally to produce one overall score.
import { andList, num } from './util.js';

export default {
  id: 'AVERAGE',
  version: 1,
  label: 'Average group means into one overall score',
  help: "Each evaluator group's mean counts equally toward one overall score. This differs from reporting each group's result separately.",
  usesWeights: false,
  equalShares: true,
  missingRules: ['REWEIGHT', 'INVALIDATE', 'ZERO', 'SUBSTITUTE_MEAN'],
  compute(items) {
    const parts = items.map((x) => ({ group: x.group, share: 1 / items.length, contribution: x.value / items.length }));
    return {
      raw: items.reduce((a, x) => a + x.value, 0) / items.length,
      parts,
      how: `(${items.map((x) => num(x.value)).join(' + ')}) ÷ ${items.length}`,
    };
  },
  words: (comps, n) => `Final rating = the average of ${andList(comps.map((c) => n(c.group))) || '…'}`,
  symbols: (comps) => `F = (${comps.map((c) => c.group).join(' + ') || '…'}) / ${comps.length || 'n'}`,
};
