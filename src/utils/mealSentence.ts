/**
 * "Type how you ate": one sentence to a list of foods and amounts. Nothing here knows the store, the page or the network.
 * A vague word is passed on as it is; it never becomes a number.
 */
import { ENGLISH_NUMBERS, HARD_SEPARATORS, MEAL_WORDS, NOT_A_UNIT, SENTENCE_UNITS, SOFT_SEPARATORS_EN, SOFT_SEPARATORS_TH, THAI_NUMBERS, VAGUE_AMOUNTS, type SentenceUnit } from '../data/mealSentenceWords.ts';
import { labelSearchTerms } from '../i18n/index.ts';
import type { FoodDefinition, FoodUnit, LoggedFoodPortion, MealType, NutritionValues, ParsedMealItem } from '../types/index.ts';
import { searchFoodDefinitions } from './foodSearch.ts';
import { calculatePortionMultiplier, formatPortionLabel, resolvePortionToBaseAmount, scaleNutritionForPortion } from './portionCalculations.ts';

export const MAX_SENTENCE = 300;
export const MAX_SENTENCE_ITEMS = 12;

export interface ParsedSentence {
  mealType: MealType | null;
  dayOffset: 0 | -1;
  items: ParsedMealItem[];
  /** Nothing was read: the text or the list is too long. */
  refused: 'text' | 'items' | null;
}
/** An amount as the diary stores it. */
export interface ChosenAmount { quantity: number; unit: FoodUnit }
/** One food that the user has confirmed. */
export interface SentenceItem { food: FoodDefinition; amount: ChosenAmount }

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const oneOf = (words: readonly string[]) => [...words].sort((a, b) => b.length - a.length).map(escaped).join('|');
const isThai = (text: string) => /[\u0E00-\u0E7F]/.test(text);

// --- meal and day ---

const mealOf = (word: string): MealType => MEAL_WORDS.find(item => item.word === word.toLowerCase())!.meal;
const MEAL_ANY = oneOf(MEAL_WORDS.map(item => item.word));
const MEAL_CLEAR = oneOf(MEAL_WORDS.filter(item => !item.alone).map(item => item.word));
const EDGE = String.raw`(?=นี้|กิน|ทาน|[\s:]|$)`;
const LEAD = new RegExp(String.raw`^(?:(?:ตอน|มื้อ|อาหาร|ของ)(${MEAL_ANY})(?:นี้)?|(${MEAL_CLEAR})(?:นี้)?(?![a-z])|(${MEAL_ANY})${EDGE}(?:นี้)?)`, 'iu');
const TAIL = new RegExp(String.raw`(?:^|\s)*(?:(?:ตอน|มื้อ)(${MEAL_ANY})(?:นี้)?|\b(?:for|at) (${MEAL_ANY})|\s(${MEAL_CLEAR}))$`, 'iu');
const FILLER = /^(?:วันนี้|today\b|(?:ผม|ฉัน|เรา)(?=กิน|ทาน|\s)|กิน(?!เส้น)|ทาน(?!ตะวัน)|(?:i )?(?:had|ate)\b|i\b|for\b|[\s:]+)/iu;

