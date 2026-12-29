import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FocusReturn } from './focus-return.ts';

function sending() {
  const button = {
    isConnected: true,
    disabled: true,
    given: 0,
    focus() {
      this.given += 1;
    },
  };
  const held = new FocusReturn();
  held.focused(button);
  held.disabled(button);
  const answer = (fellToBody = true) => {
    button.disabled = false;
    held.enabled(button, fellToBody);
    return button.given;
  };
  return { button, held, answer };
}

test('a button that had the focus gets it back once it can be pressed', () => {
  assert.equal(sending().answer(), 1);
});

test('the focus is given back only once', () => {
  const { answer } = sending();
  answer();
  assert.equal(answer(), 1);
});

test('a button that is gone, or still disabled, is left alone', () => {
  const gone = sending();
  gone.button.isConnected = false;
  assert.equal(gone.answer(), 0);
  const waiting = sending();
  waiting.held.enabled(waiting.button, true);
  assert.equal(waiting.button.given, 0);
  assert.equal(waiting.answer(), 1);
});

test('focus that the page or the person moved is not pulled back', () => {
  assert.equal(sending().answer(false), 0);
  const elsewhere = sending();
  elsewhere.held.focused({});
  assert.equal(elsewhere.answer(), 0);
});

test('pressing the button that is waiting keeps it waiting', () => {
  const { button, held, answer } = sending();
  held.focused(button);
  assert.equal(answer(), 1);
});

test('a button that did not have the focus is not given it', () => {
  const { held, answer, button } = sending();
  held.focused({});
  held.disabled(button);
  assert.equal(answer(), 0);
});
