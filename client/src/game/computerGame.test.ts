import {
  ACCEPTS_DRAW_AT,
  answer,
  answerDrawOffer,
  computerMove,
  computerToMove,
  fallbackMove,
  isOver,
  standingOffer,
  startGame,
  takeBack,
  takeBackPlies,
} from './computerGame';
import type { ComputerGame } from './computerGame';
import { SHORT_GAME } from './shortGame';
import type { MoveRecord } from '../types/messages';

const game = (over: Partial<ComputerGame> = {}): ComputerGame => ({
  id: 'abc',
  color: 'white',
  difficulty: 'medium',
  started: true,
  moves: [],
  ...over,
});

const records = (moves: readonly string[]): MoveRecord[] =>
  moves.map((m, i) => {
    const [from, to] = m.split('-');
    return { by: i % 2 ? 'black' : 'white', from, to };
  });

it('answers a rejoin with the game, and a look with both seats taken', () => {
  const g = game({ started: false });
  expect(answer(g, 'abc', { type: 'rejoin_game', gameId: 'abc', color: 'white' })).toEqual({
    game: g,
    replies: [{ type: 'game_state', color: 'white', started: false, moves: [] }],
  });
  expect(answer(g, 'abc', { type: 'look_game', gameId: 'abc' }).replies).toEqual([
    { type: 'game_info', gameId: 'abc', seats: ['white', 'black'] },
  ]);
  expect(answer(g, 'abc', { type: 'join_game', gameId: 'abc' }).replies[0]).toMatchObject({
    code: 'game_full',
  });
});

it('knows no game it does not hold', () => {
  for (const g of [null, game({ id: 'other' })]) {
    expect(answer(g, 'abc', { type: 'look_game', gameId: 'abc' }).replies).toEqual([
      { type: 'error', code: 'invalid_game', message: 'No such game' },
    ]);
  }
  expect(answer(null, 'abc', { type: 'move', from: 'Bc2', to: 'Cc2' }).replies[0]).toMatchObject({
    code: 'invalid_game',
  });
});

it('records the player’s legal move and echoes it', () => {
  const g = game();
  const result = answer(g, 'abc', { type: 'move', from: 'Bc2', to: 'Cc2' });
  expect(result.replies).toEqual([{ type: 'move_made', by: 'white', from: 'Bc2', to: 'Cc2' }]);
  expect(result.game!.moves).toEqual([{ by: 'white', from: 'Bc2', to: 'Cc2' }]);
  // The game it was given is left as it was
  expect(g.moves).toEqual([]);
});

it('refuses a move out of turn, before the start, illegal, or unreadable', () => {
  const move = { type: 'move', from: 'Bc2', to: 'Cc2' } as const;
  expect(answer(game({ started: false }), 'abc', move).replies[0]).toMatchObject({
    code: 'game_not_started',
  });
  expect(answer(game({ color: 'black' }), 'abc', move).replies[0]).toMatchObject({
    code: 'wrong_turn',
  });
  for (const bad of [
    { type: 'move', from: 'Bc2', to: 'Ec2' },
    { type: 'move', from: 'Dc4', to: 'Cc4' },
    { type: 'move', from: 'Zz9', to: 'Cc2' },
  ] as const) {
    const result = answer(game(), 'abc', bad);
    expect(result.replies[0]).toMatchObject({ code: 'invalid_move' });
    expect(result.game!.moves).toEqual([]);
  }
  expect(answer(game(), 'abc', { type: 'create_game' }).replies[0]).toMatchObject({
    code: 'invalid_message',
  });
});

it('keeps a promotion with the move, and refuses a pawn reaching its last square without one', () => {
  // White's pawn on Dd4 can take on Ed5, rank 5 of level E
  const g = game({
    moves: records(['Bd2-Bd3', 'Dc4-Cc4', 'Bd3-Cd3', 'Eb4-Cd4', 'Cd3-Dd4', 'Ec4-Dc3']),
  });
  const bare = answer(g, 'abc', { type: 'move', from: 'Dd4', to: 'Ed5' });
  expect(bare.replies[0]).toMatchObject({ code: 'invalid_move' });
  const promoted = answer(g, 'abc', { type: 'move', from: 'Dd4', to: 'Ed5', promotion: 'N' });
  expect(promoted.replies).toEqual([
    { type: 'move_made', by: 'white', from: 'Dd4', to: 'Ed5', promotion: 'N' },
  ]);
  // The computer's promotion is kept the same way (here it plays White)
  const vsBlack = game({ color: 'black', moves: g.moves });
  expect(computerMove(vsBlack, { from: 'Dd4', to: 'Ed5' }).replies).toEqual([]);
  expect(computerMove(vsBlack, { from: 'Dd4', to: 'Ed5', promotion: 'Q' }).replies).toEqual([
    { type: 'move_made', by: 'white', from: 'Dd4', to: 'Ed5', promotion: 'Q' },
  ]);
});

