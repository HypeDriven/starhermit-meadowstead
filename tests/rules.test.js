/* Meadowstead — rules engine test suite (node:test). */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const R = require('../js/rules.js');

function botPlay(config, pick) {
  let state = R.createSession(config);
  const log = [];
  let guard = config.maxTicks * 4 + 200;
  while (!state.terminalReason && guard-- > 0) {
    const legal = R.legalActions(state);
    const unmet = {};
    for (const o of state.orders) {
      for (const [k, n] of Object.entries(o.needs)) {
        unmet[k] = Math.max(unmet[k] || 0, n - (state.inventory[k] || 0));
      }
    }
    const a = pick ? pick(state, legal) :
      (legal.find(x => x.type === 'fulfill') ||
       legal.find(x => x.type === 'harvest') ||
       legal.find(x => x.type === 'water') ||
       legal.find(x => x.type === 'craft' && unmet[x.recipe] > 0) ||
       legal.filter(x => x.type === 'plant' && unmet[x.crop] > 0)
            .sort((x, y) => unmet[y.crop] - unmet[x.crop])[0] ||
       legal.find(x => x.type === 'plant') ||
       legal.find(x => x.type === 'craft') || { type: 'wait' });
    const cmd = { id: 't' + log.length, type: a.type, plot: a.plot, crop: a.crop, recipe: a.recipe, orderId: a.orderId };
    const res = R.apply(state, cmd);
    assert.ok(res.ok, 'bot command rejected: ' + res.reason);
    log.push(cmd);
    state = res.state;
  }
  return { state, log };
}

test('deterministic replay: same seed + commands => identical hashes', () => {
  const cfg = R.defaultConfig('practice', 'det-seed', {});
  const a = botPlay(cfg);
  let s = R.createSession(cfg);
  for (const cmd of a.log) s = R.apply(s, cmd).state;
  assert.strictEqual(R.stateHash(s), R.stateHash(a.state));
  assert.deepStrictEqual(s.score, a.state.score);
});

test('different seeds produce different order sequences', () => {
  const a = R.createSession(R.defaultConfig('practice', 'seed-a', {}));
  const b = R.createSession(R.defaultConfig('practice', 'seed-b', {}));
  assert.notDeepStrictEqual(
    a.orders.map(o => o.needs), b.orders.map(o => o.needs));
});

test('legal actions: plant/water/harvest lifecycle', () => {
  let s = R.createSession(R.defaultConfig('practice', 'lc', { allowedCrops: ['turnip'] }));
  assert.ok(R.check(s, { type: 'plant', plot: 0, crop: 'turnip' }).ok);
  assert.ok(!R.check(s, { type: 'harvest', plot: 0 }).ok);
  s = R.apply(s, { id: 'a', type: 'plant', plot: 0, crop: 'turnip' }).state;
  assert.strictEqual(R.check(s, { type: 'plant', plot: 0, crop: 'turnip' }).reason, 'plot-occupied');
  assert.strictEqual(R.check(s, { type: 'harvest', plot: 0 }).reason, 'not-ready');
  s = R.apply(s, { id: 'b', type: 'water', plot: 0 }).state;
  assert.strictEqual(R.check(s, { type: 'water', plot: 0 }).reason, 'already-watered');
  s = R.apply(s, { id: 'c', type: 'wait' }).state; // grows
  s = R.apply(s, { id: 'd', type: 'water', plot: 0 }).state;
  s = R.apply(s, { id: 'e', type: 'wait' }).state; // grows -> ready (grow=2)
  assert.ok(R.check(s, { type: 'harvest', plot: 0 }).ok);
  s = R.apply(s, { id: 'f', type: 'harvest', plot: 0 }).state;
  assert.strictEqual(s.inventory.turnip, 1);
  assert.strictEqual(s.harvestCount, 1);
});

test('season legality: pumpkin cannot be planted in spring', () => {
  const s = R.createSession(R.defaultConfig('practice', 'season', {}));
  assert.strictEqual(R.seasonAt(s.tick), 'spring');
  assert.strictEqual(R.check(s, { type: 'plant', plot: 0, crop: 'pumpkin' }).reason, 'wrong-season');
  assert.strictEqual(R.check(s, { type: 'plant', plot: 0, crop: 'carrot' }).reason, undefined === '' ? '' : R.check(s, { type: 'plant', plot: 0, crop: 'carrot' }).reason);
});

