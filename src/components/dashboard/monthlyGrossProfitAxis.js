const scaleStep = (span) => {
  const target = span / 4;
  const unit = 10 ** Math.floor(Math.log10(target));
  const multiplier = [1, 2, 2.5, 5, 10].find((value) => value * unit >= target);
  return multiplier * unit;
};

export function monthlyGrossProfitAxis(rows, showPriorYear) {
  let min = 0;
  let max = 0;

  for (const row of rows) {
    const totals = showPriorYear ? [row.currentGrossProfit, row.priorGrossProfit] : [row.currentGrossProfit];
    for (const total of totals) {
      if (!Number.isFinite(total)) continue;
      min = Math.min(min, total);
      max = Math.max(max, total);
    }
  }

  if (min === 0 && max === 0) return { domain: [0, 1], ticks: [0, 1] };

  const step = scaleStep(max - min);
  const upper = Math.max(max, Math.ceil(max / step) * step);
  const ticks = [min];
  // Keep the exact minimum and skip a nearby rounded tick if its label would crowd the minimum.
  const first = Math.ceil((min + step * 0.4) / step);
  for (let index = first; index * step < upper; index += 1) {
    ticks.push(Number((index * step).toPrecision(12)));
  }
  ticks.push(upper);
  return { domain: [min, upper], ticks };
}
