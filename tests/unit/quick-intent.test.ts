/**
 * Fast-path intent classification.
 *
 * The classifier is conservative on purpose: a false negative costs one agent
 * task, a false positive steals a real question from the planner. These tests
 * cover both sides of that line in English and Spanish.
 */
import { describe, expect, it } from 'vitest';
import { classifyQuickIntent } from '../../src/lib/quick';

describe('classifyQuickIntent: definitions', () => {
  it('recognises English definition shapes', () => {
    expect(classifyQuickIntent('what does palimpsest mean?', false)).toEqual({
      kind: 'define',
      text: 'palimpsest',
      targetLang: 'en',
    });
    expect(classifyQuickIntent('What is the meaning of palimpsest?', false)).toEqual({
      kind: 'define',
      text: 'palimpsest',
      targetLang: 'en',
    });
    expect(classifyQuickIntent('the definition of palimpsest', false)).toEqual({
      kind: 'define',
      text: 'palimpsest',
      targetLang: 'en',
    });
    expect(classifyQuickIntent('Define “palimpsest”.', false)).toEqual({
      kind: 'define',
      text: 'palimpsest',
      targetLang: 'en',
    });
  });

  it('recognises Spanish definition shapes', () => {
    expect(classifyQuickIntent('¿Qué significa «palimpsesto»?', false)).toEqual({
      kind: 'define',
      text: 'palimpsesto',
      targetLang: 'es',
    });
    expect(classifyQuickIntent('qué quiere decir palimpsesto', false)).toEqual({
      kind: 'define',
      text: 'palimpsesto',
      targetLang: 'es',
    });
    expect(classifyQuickIntent('el significado de palimpsesto', false)).toEqual({
      kind: 'define',
      text: 'palimpsesto',
      targetLang: 'es',
    });
    expect(classifyQuickIntent('significa palimpsesto', false)).toEqual({
      kind: 'define',
      text: 'palimpsesto',
      targetLang: 'es',
    });
  });
});

describe('classifyQuickIntent: translations', () => {
  it('recognises English translation shapes', () => {
    expect(classifyQuickIntent('translate “palimpsest”', false)).toEqual({
      kind: 'translate',
      text: 'palimpsest',
      targetLang: 'en',
    });
    expect(classifyQuickIntent('how do you say palimpsest in Spanish', false)).toEqual({
      kind: 'translate',
      text: 'palimpsest',
      targetLang: 'es',
    });
    expect(classifyQuickIntent('What is palimpsest in Spanish?', false)).toEqual({
      kind: 'translate',
      text: 'palimpsest',
      targetLang: 'es',
    });
    expect(
      classifyQuickIntent('translate palimpsest from English to Spanish', false),
    ).toEqual({
      kind: 'translate',
      text: 'palimpsest',
      targetLang: 'es',
    });
  });

  it('recognises Spanish translation shapes and an explicit target', () => {
    expect(classifyQuickIntent('traduce «palimpsesto»', false)).toEqual({
      kind: 'translate',
      text: 'palimpsesto',
      targetLang: 'es',
    });
    expect(classifyQuickIntent('traduce palimpsesto al inglés', false)).toEqual({
      kind: 'translate',
      text: 'palimpsesto',
      targetLang: 'en',
    });
    expect(classifyQuickIntent('define palimpsesto en inglés', false)).toEqual({
      kind: 'define',
      text: 'palimpsesto',
      targetLang: 'en',
    });
  });

  it('uses the selection for a pronoun goal and rejects it without one', () => {
    expect(classifyQuickIntent('define this', true)).toEqual({
      kind: 'define',
      targetLang: 'en',
    });
    expect(classifyQuickIntent('define this', false)).toBeNull();
    expect(classifyQuickIntent('translate it', true)).toEqual({
      kind: 'translate',
      targetLang: 'en',
    });
    expect(classifyQuickIntent('translate it', false)).toBeNull();
    expect(classifyQuickIntent('define la selección', true)).toEqual({
      kind: 'define',
      targetLang: 'es',
    });
    expect(classifyQuickIntent('translate', true)).toEqual({
      kind: 'translate',
      targetLang: 'en',
    });
  });
});

describe('classifyQuickIntent: rejections', () => {
  it('rejects long goals and multi-question goals', () => {
    expect(classifyQuickIntent(`define ${'word '.repeat(25)}`, false)).toBeNull();
    expect(
      classifyQuickIntent('what does palimpsest mean? what does loop mean?', false),
    ).toBeNull();
    expect(
      classifyQuickIntent('define palimpsest. Then explain why it matters.', false),
    ).toBeNull();
  });

  it('rejects agent verbs in English and Spanish', () => {
    for (const goal of [
      'why does the loop work',
      'explain the loop',
      'compare the loop and habit',
      'summarize chapter one',
      'tell me about the author',
      'por qué funciona el bucle',
      'explica el bucle',
      'compara el bucle y el hábito',
      'resume el capítulo uno',
    ]) {
      expect(classifyQuickIntent(goal, false), goal).toBeNull();
    }
  });

  it('rejects compound tasks and goals that point at the book', () => {
    expect(
      classifyQuickIntent('what does palimpsest mean, and why is it used?', false),
    ).toBeNull();
    expect(classifyQuickIntent('what is the loop?', false)).toBeNull();
    expect(classifyQuickIntent('define this author', false)).toBeNull();
    expect(classifyQuickIntent('define a b c d e f g h i j k l m', false)).toBeNull();
  });

  it('rejects empty and non-string goals', () => {
    expect(classifyQuickIntent('', false)).toBeNull();
    expect(classifyQuickIntent('   ', false)).toBeNull();
    expect(classifyQuickIntent(null as unknown as string, false)).toBeNull();
    expect(classifyQuickIntent(42 as unknown as string, false)).toBeNull();
  });
});