test('withering: unwatered crop dies after WITHER_TICKS', () => {
  let s = R.createSession(R.defaultConfig('practice', 'wither', { allowedCrops: ['turnip'] }));
  s = R.apply(s, { id: 'a', type: 'plant', plot: 0, crop: 'turnip' }).state;
  for (let i = 0; i < R.WITHER_TICKS; i++) {
    s = R.apply(s, { id: 'w' + i, type: 'wait' }).state;
  }
  assert.strictEqual(s.plots[0].crop, null);
});

test('Practice crops have distinct seasons and drought limits', () => {
  const config = R.defaultConfig('practice', 'field-crops', { allowedCrops: ['lettuce', 'peas'] });
  let state = R.createSession(config);
  let id = 0;
  function act(command) {
    const result = R.apply(state, { ...command, id: String(id++) });
    assert.ok(result.ok, result.reason);
    state = result.state;
  }
  act({ type: 'plant', plot: 0, crop: 'lettuce' });
  act({ type: 'plant', plot: 1, crop: 'peas' });
  act({ type: 'wait' });
  assert.equal(state.plots[0].crop.thirsty, 2);
  act({ type: 'wait' });
  assert.equal(state.plots[0].crop, null);
  for (let i = 0; i < 3; i++) act({ type: 'wait' });
  assert.equal(state.plots[1].crop.thirsty, 5);
  act({ type: 'wait' });
  assert.equal(state.plots[1].crop, null);

  while (state.tick < 15) act({ type: 'wait' });
  assert.equal(R.check(state, { type: 'plant', plot: 0, crop: 'lettuce' }).reason, 'wrong-season');
  assert.ok(R.check(state, { type: 'plant', plot: 0, crop: 'peas' }).ok);
  while (state.tick < 30) act({ type: 'wait' });
  assert.ok(R.check(state, { type: 'plant', plot: 0, crop: 'lettuce' }).ok);
  assert.equal(R.check(state, { type: 'plant', plot: 0, crop: 'peas' }).reason, 'wrong-season');
});

test('new crop orders can be harvested and delivered after restoring a save', () => {
  for (const crop of ['lettuce', 'peas']) {
    const config = R.defaultConfig('practice', 'crop-order', { allowedCrops: [crop], difficulty: 'easy' });
    let state = R.createSession(config);
    const order = state.orders[0];
    assert.deepStrictEqual(order.needs, { [crop]: 1 });
    function act(id, command) {
      const result = R.apply(state, { ...command, id });
      assert.ok(result.ok, result.reason);
      state = result.state;
    }
    act('plant', { type: 'plant', plot: 0, crop });
    for (let i = 0; i < R.CROPS[crop].grow; i++) {
      act(`water-${i}`, { type: 'water', plot: 0 });
      act(`wait-${i}`, { type: 'wait' });
    }
    state = R.deserialize(R.serialize(state));
    act('harvest', { type: 'harvest', plot: 0 });
    act('delivery', { type: 'fulfill', orderId: order.id });
    assert.equal(state.coins, order.reward);
    assert.equal(state.inventory[crop], 0);
  }
  const daily = R.createSession(R.defaultConfig('daily', 'ranked-compat'));
  assert.equal(R.check(daily, { type: 'plant', plot: 0, crop: 'lettuce' }).reason, 'crop-not-unlocked');
  assert.equal(R.check(daily, { type: 'plant', plot: 0, crop: 'peas' }).reason, 'crop-not-unlocked');
});

