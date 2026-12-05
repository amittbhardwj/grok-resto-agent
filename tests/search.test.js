import test from 'node:test';
import assert from 'node:assert/strict';
import { searchItems, getItem, validateModifiers, publicMenu } from '../src/menu.js';

test('search finds the dish by its head noun, not an ingredient', () => {
  const results = searchItems('burger with extra cheese');
  assert.equal(results[0].id, 'burger-lumen');
});

test('stems plurals and ignores accents', () => {
  assert.equal(searchItems('deux bières')[0].id, 'biere-blonde');
  assert.equal(searchItems('two coffees')[0].id, 'cafe-filtre');
  assert.equal(searchItems('poutines')[0].id, 'poutine-lumen');
});

test('short or stopword-only queries do not produce false matches', () => {
  assert.equal(searchItems('hi').filter((i) => i.score >= 6).length, 0);
  assert.equal(searchItems('the').filter((i) => i.score >= 6).length, 0);
});

test('filters compose (category + allergens + price)', () => {
  const results = searchItems('', { category: 'desserts', excludeAllergens: ['gluten'], maxPriceCents: 1500 });
  assert.ok(results.length > 0);
  assert.ok(results.every((i) => i.category === 'desserts' && !i.allergens.includes('gluten') && i.price_cents <= 1500));
});

test('modifier validation rejects unavailable and conflicting options', () => {
  const burger = getItem('burger-lumen');
  assert.equal(validateModifiers(burger, ['bacon', 'avocado']).ok, true);
  assert.equal(validateModifiers(burger, ['fries']).ok, false); // sides not offered on the burger
  assert.equal(validateModifiers(burger, ['medium', 'well-done']).ok, false);
  assert.equal(validateModifiers(burger, ['medium']).ok, true);
});

test('public menu is localized and complete', () => {
  const fr = publicMenu('fr');
  const en = publicMenu('en');
  assert.equal(fr.items.length, en.items.length);
  assert.equal(en.items.find((i) => i.id === 'burger-lumen').name, 'Lumen burger');
  assert.equal(fr.items.find((i) => i.id === 'burger-lumen').name, 'Burger Lumen');
  assert.ok(fr.items.every((i) => i.allergen_labels.length === i.allergens.length));
});
