import { formatDisplayNumber } from '../utils/safeNumbers.ts';
import { foodLabel, portionLabel, portionOptionLabel } from '../i18n/foodLabels.ts';
import { hydrateMealPhotos } from '../ui/mealPhotoHydration.ts';
import { tr, trHtml, getLocale } from '../i18n/index.ts';
import { store } from '../store/appState';
import type { FoodDefinition, NutritionValues, RecentFoodEntry } from '../types/index.ts';
import { htmlJsArg, escapeHtml } from '../utils/sanitize';
import { renderFoodInfoButton, renderFoodSourceNote, renderListInfoButton, renderOffAttribution, renderOffPhotoCredit, renderOffShortCredit } from '../components/Food/FoodSourceNote.ts';
import { isOffLibraryOn, offCopyDate } from '../services/streamlitFoodAnalysis.ts';
import { renderFoodThumbnail } from '../components/Food/FoodThumbnail.ts';
import { renderAdjustChip, renderVariantChips, renderVariantTag } from '../components/Food/VariantBits.ts';
import { renderTypeMealEntry } from '../components/Food/TypeMealEntry.ts';
import { isPlateLook } from '../utils/look.ts';
import { renderPlateFoodRow } from '../components/Plate/plateFoodRow.ts';
import { renderFilledIcon } from '../components/Plate/plateIcons.ts';
import { renderPlateHead } from '../components/Navigation/PlateHeader.ts';
import { renderFoodEntryHeader } from '../components/Food/FoodEntryHeader.ts';
import { canHaveVariant } from '../utils/mealVariant.ts';
import { calculatePortionMultiplier, scaleNutritionForPortion } from '../utils/portionCalculations.ts';

function lastPortionCalories(food: FoodDefinition | undefined, entry: RecentFoodEntry): number | null {
  if (!food || food.nutrition.calories === null || !Number.isFinite(food.nutrition.calories)) return null;
  const multiplier = calculatePortionMultiplier(entry.lastPortion.quantity, entry.lastPortion.unit, food);
  if (multiplier === null) return null;
  const calories = food.nutrition.calories * multiplier;
  return Number.isFinite(calories) && calories >= 0 ? calories : null;
}

/** What a card shows: a packaged product as it is eaten, one piece or one serving. Any other food by its basis, such as 100 g. */
function shownPortion(food: FoodDefinition): { amount: string; nutrition: NutritionValues } {
  const first = food.dataProvenance?.provider === 'open_food_facts' ? food.portionOptions[0] : undefined;
  const multiplier = first ? calculatePortionMultiplier(first.quantity, first.unit, food) : null;
  if (first && multiplier !== null && first.unit !== food.nutritionBasis.unit)
    return { amount: portionOptionLabel(food, first), nutrition: scaleNutritionForPortion(food.nutrition, multiplier) };
  return { nutrition: food.nutrition, amount: food.nutritionBasis.servingDescription
    ? foodLabel(food, food.nutritionBasis.servingDescription)
    : foodLabel(food, tr('per {0} {1}', formatDisplayNumber(food.nutritionBasis.amount), tr(food.nutritionBasis.unit))) };
}

function formatRelativeTime(isoString: string): string {
  try {
    const diffMs = Date.now() - new Date(isoString).getTime();
    if (diffMs < 0) return tr("Just now");
    const diffMins = Math.floor(diffMs / 60000);
    if (diffMins < 1) return tr("Just now");
    if (diffMins < 60) return tr("{0}m ago", diffMins);
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return tr("{0}h ago", diffHours);
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays === 1) return tr("Yesterday");
    if (diffDays < 7) return tr("{0}d ago", diffDays);
    return new Date(isoString).toLocaleDateString(getLocale(), { month: 'short', day: 'numeric' });
  } catch {
    return tr("Recently");
  }
}

