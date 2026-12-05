import test from 'node:test';
import assert from 'node:assert/strict';
import { detectLang, pick } from '../src/i18n.js';

test('detects French and English short utterances', () => {
  assert.equal(detectLang('Je voudrais un burger, s’il vous plaît'), 'fr');
  assert.equal(detectLang('I would like a burger please'), 'en');
  assert.equal(detectLang('Bonjour'), 'fr');
  assert.equal(detectLang('Hello there'), 'en');
  assert.equal(detectLang('deux cafés'), 'fr');
  assert.equal(detectLang('two coffees'), 'en');
});

test('returns null when there is no evidence', () => {
  assert.equal(detectLang(''), null);
  assert.equal(detectLang('Lumen'), null);
});

test('pick selects the right string', () => {
  assert.equal(pick('fr', 'oui', 'yes'), 'oui');
  assert.equal(pick('en', 'oui', 'yes'), 'yes');
});
