/** The packaged products that the search in a form can find: our server's copy of Open Food Facts while the user types, and Open
 * Food Facts itself when they ask for it. Nothing is stored. The search page has its own (packagedProductSearch.ts). */
import type { FoodDefinition } from '../types/index.ts';
import { PackagedProductSearch } from './packagedProductSearch.ts';
import { rememberOffProducts } from './streamlitFoodAnalysis.ts';
import { ThaiFoodService } from './thaiFoodService.ts';

export interface OnlineSearch { status: 'idle' | 'loading' | 'loaded' | 'error'; query: string; foods: FoodDefinition[] }
const NOTHING: OnlineSearch = { status: 'idle', query: '', foods: [] };

export class FoodPickerSearch {
  readonly copy: PackagedProductSearch;
  online: OnlineSearch = NOTHING;
  private request: AbortController | null = null;
  private readonly changed: () => void;

  constructor(changed: () => void) { this.changed = changed; this.copy = new PackagedProductSearch(changed); }

  /** Safe to call with the same text again. */
  update(text: string): void {
    this.copy.update(text);
    if (text.trim() !== this.online.query) this.dropOnline();
  }

  /** Sends the text to Open Food Facts. Only after a press on the button that says so. */
  async searchOnline(text: string): Promise<void> {
    const query = text.trim();
    if (query.length < 2) return;
    this.dropOnline();
    const request = this.request = new AbortController();
    this.online = { status: 'loading', query, foods: [] };
    this.changed();
    let foods: FoodDefinition[] | null = null;
    try { foods = await ThaiFoodService.searchOpenFoodFactsThailand(query, request.signal); } catch { /* Said on the screen. */ }
    // Another text, or the form was closed.
    if (this.request !== request) return;
    this.request = null;
    this.online = { status: foods ? 'loaded' : 'error', query, foods: foods ?? [] };
    if (foods) rememberOffProducts(foods.flatMap(food => food.barcode ?? []));
    this.changed();
  }

  get foods(): FoodDefinition[] { return [...this.copy.foods, ...this.online.foods]; }
  find(id: string): FoodDefinition | undefined { return this.foods.find(food => food.id === id); }

  /** The form is closed, or something was picked. */
  reset(): void { this.copy.reset(); this.dropOnline(); }

  private dropOnline(): void { this.request?.abort(); this.request = null; this.online = NOTHING; }
}