export function renderFoodSearchScreen(): string {
  const state = store.getState();
  const activeTab = state.foodSearchTab || 'recent';
  const recentFoods = store.getRecentFoods();
  const frequentlyUsed = store.getFrequentlyUsedFoods();
  const customFoods = store.getCustomFoods();
  const query = state.foodSearchQuery || '';
  if (isPlateLook()) return renderPlateSearch(query, activeTab, recentFoods, frequentlyUsed, customFoods);

  return `
    <div class="nutrition-screen food-search-screen flex flex-col min-h-screen">
      
      ${renderFoodEntryHeader('Food Database', 'Recent foods, recipes & food catalog', `<button id="food-search-new" type="button" class="nutrition-secondary-button ui-secondary-button" onclick="window.openCreateCustomFood()"><span class="material-symbols-outlined" aria-hidden="true">add</span>${trHtml('New Food')}</button>`)}

      <!-- Main Canvas -->
      <main class="nutrition-main">
        
        ${renderTypeMealEntry('food-search-type-meal')}

        <!-- Live Search Input -->
        <label for="food-search-input" class="nutrition-search-label">${trHtml("Search foods")}</label>
        <div class="relative">
          <span class="material-symbols-outlined absolute left-3.5 top-1/2 -translate-y-1/2 text-[20px] text-on-surface-variant" aria-hidden="true">search</span>
          <input 
            type="text" 
            id="food-search-input"
            maxlength="120"
            value="${escapeHtml(query)}"
            aria-label="${trHtml('Search foods')}"
            aria-describedby="food-search-hint"
            enterkeyhint="search"
            autocomplete="off"
            placeholder="${trHtml("Search by name, brand, barcode, category...")}"
            oninput="window.handleFoodSearchInput(this.value)"
            class="ui-field food-search-input w-full pl-10 pr-16 py-3 rounded-2xl bg-surface-container-lowest dark:bg-dark-surface-card border border-outline-variant/40 text-xs font-medium text-on-surface dark:text-white focus:outline-none focus:ring-2 focus:ring-primary shadow-sm"
          />
          <button 
            type="button" 
            onclick="const inp = document.getElementById('food-search-input'); if(inp){ inp.value = ''; window.handleFoodSearchInput(''); inp.focus(); }"
            id="food-search-clear" aria-label="${trHtml("Clear search")}"
            class="material-symbols-outlined ui-icon-button food-search-clear absolute right-1 top-1/2 -translate-y-1/2"
          >
            close
          </button>
        </div>
        <p id="food-search-hint" class="nutrition-help">${trHtml('Search in Thai or English; words can be in any order.')}</p>
        <p class="nutrition-help">${trHtml('Built-in food images are AI-generated illustrations; actual meals may differ.')}</p>

        <!-- 3-Segment Tab Bar (Recent | My Foods | All Foods) -->
        <div class="food-search-collections grid grid-cols-3 p-1 rounded-2xl" role="group" aria-label="${trHtml("Food collections")}">
          <button 
            type="button" 
            id="food-search-tab-recent" aria-pressed="${!query.trim() && activeTab === 'recent'}" onclick="window.setFoodSearchTab('recent')"
            class="py-2 px-1 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${!query.trim() && activeTab === 'recent'
                ? 'bg-surface-container-lowest dark:bg-dark-surface-card-high text-primary dark:text-primary-container shadow-xs'
                : 'text-ui-muted hover:text-on-surface'}"
          >
            <span>${trHtml("Recent")}</span>
            ${recentFoods.length > 0 ? `
              <span class="px-1.5 py-0.2 rounded-full text-[11px] font-extrabold ${
                activeTab === 'recent' ? 'bg-primary/15 text-primary' : 'bg-outline-variant/30 text-on-surface-variant'
              }">${recentFoods.length}</span>
            ` : ''}
          </button>

          <button 
            type="button" 
            id="food-search-tab-myFoods" aria-pressed="${!query.trim() && activeTab === 'myFoods'}" onclick="window.setFoodSearchTab('myFoods')"
            class="py-2 px-1 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${!query.trim() && activeTab === 'myFoods'
                ? 'bg-surface-container-lowest dark:bg-dark-surface-card-high text-primary dark:text-primary-container shadow-xs'
                : 'text-ui-muted hover:text-on-surface'}"
          >
            <span>${trHtml("My Foods")}</span>
            ${customFoods.length > 0 ? `
              <span class="px-1.5 py-0.2 rounded-full text-[11px] font-extrabold ${
                activeTab === 'myFoods' ? 'bg-primary/15 text-primary' : 'bg-outline-variant/30 text-on-surface-variant'
              }">${customFoods.length}</span>
            ` : ''}
          </button>

          <button 
            type="button" 
            id="food-search-tab-allFoods" aria-pressed="${!query.trim() && activeTab === 'allFoods'}" onclick="window.setFoodSearchTab('allFoods')"
            class="py-2 px-1 rounded-xl text-xs font-bold transition-all ${!query.trim() && activeTab === 'allFoods'
                ? 'bg-surface-container-lowest dark:bg-dark-surface-card-high text-primary dark:text-primary-container shadow-xs'
                : 'text-ui-muted hover:text-on-surface'}"
          >
            <span>${trHtml("All Foods")}</span>
          </button>
        </div>

        ${isCopyShown() ? '' : `<div id="online-food-search-area">${renderOnlineFoodSearch()}</div>`}

        <!-- Dynamic Results / Tab Content Container -->
        <span id="food-search-announcement" class="sr-only" role="status" aria-live="polite" aria-atomic="true"></span>
        <div id="food-search-content-area" class="flex flex-col gap-4">
          ${query.trim() ? renderAllFoodsTab(query) : renderTabContent(activeTab, recentFoods, frequentlyUsed, customFoods)}
        </div>
        ${renderPackagedArea()}
        ${isCopyShown() ? `<div id="online-food-search-area">${renderOnlineFoodSearch()}</div>` : ''}

      </main>

    </div>
  `;
}

/** The plate look. A search looks in all foods, so that tab is the one shown as chosen. */
const isTabOn = (tab: string, query: string, activeTab: string): boolean =>
  query.trim() ? isPlateLook() && tab === 'allFoods' : activeTab === tab;

function renderPlateSearch(query: string, activeTab: 'recent' | 'myFoods' | 'allFoods', recentFoods: RecentFoodEntry[],
  frequentlyUsed: { food: FoodDefinition; entry: RecentFoodEntry }[], customFoods: FoodDefinition[]): string {
  const tab = (id: 'recent' | 'myFoods' | 'allFoods', label: string) => `<button type="button" id="food-search-tab-${id}" aria-pressed="${isTabOn(id, query, activeTab)}" onclick="window.setFoodSearchTab('${id}')">${trHtml(label)}</button>`;
  return `<div class="nutrition-screen food-search-screen plate-screen flex flex-col min-h-screen">
    ${renderPlateHead({ title: tr('Search Food'), back: { onclick: 'window.goBackFromScreen()', label: 'Back', id: 'food-entry-back' } })}
    <main class="plate-main plate-search">
      ${renderTypeMealEntry('food-search-type-meal')}
      <div class="plate-search-field plate-pill"><span class="material-symbols-outlined" aria-hidden="true">search</span>
        <input type="text" id="food-search-input" maxlength="120" value="${escapeHtml(query)}" aria-label="${trHtml('Search foods')}" aria-describedby="food-search-hint" enterkeyhint="search" autocomplete="off"
          placeholder="${trHtml('Name, brand or barcode')}" oninput="window.handleFoodSearchInput(this.value)">
        <button type="button" id="food-search-clear" aria-label="${trHtml('Clear search')}" onclick="const inp = document.getElementById('food-search-input'); if(inp){ inp.value = ''; window.handleFoodSearchInput(''); inp.focus(); }">${renderFilledIcon('cancel')}</button></div>
      <p id="food-search-hint" class="sr-only">${trHtml('Search in Thai or English; words can be in any order.')}</p>
      <div class="plate-segments" role="group" aria-label="${trHtml('Food collections')}">${tab('recent', 'Recent')}${tab('myFoods', 'plate-my-foods')}${tab('allFoods', 'plate-all-foods')}</div>
      <span id="food-search-announcement" class="sr-only" role="status" aria-live="polite" aria-atomic="true"></span>
      <div id="food-search-content-area">${query.trim() ? renderAllFoodsTab(query) : renderTabContent(activeTab, recentFoods, frequentlyUsed, customFoods)}</div>
      ${renderPackagedArea()}
      <section class="plate-not-found" aria-labelledby="food-not-found"><h2 id="food-not-found" class="plate-h2">${trHtml('Not what you want?')}</h2><div>
        <button type="button" id="food-search-online" class="plate-pill" onclick="const d = document.getElementById('online-food-search-disclosure'); if (d instanceof HTMLDetailsElement) { d.open = true; d.querySelector('summary')?.focus(); d.scrollIntoView({ block: 'nearest' }); }"><span class="material-symbols-outlined" aria-hidden="true">language</span>${trHtml('Products online')}</button>
        <button type="button" id="food-search-new" class="plate-pill" onclick="window.openCreateCustomFood()"><span class="material-symbols-outlined" aria-hidden="true">add</span>${trHtml('Make your own')}</button></div></section>
      <div id="online-food-search-area">${renderOnlineFoodSearch()}</div>
      <p class="plate-small">${trHtml('Built-in food images are AI-generated illustrations; actual meals may differ.')}</p>
    </main>
  </div>`;
}