it('the computer sits down, then moves only on its turn and only legally', () => {
  // Playing White, it has the first move, but not before it sits down
  const opening = game({ color: 'black', started: false });
  expect(computerToMove(opening)).toBe(false);
  expect(computerToMove(startGame(opening).game)).toBe(true);
  const started = startGame(game({ started: false }));
  expect(started.replies).toEqual([{ type: 'game_start', color: 'white' }]);
  expect(startGame(started.game!).replies).toEqual([]);
  // White's move: not the computer's
  expect(computerToMove(started.game)).toBe(false);
  expect(computerMove(started.game!, { from: 'Dc4', to: 'Cc4' }).replies).toEqual([]);
  const after = answer(started.game, 'abc', { type: 'move', from: 'Bc2', to: 'Cc2' }).game!;
  expect(computerToMove(after)).toBe(true);
  // A stale or wrong answer changes nothing
  expect(computerMove(after, { from: 'Dc4', to: 'Ac4' }).replies).toEqual([]);
  const played = computerMove(after, { from: 'Dc4', to: 'Cc4' });
  expect(played.replies).toEqual([{ type: 'move_made', by: 'black', from: 'Dc4', to: 'Cc4' }]);
  expect(computerToMove(played.game)).toBe(false);
  expect(computerToMove(null)).toBe(false);
});

it('has a legal move ready should the computer’s search fail', () => {
  const g = game({ color: 'white', moves: records(['Bc2-Cc2']) });
  const move = fallbackMove(g);
  expect(move).not.toBeNull();
  expect(computerMove(g, move!).replies).toHaveLength(1);
  // Black’s first legal move here is a pawn taking on its last square, not
  // legal without the piece it becomes
  const promoting = game({
    moves: records(['Be2-Be3', 'Dd4-Dd3', 'Be3-Be4', 'Dd3-Cd3', 'Bb2-Bb3', 'Cd3-Bd2', 'Bb3-Bb4']),
  });
  const promotion = fallbackMove(promoting);
  expect(promotion).toEqual({ from: 'Bd2', to: 'Ad1', promotion: 'Q' });
  expect(computerMove(promoting, promotion!).replies).toHaveLength(1);
});

it('sees a game over: mate, or a record it cannot play', () => {
  const mated = game({ color: 'black', moves: records(SHORT_GAME) });
  expect(isOver(mated)).toBe(true);
  expect(computerToMove(mated)).toBe(false);
  expect(fallbackMove(mated)).toBeNull();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const broken = game({ moves: records(['Ca3-Cb3']) }); // no piece on Ca3
  expect(isOver(broken)).toBe(true);
  expect(computerToMove(broken)).toBe(false);
  expect(fallbackMove(broken)).toBeNull();
  expect(answer(broken, 'abc', { type: 'move', from: 'Dc4', to: 'Cc4' }).replies[0]).toMatchObject({
    code: 'wrong_turn',
  });
  // isOver replays the record on each call: the console hears of it once
  expect(warn).toHaveBeenCalledOnce();
  warn.mockRestore();
});

it('stops at a draw: the computer plays no further', () => {
  const shuffle = ['Ab1-Cc1', 'Ed5-Cc5', 'Cc1-Ab1', 'Cc5-Ed5'];
  const drawn = game({ color: 'black', moves: records([...shuffle, ...shuffle]) });
  expect(isOver(drawn)).toBe(true);
  expect(computerToMove(drawn)).toBe(false);
  expect(computerMove(drawn, { from: 'Ab1', to: 'Cc1' }).replies).toEqual([]);
});

it('takes the player’s resignation, and nothing after it', () => {
  const g = game({ moves: records(['Bc2-Cc2']) });
  const resigned = answer(g, 'abc', { type: 'resign' });
  expect(resigned.replies).toEqual([
    { type: 'game_ended', result: 'resignation', winner: 'black' },
  ]);
  const over = resigned.game!;
  expect(over.ending).toEqual({ result: 'resignation', winner: 'black' });
  expect(isOver(over)).toBe(true);
  expect(computerToMove(over)).toBe(false);
  for (const msg of [
    { type: 'resign' },
    { type: 'offer_draw' },
    { type: 'move', from: 'Dc4', to: 'Cc4' },
  ] as const) {
    expect(answer(over, 'abc', msg).replies[0]).toMatchObject({ code: 'game_over' });
  }
  // A rejoin gives the game as it ended
  expect(
    answer(over, 'abc', { type: 'rejoin_game', gameId: 'abc', color: 'white' }).replies[0],
  ).toMatchObject({ ending: { result: 'resignation', winner: 'black' } });
  // Not before the game, nor in a game it does not hold
  expect(answer(game({ started: false }), 'abc', { type: 'resign' }).replies[0]).toMatchObject({
    code: 'game_not_started',
  });
  expect(answer(null, 'abc', { type: 'offer_draw' }).replies[0]).toMatchObject({
    code: 'invalid_game',
  });
});