function readContext(text: string): { rest: string; mealType: MealType | null; dayOffset: 0 | -1 } {
  let dayOffset: 0 | -1 = 0;
  let rest = text.replace(/เมื่อวาน(?:นี้)?|\byesterday(?:'s)?\b/giu, () => { dayOffset = -1; return ' '; }).trim();
  let mealType: MealType | null = null;
  for (let before = ''; before !== rest;) {
    before = rest;
    rest = rest.replace(FILLER, '');
    if (mealType) continue;
    const lead = LEAD.exec(rest);
    if (lead) { mealType = mealOf((lead[1] ?? lead[2] ?? lead[3])!); rest = rest.slice(lead[0].length); }
  }
  const tail = mealType ? null : TAIL.exec(rest);
  if (tail) { mealType = mealOf((tail[1] ?? tail[2] ?? tail[3])!); rest = rest.slice(0, tail.index); }
  return { rest: rest.trim(), mealType, dayOffset };
}

// --- amounts ---

const NUMBER = String.raw`\d+\s\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?`;
const UNIT = oneOf(SENTENCE_UNITS.flatMap(item => item.words)).split('|').map(word => {
  const plain = word.replace(/\\/g, '');
  return /[a-z]$/i.test(plain) ? `${word}(?![a-z])` : NOT_A_UNIT[plain] ? `${word}(?!${NOT_A_UNIT[plain]})` : word;
}).join('|');
const THAI_NUMBER = oneOf(Object.keys(THAI_NUMBERS));
/** "2 จาน", "สองจาน", "1.5", "2 slices": in this order, because the first that fits is used. */
const COUNTED = new RegExp(String.raw`(?<![\d.\/])(${NUMBER}|${THAI_NUMBER})\s*(${UNIT})(\s*ครึ่ง(?!\s?ๆ))?`, 'iu');
const ENGLISH_COUNTED = new RegExp(String.raw`\b(${Object.keys(ENGLISH_NUMBERS).join('|')})\s+(?:an?\s+)?(${UNIT})`, 'iu');
/** "จานครึ่ง" is one and a half, "แก้วเดียว" and "แก้วนึง" are one. */
const UNIT_FIRST = new RegExp(String.raw`(${UNIT})\s*(ครึ่ง(?!\s?ๆ)|เดียว|นึง|หนึ่ง)`, 'iu');
const ONLY_NUMBER = new RegExp(String.raw`(?<![\d.\/\p{L}])(${NUMBER})(?!\s*%|[\d.\/]|\p{Script=Latin})`, 'u');
const ONLY_HALF = /ครึ่ง(?!\s?ๆ)$|^ครึ่ง(?!\s?ๆ)/u;
const ENGLISH_NUMBER = new RegExp(String.raw`^(${Object.keys(ENGLISH_NUMBERS).join('|')})\s+(?:an?\s+)?(?=\S)`, 'i');

function readNumber(text: string): number {
  const word = THAI_NUMBERS[text] ?? ENGLISH_NUMBERS[text.toLowerCase()];
  if (word !== undefined) return word;
  return text.split(/\s+/).reduce((sum, part) => {
    const [top, bottom] = part.replace(',', '.').split('/').map(Number);
    return sum + (bottom === undefined ? top! : top! / bottom);
  }, 0);
}

function readAmount(text: string): { rest: string; quantity: number | null; unit: string | null } {
  const take = (match: RegExpExecArray, quantity: number, unit: string | null) => Number.isFinite(quantity) && quantity > 0
    ? { rest: `${text.slice(0, match.index)} ${text.slice(match.index + match[0].length)}`, quantity, unit } : { rest: text, quantity: null, unit: null };
  const counted = COUNTED.exec(text) ?? ENGLISH_COUNTED.exec(text);
  if (counted) return take(counted, readNumber(counted[1]!) + (counted[3] ? 0.5 : 0), counted[2]!);
  const unitFirst = UNIT_FIRST.exec(text);
  if (unitFirst) return take(unitFirst, unitFirst[2] === 'ครึ่ง' ? 1.5 : 1, unitFirst[1]!);
  const number = ONLY_NUMBER.exec(text) ?? ENGLISH_NUMBER.exec(text);
  if (number) return take(number, readNumber(number[1]!), null);
  const half = ONLY_HALF.exec(text);
  return half ? take(half, 0.5, null) : { rest: text, quantity: null, unit: null };
}

const tidy = (text: string) => text.replace(/\s+/g, ' ').replace(/^[\s:.;-]+|[\s:;-]+$/g, '').replace(/^of /i, '').trim();

function readItem(source: string, knows: (name: string) => boolean): ParsedMealItem {
  let text = tidy(source);
  // The name of a food may hold a number or a vague word itself: "กะเพราพิเศษ", "Milk 2%".
  if (knows(text)) return { text, quantity: null, unit: null, vague: null };
  let vague: string | null = null;
  for (const pattern of VAGUE_AMOUNTS) {
    const match = pattern.exec(text);
    if (!match) continue;
    vague = match[0].trim();
    text = tidy(`${text.slice(0, match.index)} ${text.slice(match.index + match[0].length)}`);
    break;
  }
  const { rest, quantity, unit } = knows(text) ? { rest: text, quantity: null, unit: null } : readAmount(text);
  return { text: tidy(rest), quantity, unit, vague };
}

// --- one food from the next ---

const HARD = new RegExp(String.raw`(?<!\d)[,]|[,](?!\d)|${oneOf(HARD_SEPARATORS.filter(word => word !== ','))}`, 'u');
/** กับข้าว by itself is a word: food that goes with rice. */
const SOFT = new RegExp(String.raw`(\s*)(${oneOf(SOFT_SEPARATORS_TH)})(?!ข้าว(?:\s|\d|$))|(\s)(?:${oneOf(SOFT_SEPARATORS_EN)})(?=\s)`, 'giu');
/** "ข้าวมันไก่ 1 จาน ชาเย็น": after an amount and a space, the next Thai word is the next food. */
const AFTER_AMOUNT = new RegExp(String.raw`(?<=[\p{L}\p{M}]\s*(?:${NUMBER}|${THAI_NUMBER})\s*(?:${UNIT}))\s+(?=[\u0E00-\u0E7F])`, 'giu');

function splitSoftly(text: string, knows: (name: string) => boolean): string[] {
  const cuts: { from: number; to: number; free: boolean }[] = [...text.matchAll(SOFT)].map(match =>
    ({ from: match.index, to: match.index + match[0].length, free: !!(match[1] || match[3]) }));
  for (const match of text.matchAll(AFTER_AMOUNT)) if (!cuts.some(cut => match.index >= cut.from && match.index < cut.to)) cuts.push({ from: match.index, to: match.index + match[0].length, free: true });
  if (isThai(text)) for (const match of text.matchAll(/\s+/g)) if (!cuts.some(cut => match.index >= cut.from && match.index < cut.to)) cuts.push({ from: match.index, to: match.index + match[0].length, free: false });
  cuts.sort((a, b) => a.from - b.from);
  const isKnown = (part: string) => knows(readItem(part, knows).text);
  const parts: string[] = [];
  let start = 0;
  for (let i = 0; i < cuts.length; i++) {
    const cut = cuts[i]!;
    if (cut.from <= start && !text.slice(start, cut.from).trim()) { if (cut.free) start = cut.to; continue; }
    // A dish that is known by its whole name stays whole, up to any later separator.
    const joined = cuts.slice(i + 1).map(next => next.from).concat(text.length).reverse().find(end => knows(tidy(text.slice(start, end))));
    if (joined !== undefined) { while (cuts[i + 1] && cuts[i + 1]!.from < joined) i++; continue; }
    const right = text.slice(cut.to, cuts.slice(i + 1).find(next => next.free)?.from ?? text.length);
    if (cut.free || (isKnown(text.slice(start, cut.from)) && isKnown(right))) { parts.push(text.slice(start, cut.from)); start = cut.to; }
  }
  return [...parts, text.slice(start)];
}

/** `knows` tells whether a name is a food the app has. Without it, a word that is also part of dish names only separates after a space. */
export function parseMealSentence(sentence: string, knows: (name: string) => boolean = () => false): ParsedSentence {
  if ([...sentence.trim()].length > MAX_SENTENCE) return { mealType: null, dayOffset: 0, items: [], refused: 'text' };
  const digits = sentence.replace(/[๐-๙]/g, digit => String(digit.charCodeAt(0) - 0x0E50)).replace(/½/g, ' 1/2').replace(/\r/g, '');
  const { rest, mealType, dayOffset } = readContext(digits);
  const items: ParsedMealItem[] = [];
  for (const part of rest.split(HARD).flatMap(piece => splitSoftly(piece.trim(), knows))) {
    const item = readItem(part, knows);
    if (item.text && /[\p{L}\d]/u.test(item.text)) { items.push(item); continue; }
    // "ส้มตำ 1 จาน, นิดหน่อย": an amount alone belongs to the food before it.
    const last = items.at(-1);
    if (last && (item.vague || item.quantity !== null)) {
      last.vague ??= item.vague;
      if (last.quantity === null) { last.quantity = item.quantity; last.unit = item.unit; }
    }
  }
  return items.length > MAX_SENTENCE_ITEMS ? { mealType, dayOffset, items: [], refused: 'items' } : { mealType, dayOffset, items, refused: null };
}

// --- which food it is ---

const plain = (text: string) => text.normalize('NFKD').replace(/\u0E4D\u0E32/g, '\u0E33').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
const singular = (text: string) => text.replace(/\b([a-z]{3,}?)(?:s)\b/gi, (word, stem: string) => /ss$/i.test(word) ? word : stem);

function namesOf(food: FoodDefinition): string[] {
  const own = food.source === 'built_in' || food.source === 'demo' ? [food.name, ...labelSearchTerms(food.name)] : [food.name];
  // "Khao man gai (my version)" is meant when somebody types the name of the dish.
  const usual = food.variantOf ? own.map(name => name.replace(/\s*\([^()]*\)\s*$/, '')) : [];
  return [...own, ...usual, ...(food.searchAliases ?? [])].map(plain).filter(Boolean);
}

const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter('th', { granularity: 'word' }) : null;
const wordStarts = new Map<string, Set<number>>();
/** Where the words of a name begin, and its end. Null when this device cannot tell. */
function edgesOf(name: string): Set<number> | null {
  if (!segmenter) return null;
  let edges = wordStarts.get(name);
  if (!edges) {
    if (wordStarts.size > 1000) wordStarts.clear();
    wordStarts.set(name, edges = new Set([...segmenter.segment(name)].map(part => part.index).concat(name.length)));
  }
  return edges;
}

/** The words stand in the name as words: "tea" is not in "steamed", and "ชา" is not in "ธรรมชาติ". */
function hasWords(name: string, query: string): boolean {
  if (!isThai(query)) return new RegExp(`(?<!\\p{L})${escaped(query)}(?!\\p{L})`, 'u').test(name);
  if (name.startsWith(query)) return true;
  const edges = edgesOf(name);
  for (let at = name.indexOf(query); at >= 0; at = name.indexOf(query, at + 1)) if (!edges || (edges.has(at) && edges.has(at + query.length))) return true;
  return false;
}

/** How much of the name was typed: 1 is all of it, 0 is nothing. */
const coverage = (food: FoodDefinition, query: string): number =>
  Math.max(0, ...namesOf(food).map(name => name === query ? 1 : hasWords(name, query) ? query.length / name.length : 0));

function search(query: string, foods: readonly FoodDefinition[]): { food: FoodDefinition; part: number }[] {
  const byId = new Map(foods.map(food => [food.id, food]));
  // Only names count here: the maker or the category of a food is not what was eaten.
  const nameOnly = foods.map(food => ({ ...food, brand: undefined, category: undefined, barcode: undefined }));
  return [query, singular(query)].filter((text, i, all) => text && all.indexOf(text) === i)
    .flatMap(text => searchFoodDefinitions(nameOnly, text).map(({ id }) => ({ food: byId.get(id)!, part: coverage(byId.get(id)!, plain(text)) })))
    .filter(hit => hit.part > 0).sort((a, b) => b.part - a.part)
    .filter((hit, i, all) => all.findIndex(other => other.food.id === hit.food.id) === i);
}

function wordsOf(text: string): string[] {
  return segmenter ? [...segmenter.segment(text)].map(part => part.segment) : text.split(/(\s+)/);
}

/** Runs of words, the longest first. The whole text is not one of them. */
function shorterRuns(text: string): string[] {
  const words = wordsOf(text).slice(0, 24);
  const runs = new Set<string>();
  for (let length = words.length - 1; length > 0; length--) for (let from = 0; from + length <= words.length; from++) {
    const run = words.slice(from, from + length).join('').trim();
    if (plain(run).length > 1 && run !== text) runs.add(run);
  }
  return [...runs];
}

/** Less than half of a name is a guess ("ไข่ดาว" in a rice dish with a fried egg), and a guess is only offered. */
const SURE = 0.5;
const HAS_SEPARATOR = new RegExp(`${oneOf(SOFT_SEPARATORS_TH)}|\\b(?:${oneOf(SOFT_SEPARATORS_EN)})\\b`, 'iu');

export interface SentenceMatch { food: FoodDefinition | null; alternatives: FoodDefinition[]; needsAmount: boolean }

/** `preferred`: the user's own foods and those they log often. They win when a food of the list has the same name. */
export function matchParsedItem(item: ParsedMealItem, foods: readonly FoodDefinition[], preferred: readonly FoodDefinition[] = []): SentenceMatch {
  const isPreferred = new Set(preferred.map(food => food.id));
  const rest = foods.filter(food => !isPreferred.has(food.id));
  const whole = [...search(item.text, preferred), ...search(item.text, rest)];
  let food = whole.find(hit => hit.part >= SURE)?.food ?? null;
  const guesses = whole.map(hit => hit.food);
  if (!food) for (const run of shorterRuns(item.text)) {
    const hits = [...search(run, preferred), ...search(run, rest)];
    // Words are left over, so the run has to be a whole name and most of the text. Two foods in one text are never made one.
    if (!HAS_SEPARATOR.test(item.text) && plain(run).length / plain(item.text).length >= SURE) food = hits.find(hit => hit.part === 1)?.food ?? null;
    guesses.push(...hits.map(hit => hit.food));
    if (food || guesses.length >= 6) break;
  }
  const alternatives = [...new Set(guesses)].filter(guess => guess !== food).slice(0, 3);
  return { food, alternatives, needsAmount: !!food && amountOf(item, food) === null };
}

/** For parseMealSentence: true for the name of a food, not for a text that only holds one. */
export function knowsFood(foods: readonly FoodDefinition[]): (name: string) => boolean {
  const seen = new Map<string, boolean>();
  return name => {
    if (!seen.has(name)) seen.set(name, !!name.trim() && search(name, foods).some(hit => hit.part >= SURE));
    return seen.get(name)!;
  };
}

// --- how much of it ---

/** What one of it is when nothing else is said: the first portion of the food. */
export function usualAmount(food: FoodDefinition): ChosenAmount {
  const first = food.portionOptions[0];
  return first && calculatePortionMultiplier(first.quantity, first.unit, food) !== null
    ? { quantity: first.quantity, unit: first.unit } : { quantity: food.nutritionBasis.amount, unit: food.nutritionBasis.unit };
}

/** What one usual portion is called: "plate" for "1 standard plate (~350 g)". Null when it is only a weight. */
export function usualNoun(food: FoodDefinition): string | null {
  const first = food.portionOptions[0];
  if (!first || first.quantity === 0) return null;
  const named = /(?:^|\()\s*1\s/.test(first.label) ? SENTENCE_UNITS.find(item => item.label?.test(first.label)) : undefined;
  if (named) return named.words.find(word => /^[a-z]+$/.test(word)) ?? null;
  return first.quantity === 1 && ['piece', 'slice', 'scoop', 'serving', 'cup', 'bowl'].includes(first.unit) ? first.unit : null;
}

export const times = ({ quantity, unit }: ChosenAmount, count: number): ChosenAmount => ({ quantity: Math.round(quantity * count * 1000) / 1000, unit });

function amountInUnit(quantity: number, word: string, food: FoodDefinition): ChosenAmount | null {
  const known: SentenceUnit | undefined = SENTENCE_UNITS.find(item => item.words.includes(word.toLowerCase()));
  // "1 standard plate (~350 g)", "250 ml (1 glass)": one of them, by its name.
  const named = known?.label && food.portionOptions.find(option => [option.label, ...(food.source === 'custom' ? [] : labelSearchTerms(option.label))]
    .some(label => known.label!.test(label) && /(?:^|\()\s*1\s|\s1\s/.test(label)));
  if (named) return times({ quantity: named.quantity, unit: named.unit }, quantity);
  const unit = known?.units?.find(item => resolvePortionToBaseAmount(quantity, item, food));
  return unit ? { quantity, unit } : null;
}

/** Null when it is not clear how much it was, and the user has to say. */
export function amountOf(item: ParsedMealItem, food: FoodDefinition): ChosenAmount | null {
  if (item.vague) return null;
  if (item.unit) return amountInUnit(item.quantity ?? 1, item.unit, food);
  if (item.quantity === null) return usualAmount(food);
  // "2 eggs" are two pieces; "2" of a dish are two plates.
  const piece = food.portionOptions.find(option => option.unit === 'piece' && option.quantity === 1);
  return times(piece ? { quantity: 1, unit: 'piece' } : usualAmount(food), item.quantity);
}

export interface MealDraft { portion: LoggedFoodPortion; nutrition: NutritionValues }

/** The nutrition of that much of the food. What the food does not know stays unknown. */
export function toMealDraft(food: FoodDefinition, chosen: ChosenAmount): MealDraft | null {
  const multiplier = calculatePortionMultiplier(chosen.quantity, chosen.unit, food);
  const base = resolvePortionToBaseAmount(chosen.quantity, chosen.unit, food);
  if (multiplier === null || !base) return null;
  const calorieSource = food.nutrition.calorieSource ?? food.calorieSource;
  // "2 piece (110 g)" for a packaged product, as the portion sheet writes it.
  const size = food.dataProvenance?.provider === 'open_food_facts' && ['piece', 'serving'].includes(chosen.unit) && base.baseUnit !== 'serving'
    ? `${Math.round(base.baseAmount * 100) / 100} ${base.baseUnit}` : undefined;
  return {
    portion: { foodId: food.id, ...chosen, ...base, servingDescription: formatPortionLabel(chosen.quantity, chosen.unit, size ?? food.nutritionBasis.servingDescription) },
    nutrition: { ...scaleNutritionForPortion(food.nutrition, multiplier), ...(calorieSource ? { calorieSource } : {}) },
  };
}