/** Our own copy of Open Food Facts can be searched. Without it this screen is the one it always was. */
const isCopyShown = (): boolean => store.packagedProducts.status !== 'off';

/** Products of our copy, without those the local list above shows already. One that the user logged before is in My Foods,
 * maybe with another name and other values. A tap opens that one, so that one is shown. */
function packagedFoods(query: string): FoodDefinition[] {
  const foods = store.packagedProducts.foods;
  if (!foods.length) return foods;
  const listed = new Set(store.searchFoods(query, undefined, 'allFoods').map(food => food.id));
  return foods.filter(food => !listed.has(food.id)).map(food => {
    const saved = store.getCustomFoods().find(item => item.id === food.id);
    return saved ? { ...saved, previewImageUrl: food.previewImageUrl } : food;
  });
}

function renderPackagedArea(): string {
  const content = renderPackagedProducts();
  return `<div id="packaged-food-area" ${content ? '' : 'hidden'}>${content}</div>`;
}

function renderPackagedProducts(): string {
  const query = (store.getState().foodSearchQuery || '').trim();
  const { status } = store.packagedProducts;
  if (query.length < 2 || (status !== 'loading' && status !== 'loaded')) return '';
  const foods = packagedFoods(query);
  return `
    <section class="flex flex-col gap-2.5" aria-labelledby="packaged-food-title">
      <div class="food-info-heading"><h2 id="packaged-food-title" class="text-[11px] font-extrabold uppercase tracking-wider text-ui-muted">${
        foods.length ? trHtml('Packaged products in Thailand ({0})', foods.length) : trHtml('Packaged products in Thailand')}</h2>${renderListInfoButton()}</div>
      ${foods.length ? `<div id="packaged-food-list" class="flex flex-col gap-2">${isPlateLook() ? `<ul class="plate-foods">${foods.map(food => plateRow(food, 'packaged')).join('')}</ul>` : foods.map(food => renderFoodDefinitionCard(food, true, true)).join('')}</div>`
        : `<p id="packaged-food-none" class="nutrition-help">${trHtml(status === 'loading' ? 'Searching packaged products…'
          : store.packagedProducts.foods.length ? 'The matching products are in the list above.' : 'No packaged products found. You can search online below.')}</p>`}
      <p id="packaged-food-credit" class="text-xs leading-relaxed text-ui-muted">${renderOffShortCredit()}</p>
    </section>
  `;
}

const shown = new WeakMap<Element, string>();

/** Leaves an area alone when nothing changed in it: a focused or pressed card stays, and pictures do not load again. */
function show(area: Element, content: string): void {
  if (shown.get(area) === content) return;
  shown.set(area, content);
  area.innerHTML = content;
}

/** Update results without replacing the focused search input or the mobile keyboard. */
export function updateFoodSearchContent(): void {
  const contentArea = document.getElementById('food-search-content-area');
  const onlineArea = document.getElementById('online-food-search-area');
  if (!contentArea && !onlineArea) return;
  const state = store.getState();
  const query = state.foodSearchQuery || '';
  for (const tab of ['recent', 'myFoods', 'allFoods']) {
    document.getElementById(`food-search-tab-${tab}`)?.setAttribute('aria-pressed', String(isTabOn(tab, query, state.foodSearchTab || 'recent')));
  }
  if (contentArea) {
    show(contentArea, query.trim()
      ? renderAllFoodsTab(query)
      : renderTabContent(state.foodSearchTab || 'recent', store.getRecentFoods(), store.getFrequentlyUsedFoods(), store.getCustomFoods()));
  }
  const packagedArea = document.getElementById('packaged-food-area');
  if (packagedArea) {
    const content = renderPackagedProducts();
    show(packagedArea, content);
    packagedArea.hidden = !content;
    // The online search stands below our own products, and at the top when there are none to search. Never moved while in use.
    if (!isPlateLook() && onlineArea && !onlineArea.querySelector('details')?.open && !onlineArea.contains(document.activeElement)) {
      if (isCopyShown() && packagedArea.nextElementSibling !== onlineArea) packagedArea.after(onlineArea);
      else if (!isCopyShown() && packagedArea.nextElementSibling === onlineArea) document.getElementById('food-search-announcement')?.before(onlineArea);
    }
  }
  const announcement = document.getElementById('food-search-announcement');
  if (announcement) announcement.textContent = !query.trim() ? ''
    : [document.getElementById('all-foods-counter'), store.packagedProducts.status === 'loaded'
      ? document.getElementById('packaged-food-none') ?? document.getElementById('packaged-food-title') : null]
      .flatMap(element => element?.textContent?.trim() || []).join('. ');
  if (onlineArea) {
    const open = onlineArea.querySelector('details')?.open;
    const focusedId = onlineArea.contains(document.activeElement) ? (document.activeElement as HTMLElement).id : '';
    onlineArea.innerHTML = renderOnlineFoodSearch();
    const details = onlineArea.querySelector('details');
    if (details && open !== undefined) details.open = open;
    if (open && (focusedId === 'food-online-submit' || focusedId === 'food-online-summary')) {
      const button = document.getElementById('food-online-submit') as HTMLButtonElement | null;
      const target = focusedId === 'food-online-submit' && button && !button.disabled
        ? button : document.getElementById('food-online-summary');
      target?.focus({ preventScroll: true });
    }
  }
  hydrateMealPhotos();
}