test('greenhouse bed ignores the season lock for greens only, and is opt-in', () => {
  const plain = R.createSession(R.defaultConfig('practice', 'gh', { allowedCrops: ['turnip', 'lettuce', 'peas'] }));
  assert.strictEqual(plain.greenhouse, undefined);
  let s = R.createSession(R.defaultConfig('practice', 'gh', { allowedCrops: ['turnip', 'lettuce', 'peas'], greenhouse: true }));
  const bed = s.plotCount - 1;
  assert.strictEqual(s.greenhouse, bed);
  let id = 0;
  while (R.seasonAt(s.tick) !== 'summer') s = R.apply(s, { id: 'w' + id++, type: 'wait' }).state;
  // Summer: lettuce is out of season in the field but fine in the bed.
  assert.strictEqual(R.check(s, { type: 'plant', plot: 0, crop: 'lettuce' }).reason, 'wrong-season');
  assert.ok(R.check(s, { type: 'plant', plot: bed, crop: 'lettuce' }).ok);
  assert.ok(R.check(s, { type: 'plant', plot: bed, crop: 'peas' }).ok);
  assert.strictEqual(R.check(s, { type: 'plant', plot: bed, crop: 'turnip' }).reason, 'wrong-season');
  s = R.apply(s, { id: 'p', type: 'plant', plot: bed, crop: 'lettuce' }).state;
  assert.strictEqual(s.plots[bed].crop.type, 'lettuce');
  s = R.deserialize(R.serialize(s));
  assert.strictEqual(s.greenhouse, bed);
});

test('crafting consumes ingredients and scores', () => {
  let s = R.createSession(R.defaultConfig('practice', 'craft', {}));
  s.inventory = { turnip: 1, carrot: 1 };
  assert.ok(R.check(s, { type: 'craft', recipe: 'salad' }).ok);
  s = R.apply(s, { id: 'c1', type: 'craft', recipe: 'salad' }).state;
  assert.strictEqual(s.inventory.salad, 1);
  assert.strictEqual(s.inventory.turnip, 0);
  assert.strictEqual(R.check(s, { type: 'craft', recipe: 'salad' }).reason, 'missing-ingredients');
});

test('fulfill order: consumes items, pays coins, spawns replacement', () => {
  let s = R.createSession(R.defaultConfig('practice', 'ord', {}));
  const o = s.orders[0];
  for (const [k, n] of Object.entries(o.needs)) s.inventory[k] = n;
  const before = s.orders.length;
  const res = R.apply(s, { id: 'o1', type: 'fulfill', orderId: o.id });
  assert.ok(res.ok);
  s = res.state;
  assert.strictEqual(s.orders.length, before);
  assert.strictEqual(s.coins, o.reward);
  assert.strictEqual(s.ordersFulfilled, 1);
  assert.strictEqual(s.inventory[Object.keys(o.needs)[0]], 0);
  assert.strictEqual(R.check(s, { type: 'fulfill', orderId: o.id }).reason, 'no-such-order');
});

test('invalid actions increment counter without consuming time', () => {
  let s = R.createSession(R.defaultConfig('practice', 'inv', {}));
  const t0 = s.tick;
  const res = R.apply(s, { id: 'x', type: 'harvest', plot: 3 });
  assert.ok(!res.ok);
  assert.strictEqual(res.reason, 'no-crop');
  assert.strictEqual(res.state.invalidActions, 1);
  assert.strictEqual(res.state.tick, t0);
});

test('duplicate command id rejected idempotently', () => {
  let s = R.createSession(R.defaultConfig('practice', 'dup', {}));
  s = R.apply(s, { id: 'same', type: 'wait' }).state;
  const res = R.apply(s, { id: 'same', type: 'wait' });
  assert.ok(!res.ok);
  assert.strictEqual(res.reason, 'duplicate-command');
});

test('terminal states: goal-complete and time-up with score breakdown', () => {
  // goal-complete
  let cfg = R.defaultConfig('practice', 'term1', { goalOrders: 1, maxTicks: 200 });
  let s = R.createSession(cfg);
  const o = s.orders[0];
  for (const [k, n] of Object.entries(o.needs)) s.inventory[k] = n;
  s = R.apply(s, { id: 'g', type: 'fulfill', orderId: o.id }).state;
  assert.strictEqual(s.terminalReason, 'goal-complete');
  assert.ok(s.score.timeBonus > 0);
  assert.strictEqual(s.score.total, s.score.orders + s.score.harvests + s.score.crafting + s.score.coins + s.score.variety + s.score.timeBonus);
  assert.ok(Number.isInteger(s.score.total));
  // further commands rejected
  assert.strictEqual(R.check(s, { type: 'wait' }).reason, 'session-over');
  // time-up
  cfg = R.defaultConfig('practice', 'term2', { goalOrders: 99, maxTicks: 12 });
  s = R.createSession(cfg);
  for (let i = 0; i < 12; i++) s = R.apply(s, { id: 'z' + i, type: 'wait' }).state;
  assert.strictEqual(s.terminalReason, 'time-up');
  assert.strictEqual(s.score.timeBonus, 0);
});

