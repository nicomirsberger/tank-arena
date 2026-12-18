/** 18 diskrete Aktionen = Drehen (3) x Fahren (3) x Feuern (2). Index = turn*6 + move*2 + fire. */
const C = require('../constants');

const ACTION_COUNT = 18;

function actionToBits(i) {
  const fire = i % 2;
  const move = Math.floor(i / 2) % 3;
  const turn = Math.floor(i / 6);
  let bits = 0;
  if (turn === 1) bits |= C.KEY_LEFT;
  else if (turn === 2) bits |= C.KEY_RIGHT;
  if (move === 1) bits |= C.KEY_UP;
  else if (move === 2) bits |= C.KEY_DOWN;
  if (fire) bits |= C.KEY_FIRE;
  return bits;
}

function bitsToAction(bits) {
  const l = (bits & C.KEY_LEFT) !== 0;
  const r = (bits & C.KEY_RIGHT) !== 0;
  const u = (bits & C.KEY_UP) !== 0;
  const d = (bits & C.KEY_DOWN) !== 0;
  const turn = l === r ? 0 : l ? 1 : 2;
  const move = u === d ? 0 : u ? 1 : 2;
  const fire = (bits & C.KEY_FIRE) !== 0 ? 1 : 0;
  return turn * 6 + move * 2 + fire;
}

module.exports = { ACTION_COUNT, actionToBits, bitsToAction };
