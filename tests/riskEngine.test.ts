import test from 'node:test';
import assert from 'node:assert/strict';

import { createSeedDataset } from '../src/data/seedData.ts';
import { runMonteCarloSimulation } from '../src/utils/riskEngine.ts';

test('Monte Carlo simulation is reproducible for the same orders, run count, and seed', () => {
  const orders = createSeedDataset().orders;
  const first = runMonteCarloSimulation(orders, 500, 123456);
  const second = runMonteCarloSimulation(orders, 500, 123456);

  assert.equal(first.runs, second.runs);
  assert.equal(first.totalNetCollectedKHR, second.totalNetCollectedKHR);
  assert.equal(first.probabilityOfProfitPct, second.probabilityOfProfitPct);
  assert.equal(first.meanProfitKHR, second.meanProfitKHR);
  assert.equal(first.p10ProfitKHR, second.p10ProfitKHR);
  assert.equal(first.p50ProfitKHR, second.p50ProfitKHR);
  assert.equal(first.p90ProfitKHR, second.p90ProfitKHR);
  assert.equal(first.worstSimulatedProfitKHR, second.worstSimulatedProfitKHR);
  assert.equal(first.bestSimulatedProfitKHR, second.bestSimulatedProfitKHR);
  assert.deepEqual(first.buckets, second.buckets);
});

test('Monte Carlo simulation uses a deterministic default seed', () => {
  const orders = createSeedDataset().orders;
  const first = runMonteCarloSimulation(orders, 250);
  const second = runMonteCarloSimulation(orders, 250);

  assert.deepEqual(
    { ...first, executedMs: 0 },
    { ...second, executedMs: 0 }
  );
});