it('takes a draw offer once a move; there is never one for the player to answer', () => {
  const offered = answer(game(), 'abc', { type: 'offer_draw' });
  expect(offered.replies).toEqual([{ type: 'draw_offered', by: 'white', ply: 0 }]);
  expect(standingOffer(offered.game)).toEqual({ by: 'white', ply: 0 });
  expect(answer(offered.game, 'abc', { type: 'offer_draw' }).replies[0]).toMatchObject({
    code: 'invalid_draw',
  });
  for (const type of ['accept_draw', 'decline_draw'] as const) {
    expect(answer(offered.game, 'abc', { type }).replies[0]).toMatchObject({
      code: 'invalid_draw',
    });
  }
  // A move cancels it
  const moved = answer(offered.game, 'abc', { type: 'move', from: 'Bc2', to: 'Cc2' }).game!;
  expect(standingOffer(moved)).toBeNull();
  expect(answerDrawOffer(moved, -500)).toEqual({ game: moved, replies: [] });
  // A snapshot carries the latest offer
  expect(
    answer(moved, 'abc', { type: 'rejoin_game', gameId: 'abc', color: 'white' }).replies[0],
  ).toMatchObject({ drawOffer: { by: 'white', ply: 0 } });
});

it('takes back the player’s last move, and the computer’s reply if it has made one', () => {
  // White: nothing until the player has moved
  expect(takeBackPlies(game())).toBe(0);
  expect(takeBack(game())).toEqual({ game: game(), replies: [] });
  const thinking = game({ moves: records(['Bc2-Cc2']) });
  expect(takeBackPlies(thinking)).toBe(1);
  const replied = game({
    moves: records(['Bc2-Cc2', 'Dc4-Cc4']),
    drawOffer: { by: 'white', ply: 2, declined: true },
  });
  expect(takeBackPlies(replied)).toBe(2);
  const back = takeBack(replied);
  // The game as it now stands, as a rejoin's answer; the offer goes with the moves
  expect(back.game).toEqual(game());
  expect(back.replies).toEqual([{ type: 'game_state', color: 'white', started: true, moves: [] }]);
  expect(takeBack(thinking).game!.moves).toEqual([]);
  // Black: the computer's first move stays
  const black = game({ color: 'black', moves: records(['Bc2-Cc2']) });
  expect(takeBackPlies(black)).toBe(0);
  expect(takeBackPlies({ ...black, moves: records(['Bc2-Cc2', 'Dc4-Cc4', 'Bd2-Cd2']) })).toBe(2);
  // Not before the game, nor once it is over
  expect(takeBackPlies(game({ started: false, moves: records(['Bc2-Cc2']) }))).toBe(0);
  expect(takeBackPlies({ ...replied, ending: { result: 'resignation', winner: 'black' } })).toBe(0);
  expect(takeBackPlies(null)).toBe(0);
});

it('accepts a draw only when it stands clearly worse, by its own reckoning', () => {
  // The player (White) to move: the score is White's
  const onPlayersTurn = answer(game(), 'abc', { type: 'offer_draw' }).game!;
  const accepted = answerDrawOffer(onPlayersTurn, -ACCEPTS_DRAW_AT);
  expect(accepted.replies).toEqual([{ type: 'game_ended', result: 'agreement' }]);
  expect(accepted.game!.ending).toEqual({ result: 'agreement' });
  expect(answerDrawOffer(onPlayersTurn, 100).replies).toEqual([
    { type: 'draw_declined', by: 'black', ply: 0 },
  ]);
  // The computer (White) to move: the score is its own
  const onItsTurn = answer(game({ color: 'black' }), 'abc', { type: 'offer_draw' }).game!;
  expect(answerDrawOffer(onItsTurn, ACCEPTS_DRAW_AT).replies[0].type).toBe('game_ended');
  const declined = answerDrawOffer(onItsTurn, ACCEPTS_DRAW_AT + 1);
  expect(declined.replies).toEqual([{ type: 'draw_declined', by: 'white', ply: 0 }]);
  expect(declined.game!.drawOffer).toEqual({ by: 'black', ply: 0, declined: true });
  expect(standingOffer(declined.game)).toBeNull();
  // Unable to weigh it up, it declines
  expect(answerDrawOffer(onItsTurn, null).replies[0].type).toBe('draw_declined');
});

it('refuses what only the server sends', () => {
  expect(
    answer(game(), 'abc', { type: 'game_ended', result: 'agreement' }).replies[0],
  ).toMatchObject({ code: 'invalid_message' });
});