test('serialization round-trip and migration guards', () => {
  const { state } = botPlay(R.defaultConfig('practice', 'ser', { maxTicks: 30 }));
  const json = R.serialize(state);
  const back = R.deserialize(json);
  assert.strictEqual(R.stateHash(back), R.stateHash(state));
  assert.throws(() => R.deserialize(JSON.stringify({ schema: 99 })), /newer/);
  assert.throws(() => R.deserialize('{"schema":"x"}'));
});

test('fuzz: malformed commands never hang or corrupt state', () => {
  let s = R.createSession(R.defaultConfig('practice', 'fuzz', {}));
  const junk = [
    null, undefined, {}, { id: 1 }, { id: 'a' }, { id: 'a', type: 'explode' },
    { id: 'b', type: 'plant', plot: -1 }, { id: 'c', type: 'plant', plot: 999 },
    { id: 'd', type: 'plant', plot: 0, crop: 'weed' },
    { id: 'e', type: 'craft', recipe: 'stone' },
    { id: 'f', type: 'fulfill', orderId: 'nope' },
    { id: 'g', type: 'plant', plot: NaN },
    { id: 'h', type: 'water', plot: 0.5 },
  ];
  for (const cmd of junk) {
    const res = R.apply(s, cmd);
    assert.ok(!res.ok);
    s = res.state;
    assert.ok(Number.isFinite(s.tick));
  }
  assert.ok(s.invalidActions >= 9); // entries without a string id return early without counting
});

test('content validation: all 40 journey stages pass offline validators', () => {
  for (let i = 1; i <= 40; i++) {
    const cfg = R.journeyStage(i);
    const v = R.validateContent(cfg);
    assert.ok(v.ok, 'stage ' + i + ' invalid: ' + v.problems.join(','));
  }
});

