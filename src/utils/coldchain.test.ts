import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildChatProtocolEnvelope,
  evaluateColdChainRoute,
  formatHours,
  parseColdChainMessage,
} from './coldchain';
import { deriveAgentIdentity } from './agentverse';

test('formats hours and minutes cleanly', () => {
  assert.equal(formatHours(11.5), '11h 30m');
  assert.equal(formatHours(0.5), '30m');
  assert.equal(formatHours(4), '4h');
  assert.equal(formatHours(-1.5), '-1h 30m');
});

test('keeps primary vessel when port delay is low and thermal margin is safe', () => {
  const plan = evaluateColdChainRoute({
    cargoId: 'biologics',
    corridorId: 'rtm-ham',
    portDelayHours: 1.5,
    thermalHoldHours: 20,
  });

  assert.equal(plan.valid, true);
  assert.equal(plan.recommendedAction, 'stay_primary');
  assert.ok(plan.primary);
  assert.equal(plan.primary.viability, 'safe');
  assert.ok(plan.backup);
});

test('automatically recommends backup reroute when port delay threatens thermal margin', () => {
  const plan = evaluateColdChainRoute({
    cargoId: 'biologics',
    corridorId: 'rtm-ham',
    portDelayHours: 8,
    thermalHoldHours: 18,
  });

  assert.equal(plan.valid, true);
  assert.equal(plan.recommendedAction, 'reroute_backup');
  assert.ok(plan.primary);
  assert.equal(plan.primary.viability, 'breach');
  assert.ok(plan.backup);
  assert.equal(plan.backup.viability, 'safe');
});

test('triggers emergency containment when thermal hold is too short for any transit', () => {
  const plan = evaluateColdChainRoute({
    cargoId: 'seafood',
    corridorId: 'pus-osa',
    portDelayHours: 12,
    thermalHoldHours: 4,
  });

  assert.equal(plan.valid, true);
  assert.equal(plan.recommendedAction, 'emergency_containment');
  assert.match(plan.containmentAdvice ?? '', /shore-power/i);
});

test('validates invalid port delay and thermal hold inputs', () => {
  const negDelay = evaluateColdChainRoute({
    cargoId: 'biologics',
    corridorId: 'rtm-ham',
    portDelayHours: -3,
    thermalHoldHours: 18,
  });
  assert.equal(negDelay.valid, false);
  assert.ok(negDelay.error);

  const badHold = evaluateColdChainRoute({
    cargoId: 'biologics',
    corridorId: 'rtm-ham',
    portDelayHours: 2,
    thermalHoldHours: 1,
  });
  assert.equal(badHold.valid, false);
  assert.ok(badHold.error);
});

test('parses natural-language ASI:One chat prompts into corridor queries', () => {
  const parsed = parseColdChainMessage(
    'Check salmon shipment Antwerp to Felixstowe with 8.5h delay and 15h hold remaining'
  );
  assert.deepEqual(parsed, {
    cargoId: 'seafood',
    corridorId: 'anr-fxt',
    portDelayHours: 8.5,
    thermalHoldHours: 15,
  });

  const fallback = parseColdChainMessage('Check Rotterdam vaccine route');
  assert.equal(fallback.cargoId, 'biologics');
  assert.equal(fallback.corridorId, 'rtm-ham');
  assert.equal(fallback.portDelayHours, 2);
  assert.equal(fallback.thermalHoldHours, 20);
});

test('builds Fetch.ai Chat Protocol acknowledgement and reply envelope', () => {
  const env = buildChatProtocolEnvelope(
    'msg-in-1',
    'Divert to Reefer Rail Express 14.',
    'msg-out-1',
    '2026-12-12T00:00:00.000Z'
  );
  assert.equal(env.acknowledgement.acknowledged_msg_id, 'msg-in-1');
  assert.equal(env.message.msg_id, 'msg-out-1');
  assert.deepEqual(env.message.content, [
    { type: 'text', text: 'Divert to Reefer Rail Express 14.' },
  ]);
});

test('derives deterministic Fetch.ai agent1q address and sig1 signature from seed', () => {
  const idA = deriveAgentIdentity('test-cold-chain-seed-phrase');
  const idB = deriveAgentIdentity('test-cold-chain-seed-phrase');
  assert.equal(idA.address, idB.address);
  assert.equal(idA.address.length, 65);
  assert.ok(idA.address.startsWith('agent1q'));
  const sig = idA.sign(Buffer.from('challenge-123', 'utf8'));
  assert.ok(sig.startsWith('sig1'));
});

