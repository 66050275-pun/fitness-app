import type { FoodDefinition } from '../types/index.ts';
import { searchFoodDefinitions } from '../utils/foodSearch.ts';
import { offCopyDate, searchOffCopy } from './streamlitFoodAnalysis.ts';
import { foodFromCopy } from './thaiFoodService.ts';

/** Long enough to skip the letters in the middle of a word, short enough to feel immediate. */
const TYPING_PAUSE_MS = 250;
/** The server takes one search a second. */
const SPACING_MS = 1100;

function readFoods(answer: unknown): FoodDefinition[] | null {
  const { kind, products } = (answer ?? {}) as { kind?: unknown; products?: unknown };
  if (kind !== 'off_products' || !Array.isArray(products)) return null;
  const foods = products.slice(0, 15).map(foodFromCopy).filter(food => food !== null);
  return [...new Map(foods.map(food => [food.id, food])).values()];
}

/** Finds packaged products in our server's copy of Open Food Facts while the user types. Nothing is stored. */
export class PackagedProductSearch {
  /** 'off' means that there is no copy, or that it did not answer last time: the screen then does without this list.
   * New searches are still tried, but nothing moves on the screen until one is answered. */
  status: 'off' | 'idle' | 'loading' | 'loaded' = 'off';
  private query = '';
  private found: FoodDefinition[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private lastSent = -Infinity;
  private turn = 0;
  private readonly changed: () => void;

  constructor(changed: () => void) { this.changed = changed; }

  /** While an answer is on its way, what is left of the last one. */
  get foods(): FoodDefinition[] {
    return this.status === 'loading' ? searchFoodDefinitions(this.found, this.query) : this.found;
  }

  find(id: string): FoodDefinition | undefined { return this.found.find(food => food.id === id); }

  /** The address of a product's picture, for one that was logged without it. Stays out of the way of a search. */
  async lookUpPicture(id: string): Promise<string | undefined> {
    if (this.status === 'loading' || performance.now() - this.lastSent < SPACING_MS) return undefined;
    this.lastSent = performance.now();
    return readFoods(await searchOffCopy(id.slice('off_'.length)))?.find(food => food.id === id)?.previewImageUrl;
  }

  /** Safe to call with the same text again, and after the server's copy came or went. */
  update(text: string): void {
    const query = text.trim();
    if (!offCopyDate()) { this.reset(); return; }
    const isFailing = this.status === 'off' && this.query !== '';
    if (query === this.query && this.status !== 'off') return;
    this.query = query;
    this.turn++;
    clearTimeout(this.timer);
    if (query.length < 2) { this.found = []; if (!isFailing) this.status = 'idle'; return; }
    if (!isFailing) this.status = 'loading';
    this.sendAfter(TYPING_PAUSE_MS);
  }

  reset(): void {
    this.turn++;
    clearTimeout(this.timer);
    this.query = ''; this.found = []; this.status = 'off';
  }

  private sendAfter(pause: number): void {
    this.timer = setTimeout(() => { void this.send(); }, Math.max(pause, this.lastSent + SPACING_MS - performance.now()));
  }

  private async send(): Promise<void> {
    const turn = this.turn;
    this.lastSent = performance.now();
    const answer = await searchOffCopy(this.query);
    if (turn !== this.turn) return;
    // Two requests can reach the server closer together than they were sent.
    if (answer === 'busy') { this.sendAfter(SPACING_MS); return; }
    const foods = readFoods(answer);
    this.found = foods ?? [];
    this.status = foods ? 'loaded' : 'off';
    this.changed();
  }
}