function renderOnlineFoodSearch(): string {
  const state = store.getState();
  const query = (state.foodSearchQuery || '').trim();
  const status = state.externalFoodSearchState;
  const isCurrentQuery = state.externalFoodSearchQuery === query;
  const results = isCurrentQuery ? state.externalFoodResults : [];
  const isLoading = status === 'loading';
  const disabled = query.length < 2 || isLoading;

  return `
    <details id="online-food-search-disclosure" class="food-online-disclosure">
      <summary id="food-online-summary">${trHtml('Online products · Open Food Facts')}</summary>
    <section class="rounded-2xl border border-primary/20 bg-primary/5 p-3.5 flex flex-col gap-2.5" aria-labelledby="online-food-search-title">
      <div>
        <h2 id="online-food-search-title" class="font-heading font-bold text-xs text-on-surface dark:text-white">${trHtml('Open Food Facts · Thailand')}</h2>
        <p class="mt-1 text-xs leading-relaxed text-ui-muted">${trHtml('Thai dishes are available offline. Search packaged products sold in Thailand online.')}</p>
      </div>
      <p class="text-xs leading-relaxed text-ui-muted">${trHtml('Your search text is sent to Open Food Facts.')}</p>
      ${isOffLibraryOn() ? `<p class="text-xs leading-relaxed text-ui-muted">${trHtml(offCopyDate() ? 'Barcodes of the products found go to the NutriAI server, which saves those products in its product library.'
        : 'Barcodes of the products found go to the NutriAI server, which saves those products in its product library. Your search text is not sent there.')}</p>` : ''}
      <p class="text-xs leading-relaxed text-ui-muted">${trHtml('Product photos load from Open Food Facts; its image server can see the displayed products and your network address.')}</p>
      <button id="food-online-submit" type="button" onclick="window.searchThaiFoodOnline()" ${disabled ? 'disabled' : ''}
        class="w-full py-2.5 px-3 rounded-xl bg-primary text-white text-xs font-bold flex items-center justify-center gap-2 transition-all enabled:active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed">
        <span class="material-symbols-outlined text-[18px] ${isLoading ? 'animate-spin' : ''}" aria-hidden="true">${isLoading ? 'progress_activity' : 'travel_explore'}</span>
        <span>${trHtml(isLoading ? 'Searching online...' : 'Search online')}</span>
      </button>
      <div aria-live="polite" aria-atomic="true" class="text-xs leading-relaxed text-ui-muted">
        ${query.length < 2 ? trHtml('Enter at least 2 characters to search online.') : ''}
        ${isLoading ? trHtml('Searching Open Food Facts...') : ''}
        ${isCurrentQuery && status === 'error' ? `<p class="text-error">${trHtml('Online search is unavailable. Try again or use the local food catalog.')}</p>` : ''}
        ${isCurrentQuery && status === 'loaded' && results.length === 0 ? trHtml('No matching products found online. Try another name or add your own food.') : ''}
      </div>
      ${isCurrentQuery && status === 'loaded' && results.length > 0 ? `
        <div class="flex flex-col gap-2">
          <h3 class="text-xs font-semibold text-ui-muted">${trHtml('Online products ({0})', results.length)}</h3>
          ${isPlateLook() ? `<ul class="plate-foods">${results.map(food => plateRow(food, 'online')).join('')}</ul>` : results.map(food => renderFoodDefinitionCard(food, true)).join('')}
        </div>
      ` : ''}
      <p class="text-xs leading-relaxed text-ui-muted">
        ${renderOffAttribution()}
      </p>
      <p class="text-xs leading-relaxed text-ui-muted">
        ${renderOffPhotoCredit()}
      </p>
    </section>
    </details>
  `;
}

function renderTabContent(
  activeTab: 'recent' | 'myFoods' | 'allFoods',
  recentFoods: RecentFoodEntry[],
  frequentlyUsed: { food: FoodDefinition; entry: RecentFoodEntry }[],
  customFoods: FoodDefinition[]
): string {
  if (activeTab === 'recent') {
    return renderRecentFoodsTab(recentFoods, frequentlyUsed);
  } else if (activeTab === 'myFoods') {
    return renderMyFoodsTab(customFoods);
  } else {
    return renderAllFoodsTab();
  }
}

/**
 * Tab 1: Recent Foods & Frequently Used
 */
