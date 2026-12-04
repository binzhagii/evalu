// Each evaluator group's mean is reported independently; groups are never combined.
export default {
  id: 'SEPARATE_AVERAGES',
  version: 1,
  label: 'Average each evaluator group separately',
  help: 'Each evaluator group gets its own result. No overall score is calculated.',
  usesWeights: false,
  separateGroups: true,
  missingRules: [],
  compute() {
    return { raw: null, error: 'Separate evaluator-group averages do not produce an overall score.' };
  },
  words: (components, name) => `Separate average results for ${components.map((c) => name(c.group)).join(', ') || 'each evaluator group'}; no overall score`,
  symbols: (components) => `Separate means: ${components.map((c) => c.group).join(', ') || 'each evaluator group'}`,
};