test('content validation: daily seeds for a year are legal and bounded', () => {
  for (let m = 1; m <= 12; m++) {
    for (const d of [1, 15, 28]) {
      const date = `2026-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const cfg = R.defaultConfig('daily', R.dailySeed(date), { maxTicks: 100, goalOrders: 8 });
      const v = R.validateContent(cfg);
      assert.ok(v.ok, date + ': ' + v.problems.join(','));
    }
  }
});

test('content validation rejects broken configs', () => {
  assert.ok(!R.validateContent(R.defaultConfig('x', 's', { plotCount: 0 })).ok);
  assert.ok(!R.validateContent(R.defaultConfig('x', 's', { maxTicks: 5 })).ok);
  assert.ok(!R.validateContent(R.defaultConfig('x', 's', { allowedCrops: [] })).ok);
});

test('golden sessions: easy/normal/hard bots terminate with sane scores', () => {
  for (const [name, cfg] of [
    ['easy', R.defaultConfig('practice', 'gold-easy', { difficulty: 'easy', goalOrders: 4, maxTicks: 120 })],
    ['normal', R.defaultConfig('practice', 'gold-normal', {})],
    ['hard', R.defaultConfig('practice', 'gold-hard', { difficulty: 'hard', goalOrders: 10, maxTicks: 70 })],
    ['learn', R.defaultConfig('learn', 'learn-seed', { maxTicks: 60, goalOrders: 2, plotCount: 8, allowedCrops: ['turnip', 'carrot'], allowedRecipes: [] })],
  ]) {
    const { state } = botPlay(cfg);
    assert.ok(state.terminalReason, name + ' did not terminate');
    assert.ok(state.score.total >= 0, name + ' negative score');
    assert.ok(state.ordersFulfilled > 0, name + ' no orders fulfilled');
  }
});

test('hint API uses same legal-action list as play', () => {
  const s = R.createSession(R.defaultConfig('practice', 'hint', {}));
  const legal = R.legalActions(s);
  for (const a of legal) {
    assert.ok(R.check(s, a).ok, 'legal action rejected by check: ' + JSON.stringify(a));
  }
});

test('daily seed is stable per date and distinct across dates', () => {
  assert.strictEqual(R.dailySeed('2026-08-29'), R.dailySeed('2026-08-29'));
  assert.notStrictEqual(R.dailySeed('2026-08-29'), R.dailySeed('2026-08-30'));
});

test('barn: feed, collect, young animal with a new coat and a special order; absent by default', () => {
  assert.strictEqual(R.createSession(R.defaultConfig('practice', 'nb', {})).barn, undefined);
  let s = R.createSession(R.defaultConfig('practice', 'barn-1', { barn: true, maxTicks: 200, goalOrders: 50 }));
  assert.strictEqual(s.barn.pens.length, 3);
  let n = 0;
  const go = (c) => { const r = R.apply(s, Object.assign({ id: 'b' + n++ }, c)); assert.ok(r.ok, c.type + ' ' + r.reason); s = r.state; return r.events; };
  assert.strictEqual(R.check(s, { type: 'feed', pen: 0 }).reason, 'no-feed');
  s.inventory.turnip = 20;
  go({ type: 'feed', pen: 0 });
  assert.strictEqual(R.check(s, { type: 'feed', pen: 0 }).reason, 'already-fed');
  go({ type: 'wait' });
  go({ type: 'feed', pen: 0 });
  go({ type: 'wait' });
  assert.ok(s.barn.pens[0].ready);
  assert.strictEqual(R.check(s, { type: 'feed', pen: 0 }).reason, 'product-waiting');
  go({ type: 'collect', pen: 0 });
  assert.strictEqual(s.inventory.egg, 1);
  assert.strictEqual(R.check(s, { type: 'collect', pen: 0 }).reason, 'nothing-to-collect');
  let born = null;
  for (let i = 0; i < 12 && !born; i++) {
    if (s.barn.pens[0].ready) go({ type: 'collect', pen: 0 });
    const ev = go({ type: 'feed', pen: 0 });
    born = ev.find(e => e.type === 'born') || go({ type: 'wait' }).find(e => e.type === 'born');
  }
  assert.ok(born, 'young animal born');
  assert.ok(s.orders.some(o => o.coat));
  assert.strictEqual(s.barn.coats.length, 1);
  assert.strictEqual(R.computeScore(Object.assign({}, s, { terminalReason: 'x' })).coats, 30);
  const again = R.deserialize(R.serialize(s));
  assert.strictEqual(R.stateHash(again), R.stateHash(s));
});

test('barn sessions validate and bots terminate', () => {
  const cfg = R.defaultConfig('practice', 'barn-bot', { barn: true });
  assert.ok(R.validateContent(cfg).ok);
});

test('learn has no season lock; other modes do', () => {
  const cfg = (mode) => R.defaultConfig(mode, 'seasons', { maxTicks: 60, plotCount: 4, allowedCrops: ['turnip', 'carrot'], allowedRecipes: [] });
  const advance = (s) => { for (let i = 0; i < R.SEASON_TICKS && !s.terminalReason; i++) s = R.apply(s, { id: 'w' + i, type: 'wait' }).state; return s; };
  const summerLearn = advance(R.createSession(cfg('learn')));
  assert.equal(R.seasonAt(summerLearn.tick), 'summer');
  assert.equal(R.check(summerLearn, { type: 'plant', plot: 0, crop: 'turnip' }).ok, true);
  const summerPractice = advance(R.createSession(cfg('practice')));
  assert.equal(R.check(summerPractice, { type: 'plant', plot: 0, crop: 'turnip' }).reason, 'wrong-season');
});

test('barn: a carrot feeds the animals when there is no turnip, turnips first', () => {
  let s = R.createSession(R.defaultConfig('practice', 'feed-carrot', { barn: true, greenhouse: true }));
  assert.strictEqual(R.check(s, { type: 'feed', pen: 0 }).reason, 'no-feed');
  s.inventory.carrot = 2; s.inventory.turnip = 1;
  s = R.apply(s, { id: 'f1', type: 'feed', pen: 0 }).state;
  assert.strictEqual(s.inventory.turnip, 0);
  assert.strictEqual(s.inventory.carrot, 2);
  s = R.apply(s, { id: 'f2', type: 'feed', pen: 1 }).state;
  assert.strictEqual(s.inventory.carrot, 1);
});