function renderRecentFoodsTab(
  recentFoods: RecentFoodEntry[], 
  frequentlyUsed: { food: FoodDefinition; entry: RecentFoodEntry }[]
): string {
  if (recentFoods.length === 0) {
    return `
      <div class="p-8 text-center bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl border border-dashed border-outline-variant/40 flex flex-col items-center justify-center">
        <div class="w-12 h-12 rounded-2xl bg-surface-container-low dark:bg-dark-surface-card-high text-on-surface-variant flex items-center justify-center mb-2.5">
          <span class="material-symbols-outlined text-[26px]">history</span>
        </div>
        <h4 class="font-heading font-bold text-sm text-on-surface dark:text-white">${trHtml("No Recent Foods")}</h4>
        <p class="text-xs text-ui-muted max-w-xs mt-1 leading-relaxed">
          ${trHtml("Foods you log to your diary will automatically appear here with your customized portions for quick 1-tap logging.")}
        </p>
        <button 
          type="button" 
          onclick="window.setFoodSearchTab('allFoods')" 
          class="mt-4 px-4 py-2 rounded-xl bg-primary text-white text-xs font-bold shadow-xs active:scale-95 transition-all"
        >
          ${trHtml("Explore All Foods")}
        </button>
      </div>
    `;
  }

  // A version that was just saved has no log yet, and it is what the user looks for here.
  const newVersions = store.getCustomFoods().filter(food => food.variantOf && !recentFoods.some(entry => entry.foodId === food.id));

  if (isPlateLook()) return `<ul class="plate-foods">${newVersions.map(food => plateRow(food, 'new')).join('')}${recentFoods.map(entry => {
      const food = store.getFoodDefinitionById(entry.foodId);
      const name = food ? foodLabel(food, food.name) : tr('Logged Food');
      const portion = portionLabel(entry.lastPortion, food?.source === 'built_in' || food?.source === 'demo') || `${formatDisplayNumber(entry.lastPortion.quantity)} ${tr(entry.lastPortion.unit)}`;
      return renderPlateFoodRow({ food, foodId: entry.foodId, id: `food-recent-${entry.foodId}`, name, per: portion, calories: lastPortionCalories(food, entry),
        line: tr(entry.useCount === 1 ? 'Logged {0} time' : 'Logged {0} times', entry.useCount), label: tr('Log {0} again', name), place: 'recent',
        note: food ? renderFoodSourceNote(food, true) : '',
        extra: `${renderAdjustChip(food, name, 'recent')}${renderVariantChips(food, name, 'recent')}<button type="button" onclick="window.removeRecentFood(${htmlJsArg(entry.foodId)})" aria-label="${trHtml('Remove from recents')}"><span class="material-symbols-outlined" aria-hidden="true">close</span></button>` });
    }).join('')}</ul><button type="button" onclick="window.clearRecentFoods()" class="plate-link plate-clear">${trHtml('Clear Recents')}</button>`;

  return `
    <div class="flex flex-col gap-4">
      ${newVersions.length ? `<section class="flex flex-col gap-2" aria-label="${trHtml('My version')}">${newVersions.map(food => renderFoodDefinitionCard(food)).join('')}</section>` : ''}

      <!-- Frequently Used Section (Shown if >= 2 entries with multiple uses) -->
      ${frequentlyUsed.length >= 2 ? `
        <section class="flex flex-col gap-2">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-1.5">
              <span class="material-symbols-outlined text-[16px] text-primary">trending_up</span>
              <span class="text-[11px] font-extrabold uppercase tracking-wider text-ui-muted">
                ${trHtml("Frequently Used")}
              </span>
            </div>
            <span class="text-xs text-ui-muted">${trHtml("Based on your logs")}</span>
          </div>

          <div class="flex gap-2.5 overflow-x-auto pb-1 scrollbar-none">
            ${frequentlyUsed.map(({ food, entry }) => {
              const calories = lastPortionCalories(food, entry);
              return `
                <div class="min-w-[190px] max-w-[210px] p-3 rounded-2xl bg-surface-container-lowest dark:bg-dark-surface-card border border-outline-variant/30 shadow-xs flex flex-col justify-between shrink-0">
                  <div>
                    <div class="flex items-center justify-between gap-2">
                      ${renderFoodThumbnail(food)}
                      <span class="px-1.5 py-0.2 rounded-md bg-primary/10 text-primary dark:text-primary-container text-[11px] font-extrabold">
                        ${entry.useCount}${trHtml("x logged")}
                      </span>
                      ${renderFoodInfoButton(food, 'frequent')}
                    </div>
                    <h4 class="font-heading font-bold text-xs text-on-surface dark:text-white mt-1.5 truncate">
                      ${escapeHtml(foodLabel(food, food.name))}
                    </h4>
                    <p class="text-xs text-ui-muted mt-0.5 truncate">
                      ${escapeHtml(portionLabel(entry.lastPortion, food.source === 'built_in' || food.source === 'demo') || `${entry.lastPortion.quantity} ${tr(entry.lastPortion.unit)}`)}
                    </p>
                    ${renderVariantTag(food)}
                    ${renderFoodSourceNote(food, true)}
                    ${food.variantOf || canHaveVariant(food, recentFoods) ? `<div class="variant-chips mt-2">${renderAdjustChip(food, foodLabel(food, food.name), 'frequent')}${renderVariantChips(food, foodLabel(food, food.name), 'frequent')}</div>` : ''}
                  </div>

                  <div class="mt-3 pt-2 border-t border-outline-variant/20 flex items-center justify-between">
                    <span class="text-xs font-heading font-extrabold text-primary dark:text-primary-container">
                      ${calories !== null ? formatDisplayNumber(calories, 0) : '—'} ${trHtml("kcal")}
                    </span>
                    <button 
                      type="button" 
                      onclick="window.openSetPortion(${htmlJsArg(entry.foodId)})"
                      class="px-2.5 py-1 rounded-lg bg-primary text-white text-xs font-bold shadow-xs active:scale-95 transition-all"
                    >
                      ${trHtml("Add Again")}
                    </button>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </section>
      ` : ''}

      <!-- Recent Foods List -->
      <section class="flex flex-col gap-2.5">
        <div class="flex items-center justify-between">
          <span class="text-[11px] font-extrabold uppercase tracking-wider text-ui-muted">
            ${trHtml("Recent Foods (")}${recentFoods.length})
          </span>
          <button 
            type="button" 
            onclick="window.clearRecentFoods()" 
            class="text-xs text-error hover:underline font-semibold"
          >
            ${trHtml("Clear Recents")}
          </button>
        </div>

        <div class="flex flex-col gap-2">
          ${recentFoods.map(entry => renderRecentFoodCard(entry)).join('')}
        </div>
      </section>

    </div>
  `;
}

function renderRecentFoodCard(entry: RecentFoodEntry): string {
  const food = store.getFoodDefinitionById(entry.foodId);
  const name = food ? foodLabel(food, food.name) : tr('Logged Food');
  const portion = portionLabel(entry.lastPortion, food?.source === 'built_in' || food?.source === 'demo') || `${formatDisplayNumber(entry.lastPortion.quantity)} ${tr(entry.lastPortion.unit)}`;
  return `<div class="nutrition-card food-entry-card food-recent-card">
    <button id="food-recent-${escapeHtml(entry.foodId)}" type="button" class="food-recent-open" onclick="window.openSetPortion(${htmlJsArg(entry.foodId)})" aria-label="${trHtml('Log {0} again', name)}">
      <span class="food-recent-main">${renderFoodThumbnail(food)}<span class="food-recent-text">
      <strong>${escapeHtml(name)}</strong>${renderVariantTag(food)}${food?.brand ? `<span class="nutrition-help">${escapeHtml(foodLabel(food, food.brand))}</span>` : ''}
      <span class="nutrition-help">${escapeHtml(portion)} · ${formatDisplayNumber(lastPortionCalories(food, entry), 0)} ${trHtml('kcal')}</span>
      <span class="nutrition-help">${escapeHtml(formatRelativeTime(entry.lastUsedAt))} · ${trHtml(entry.useCount === 1 ? 'Logged {0} time' : 'Logged {0} times', entry.useCount)}</span>
      </span></span>
    </button>
    <div class="nutrition-section-heading"><button type="button" class="nutrition-secondary-button ui-secondary-button" onclick="window.openSetPortion(${htmlJsArg(entry.foodId)})">${trHtml('Add Again')}</button>${renderAdjustChip(food, name, 'recent')}${renderVariantChips(food, name, 'recent')}
      ${renderFoodInfoButton(food, 'recent')}<button type="button" class="ui-icon-button" onclick="window.removeRecentFood(${htmlJsArg(entry.foodId)})" aria-label="${trHtml('Remove from recents')}"><span class="material-symbols-outlined" aria-hidden="true">close</span></button></div>
    ${food ? renderFoodSourceNote(food, true) : ''}
  </div>`;
}

/**
 * Tab 2: My Foods (Custom Foods created by user)
 */
function renderMyFoodsTab(customFoods: FoodDefinition[]): string {
  if (isPlateLook() && customFoods.length) return `<ul class="plate-foods">${customFoods.map(food => {
    const name = foodLabel(food, food.name);
    return plateRow(food, 'mine', '', `${renderVariantChips(food, name, 'mine')}<button type="button" onclick="window.openCreateCustomFood(${htmlJsArg(food.id)})" aria-label="${trHtml('Edit')} ${escapeHtml(name)}"><span class="material-symbols-outlined" aria-hidden="true">edit</span></button>
      <button type="button" onclick="window.confirmDeleteCustomFood(${htmlJsArg(food.id)})" aria-label="${trHtml('Delete')} ${escapeHtml(name)}"><span class="material-symbols-outlined" aria-hidden="true">delete</span></button>`);
  }).join('')}</ul>`;
  return `
    <div class="flex flex-col gap-3.5">
      
      <!-- Create Custom Food CTA Header Banner -->
      <div class="glass-note p-4 rounded-2xl bg-gradient-to-br from-primary/10 via-primary/5 to-transparent border border-primary/25 flex items-center justify-between">
        <div>
          <h3 class="font-heading font-bold text-xs text-on-surface dark:text-white">${trHtml("Custom Foods & Recipes")}</h3>
          <p class="text-xs text-ui-muted mt-0.5">
            ${trHtml("Create foods with custom portions (e.g. scoops, bowls, slices)")}
          </p>
        </div>

        <button 
          type="button" 
          onclick="window.openCreateCustomFood()"
          class="px-3.5 py-2 rounded-xl bg-primary text-white text-xs font-bold shadow-xs hover:brightness-105 active:scale-95 transition-all flex items-center gap-1 shrink-0"
        >
          <span class="material-symbols-outlined text-[16px]">add</span>
          <span>${trHtml("Create Food")}</span>
        </button>
      </div>

      ${customFoods.length === 0 ? `
        <div class="p-8 text-center bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl border border-dashed border-outline-variant/40 flex flex-col items-center justify-center">
          <div class="w-12 h-12 rounded-2xl bg-surface-container-low dark:bg-dark-surface-card-high text-on-surface-variant flex items-center justify-center mb-2.5">
            <span class="material-symbols-outlined text-[26px]">restaurant_menu</span>
          </div>
          <h4 class="font-heading font-bold text-sm text-on-surface dark:text-white">${trHtml("No Custom Foods Yet")}</h4>
          <p class="text-xs text-ui-muted max-w-xs mt-1 leading-relaxed">
            ${trHtml("Save your homemade meals, meal prep, or special recipes to quickly log them with customized portion options.")}
          </p>
          <button 
            type="button" 
            onclick="window.openCreateCustomFood()"
            class="mt-4 px-4 py-2 rounded-xl bg-primary text-white text-xs font-bold shadow-xs active:scale-95 transition-all flex items-center gap-1.5"
          >
            <span class="material-symbols-outlined text-[16px]">add</span>
            <span>${trHtml("Create First Custom Food")}</span>
          </button>
        </div>
      ` : `
        <div class="flex flex-col gap-2.5">
          ${customFoods.map(food => renderCustomFoodCard(food)).join('')}
        </div>
      `}

    </div>
  `;
}

function renderCustomFoodCard(food: FoodDefinition): string {
  const isImported = food.dataProvenance?.provider === 'open_food_facts' && food.source !== 'custom';
  const info = renderFoodInfoButton(food, 'mine');
  const { amount: basis, nutrition } = shownPortion(food);

  const cal = formatDisplayNumber(nutrition.calories, 0);
  const pro = nutrition.protein !== null && nutrition.protein !== undefined ? `${formatDisplayNumber(nutrition.protein)} ${trHtml("g")}` : '—';
  const carb = nutrition.carbs !== null && nutrition.carbs !== undefined ? `${formatDisplayNumber(nutrition.carbs)} ${trHtml("g")}` : '—';
  const fat = nutrition.fat !== null && nutrition.fat !== undefined ? `${formatDisplayNumber(nutrition.fat)} ${trHtml("g")}` : '—';

  return `
    <div class="food-entry-card p-4 rounded-2xl bg-surface-container-lowest dark:bg-dark-surface-card border border-outline-variant/30 shadow-xs flex flex-col gap-2.5 hover:border-primary/40 transition-all">
      
      <div class="flex items-start justify-between">
        <div class="flex flex-1 min-w-0 pr-2 gap-3 items-start">
          ${renderFoodThumbnail(food)}
          <div class="min-w-0">
          <div class="flex items-center gap-1.5">
            ${food.variantOf ? renderVariantTag(food) : isImported ? '' : `<span class="px-2 py-0.2 rounded-md bg-tertiary/10 text-tertiary dark:text-tertiary-fixed text-[11px] font-extrabold uppercase tracking-wider">
              ${trHtml("Custom")}
            </span>`}
            ${food.brand ? `
              <span class="text-xs text-ui-muted truncate">
                ${escapeHtml(foodLabel(food, food.brand))}
              </span>
            ` : ''}
          </div>

          <h4 class="font-heading font-bold text-xs text-on-surface dark:text-white mt-1 truncate">
            ${escapeHtml(foodLabel(food, food.name))}
          </h4>

          <p class="text-xs text-ui-muted mt-0.5">
            <span class="font-medium text-ui-text">${escapeHtml(basis)}</span>
            ${food.barcode ? tr("&bull; Barcode: {0}", escapeHtml(food.barcode)) : ''}
          </p>
          </div>
        </div>

        <div class="flex items-center gap-1 shrink-0">
          <button 
            type="button" 
            onclick="window.openCreateCustomFood(${htmlJsArg(food.id)})"
            class="w-8 h-8 rounded-full bg-surface-container-low dark:bg-dark-surface-card-high flex items-center justify-center text-on-surface-variant hover:text-primary transition-colors"
            aria-label="${trHtml("Edit")} ${escapeHtml(foodLabel(food, food.name))}"
          >
            <span class="material-symbols-outlined text-[16px]">edit</span>
          </button>

          <button 
            type="button" 
            onclick="window.confirmDeleteCustomFood(${htmlJsArg(food.id)})"
            class="w-8 h-8 rounded-full bg-surface-container-low dark:bg-dark-surface-card-high flex items-center justify-center text-on-surface-variant hover:text-error transition-colors"
            aria-label="${trHtml("Delete")} ${escapeHtml(foodLabel(food, food.name))}"
          >
            <span class="material-symbols-outlined text-[16px]">delete</span>
          </button>
        </div>
      </div>

      <!-- Macro Strip -->
      <div class="ui-stat-grid grid grid-cols-4 gap-1.5 p-2 rounded-xl bg-surface-container-low dark:bg-dark-surface-card-high text-center text-xs">
        <div>
          <span class="text-[11px] font-bold text-ui-muted block uppercase">${trHtml("Calories")}</span>
          <span class="ui-number font-heading font-extrabold text-primary dark:text-primary-container">${cal}</span>
        </div>
        <div>
          <span class="text-[11px] font-bold text-ui-muted block uppercase">${trHtml("Protein")}</span>
          <span class="ui-number font-bold text-on-surface dark:text-white">${pro}</span>
        </div>
        <div>
          <span class="text-[11px] font-bold text-ui-muted block uppercase">${trHtml("Carbs")}</span>
          <span class="ui-number font-bold text-on-surface dark:text-white">${carb}</span>
        </div>
        <div>
          <span class="text-[11px] font-bold text-ui-muted block uppercase">${trHtml("Fat")}</span>
          <span class="ui-number font-bold text-on-surface dark:text-white">${fat}</span>
        </div>
      </div>

      ${renderFoodSourceNote(food, true)}

      <!-- Portion Options Chips (if any) -->
      ${food.portionOptions.length > 0 || info ? `
        <div class="flex flex-wrap gap-1 items-center">
          ${food.portionOptions.length > 0 ? `<span class="text-[11px] font-bold uppercase text-on-surface-variant mr-1">${trHtml("Portions:")}</span>` : ''}
          ${food.portionOptions.map(opt => `
            <span class="px-2 py-0.5 rounded-md bg-surface-container-lowest dark:bg-dark-surface-card border border-outline-variant/30 text-[11px] font-medium text-ui-text">
              ${escapeHtml(portionOptionLabel(food, opt))}
            </span>
          `).join('')}${info}
        </div>
      ` : ''}

      ${food.variantOf ? `<div class="variant-chips">${renderVariantChips(food, foodLabel(food, food.name), 'mine')}</div>` : ''}

      <!-- Set Portion Action Button -->
      <button 
        type="button" 
        onclick="window.openSetPortion(${htmlJsArg(food.id)})"
        class="w-full py-2.5 rounded-xl bg-primary/10 hover:bg-primary text-primary hover:text-white text-xs font-bold transition-all flex items-center justify-center gap-1.5 active:scale-[0.99]"
      >
        <span class="material-symbols-outlined text-[16px]">tune</span>
        <span>${trHtml("Set Portion & Log to Diary")}</span>
      </button>

    </div>
  `;
}

/**
 * Tab 3: All Foods (Built-in + Custom Foods)
 */
function renderAllFoodsTab(searchQuery = ''): string {
  const allFoods = store.searchFoods(searchQuery, undefined, 'allFoods');

  return `
    <div class="flex flex-col gap-2.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-[11px] font-extrabold uppercase tracking-wider text-ui-muted" id="all-foods-counter">
          ${trHtml(searchQuery.trim() ? 'Local food matches ({0})' : 'Food catalog ({0})', allFoods.length)}
        </span>
        <span class="text-xs text-ui-muted">${trHtml("Tap to set portion")}</span>
      </div>

      <div id="all-foods-list-container" class="flex flex-col gap-2">
        ${allFoods.length > 0 ? isPlateLook() ? `<ul class="plate-foods">${allFoods.map(food => plateRow(food, 'local')).join('')}</ul>` : allFoods.map(food => renderFoodDefinitionCard(food)).join('')
        : searchQuery.trim() && (store.packagedProducts.status === 'loading' || packagedFoods(searchQuery).length) ? `<p class="nutrition-help">${trHtml('No local foods found')}</p>` : `
          <div class="nutrition-card nutrition-empty">
            <span class="material-symbols-outlined" aria-hidden="true">search_off</span>
            <h3>${trHtml('No local foods found')}</h3>
            <p>${trHtml('Try another spelling, name, brand, or barcode. You can also search online or create a food.')}</p>
            <div class="food-search-empty-actions">
              <button type="button" class="nutrition-secondary-button ui-secondary-button" onclick="const d = document.getElementById('online-food-search-disclosure'); if (d instanceof HTMLDetailsElement) { d.open = true; d.querySelector('summary')?.focus(); }">
                <span class="material-symbols-outlined" aria-hidden="true">travel_explore</span>${trHtml('View online search options')}
              </button>
              <button type="button" class="nutrition-secondary-button ui-secondary-button" onclick="window.openCreateCustomFood()">
                <span class="material-symbols-outlined" aria-hidden="true">add</span>${trHtml('Create Food')}
              </button>
            </div>
          </div>
        `}
      </div>
    </div>
  `;
}

/** One food in the plate look's lists. It writes the same facts as the card below, on the leaf and with a round picture. */
function plateRow(food: FoodDefinition, place: 'local' | 'packaged' | 'online' | 'mine' | 'new', line = '', extra = ''): string {
  const { amount, nutrition } = shownPortion(food);
  const name = foodLabel(food, food.name);
  if (!extra) extra = renderVariantChips(food, name, place);
  return renderPlateFoodRow({ food, foodId: food.id, id: `food-card-${place}-${food.id}`, name, per: amount, calories: nutrition.calories, protein: nutrition.protein, line, extra, place,
    other: [place === 'packaged' ? food.searchAliases?.[0] : '', food.brand ? foodLabel(food, food.brand) : ''].filter(Boolean).join(' · '),
    label: `${tr('Configure portion for')} ${name}`, note: renderFoodSourceNote(food, true) });
}

/** Many products share a plain English name and differ in the Thai one only, so a list of products can show both. */
export function renderFoodDefinitionCard(food: FoodDefinition, allowOnlineImage = false, withOtherName = false): string {
  const isCustom = food.source === 'custom';
  const sourceNote = renderFoodSourceNote(food, true);
  // A product can be in two lists at once, and focus has to come back to the right one.
  const place = withOtherName ? 'packaged' : allowOnlineImage ? 'online' : 'local';
  const info = renderFoodInfoButton(food, place);
  const { amount: basisText, nutrition } = shownPortion(food);

  const cal = formatDisplayNumber(nutrition.calories, 0);
  const pro = nutrition.protein !== null && nutrition.protein !== undefined ? tr("{0}g P", formatDisplayNumber(nutrition.protein)) : '';
  const carb = nutrition.carbs !== null && nutrition.carbs !== undefined ? tr("{0}g C", formatDisplayNumber(nutrition.carbs)) : '';
  const fat = nutrition.fat !== null && nutrition.fat !== undefined ? tr("{0}g F", formatDisplayNumber(nutrition.fat)) : '';
  const macrosSummary = [pro, carb, fat].filter(Boolean).join(' • ');

  return `
    <div class="food-entry-card ${info ? 'food-card-with-info ' : ''}w-full min-w-0 bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl border border-outline-variant/30 shadow-xs hover:border-primary/50 transition-colors overflow-hidden">
    <button 
      type="button" id="food-card-${place}-${escapeHtml(food.id)}"
      onclick="window.openSetPortion(${htmlJsArg(food.id)})"
      aria-label="${trHtml("Configure portion for")} ${escapeHtml([foodLabel(food, food.name), ...(withOtherName ? [food.searchAliases?.[0], food.brand, `${cal} ${tr('kcal')}`] : [])].filter(Boolean).join(', '))}"
      class="w-full text-left p-3.5 ${sourceNote ? 'pb-2' : ''} active:scale-[0.99] transition-all flex items-center justify-between gap-2 group cursor-pointer focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary min-h-[64px]"
    >
      <div class="flex flex-1 items-center gap-3 min-w-0">
        ${renderFoodThumbnail(food, allowOnlineImage)}
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-1.5">
            <h4 class="font-heading font-bold text-xs text-on-surface dark:text-white group-hover:text-primary transition-colors break-words">
              ${escapeHtml(foodLabel(food, food.name))}
            </h4>
            ${food.variantOf ? renderVariantTag(food) : isCustom ? `
              <span class="px-1.5 py-0.2 rounded bg-tertiary/10 text-tertiary dark:text-tertiary-fixed text-[11px] font-extrabold uppercase">
                ${trHtml("Custom")}
              </span>
            ` : ''}
          </div>

          ${withOtherName && food.searchAliases?.[0] ? `<p class="text-xs text-ui-text mt-0.5 break-words">${escapeHtml(food.searchAliases[0])}</p>` : ''}
          ${food.brand ? `<p class="text-xs text-ui-muted mt-0.5 break-words">${escapeHtml(foodLabel(food, food.brand))}</p>` : ''}
          <p class="text-xs text-ui-muted mt-0.5 break-words">
            ${escapeHtml(basisText)} ${macrosSummary ? `• ${escapeHtml(macrosSummary)}` : ''}
          </p>
        </div>
      </div>

      <div class="flex items-center gap-2 shrink-0 max-w-[96px]">
        <div class="text-right">
          <span class="ui-number font-heading font-extrabold text-xs text-on-surface dark:text-white block">
            ${cal} ${trHtml("kcal")}
          </span>
          <span class="text-xs text-primary dark:text-primary-container font-semibold">
            ${trHtml("Set Portion &rarr;")}
          </span>
        </div>
      </div>
    </button>
    ${sourceNote ? `<div class="px-3.5 pb-3.5">${sourceNote}</div>` : ''}${info}
    ${food.variantOf ? `<div class="variant-chips px-3.5 pb-3.5">${renderVariantChips(food, foodLabel(food, food.name), place)}</div>` : ''}
    </div>
  `;
}
