type Facts = Record<string, unknown>;

function display(value: unknown): string {
  return typeof value === "object" && value !== null ? JSON.stringify(value) : String(value ?? "");
}

export function reconcileFacts(previous: Facts, baseline: Facts | undefined, incoming: Facts) {
  const facts = { ...previous, ...incoming };
  const changes = [];
  for (const [field, value] of Object.entries(previous)) {
    const before = display(value);
    const after = display(incoming[field]);
    if (before === after) continue;
    const retained = !baseline || !Object.prototype.hasOwnProperty.call(baseline, field)
      || before !== display(baseline[field]) || !after.trim();
    if (retained) facts[field] = value;
    changes.push({field, before, after, retained});
  }
  return { facts, changes };
}
