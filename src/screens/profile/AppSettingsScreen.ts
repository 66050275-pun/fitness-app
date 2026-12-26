import { tr, trHtml } from '../../i18n/index.ts';
import { htmlJsArg } from '../../utils/sanitize.ts';
/**
 * App Settings Sub-Screen
 * 
 * Manages:
 * - Detailed mode: side photos and every analysis detail, or simple scan screens
 * - Meal photos: how long full-size photos stay, and deleting them
 * - Theme selection: System, Light, Dark
 * - Preferred units: Weight (kg/lb), Mass (g/oz), Volume (ml/cup)
 * - Calendar week start: Monday / Sunday
 * - Language selector UI
 * - Accessibility toggles: Reduce Motion, Haptic Feedback
 * - On-device dish recognition, while the food library is available
 * - Reset local preferences with modal confirmation
 */

import { store } from '../../store/appState';
import { getFoodAnalysisBackend } from '../../services/foodAnalysisBackend.ts';
import { getLook } from '../../utils/look.ts';
import { FOOD_RECOGNISER_DOWNLOAD_MB } from '../../services/foodEmbedding.ts';

export function renderAppSettingsScreen(): string {
  const state = store.getState();
  const prefs = state.userPreferences || {
    theme: 'system',
    look: null,
    weightUnit: 'kg',
    heightUnit: 'cm',
    preferredMassUnit: 'g',
    preferredVolumeUnit: 'ml',
    weekStart: 'monday',
    language: 'en',
    reduceMotion: false,
    hapticFeedback: true,
    onDeviceFoodRecognition: true,
    detailedMode: false,
    mealCheckInPrompts: true,
    fillMyDaySuggestions: true,
    fullPhotoDays: 60,
    marketingConsent: false
  };

  return `
    <div class="profile-settings flex flex-col min-h-screen pb-16 bg-surface dark:bg-dark-surface transition-colors animate-fade-in">
      
      <!-- App Bar -->
      <header class="sticky top-0 z-40 bg-surface/90 dark:bg-dark-surface/90 backdrop-blur-md px-screen-gutter pt-4 pb-3 flex items-center justify-between border-b border-outline-variant/20">
        <div class="flex items-center gap-2">
          <button 
            type="button" 
            onclick="window.goBackFromProfileSubpage()" 
            aria-label="${trHtml("Back to Profile")}"
            id="settings-back" class="ui-icon-button shrink-0"
          >
            <span class="material-symbols-outlined" aria-hidden="true">arrow_back</span>
          </button>
          <h1 class="font-heading font-bold text-base text-on-surface dark:text-white">${trHtml("App Settings")}</h1>
        </div>
      </header>

      <!-- Main Canvas -->
      <main class="px-screen-gutter flex flex-col gap-4 pt-4">

        <!-- Display Card -->
        <div class="bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl p-4 border border-outline-variant/30 shadow-ambient flex flex-col gap-3">
          <span class="font-heading font-bold text-xs uppercase tracking-wider text-ui-muted">
            ${trHtml("Display")}
          </span>
          <div class="settings-row flex items-center justify-between py-1">
            <div class="flex-1">
              <span class="text-xs font-semibold text-ui-text block">${trHtml("Detailed mode")}</span>
              <span id="settings-detailed-help" class="text-xs text-ui-muted block">${trHtml("Take an extra side photo for more accurate portions, and see every analysis detail. Off keeps screens simple.")}</span>
            </div>

            <button
              type="button"
              id="settings-detailed-mode" role="switch" aria-checked="${prefs.detailedMode}" aria-label="${trHtml("Detailed mode")}" aria-describedby="settings-detailed-help"
              onclick="window.toggleDetailedMode()" class="settings-switch"
            >
              <span class="settings-switch-track ${prefs.detailedMode ? 'is-on' : ''}" aria-hidden="true"><span class="settings-switch-knob"></span></span>
            </button>
          </div>
          <div class="settings-row flex items-center justify-between py-1 border-t border-outline-variant/20 pt-2.5">
            <div class="flex-1">
              <span class="text-xs font-semibold text-ui-text block">${trHtml("Meal check-in reminders")}</span>
              <span id="settings-checkin-help" class="text-xs text-ui-muted block">${trHtml("A short question on Home a while after you eat. You can still check in from the Diary.")}</span>
            </div>
            <button
              type="button"
              id="settings-meal-checkin" role="switch" aria-checked="${prefs.mealCheckInPrompts}" aria-label="${trHtml("Meal check-in reminders")}" aria-describedby="settings-checkin-help"
              onclick="window.toggleMealCheckInPrompts()" class="settings-switch"
            >
              <span class="settings-switch-track ${prefs.mealCheckInPrompts ? 'is-on' : ''}" aria-hidden="true"><span class="settings-switch-knob"></span></span>
            </button>
          </div>
          <div class="settings-row flex items-center justify-between py-1 border-t border-outline-variant/20 pt-2.5">
            <div class="flex-1">
              <span class="text-xs font-semibold text-ui-text block">${trHtml("Fill my day ideas on Home")}</span>
              <span id="settings-fill-help" class="text-xs text-ui-muted block">${trHtml("Shows foods you already eat that fit what is left of today's targets.")}</span>
            </div>
            <button
              type="button"
              id="settings-fill-my-day" role="switch" aria-checked="${prefs.fillMyDaySuggestions}" aria-label="${trHtml("Fill my day ideas on Home")}" aria-describedby="settings-fill-help"
              onclick="window.toggleFillMyDaySuggestions()" class="settings-switch"
            >
              <span class="settings-switch-track ${prefs.fillMyDaySuggestions ? 'is-on' : ''}" aria-hidden="true"><span class="settings-switch-knob"></span></span>
            </button>
          </div>
        </div>

        <!-- Meal Photos Card -->
        <div class="bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl p-4 border border-outline-variant/30 shadow-ambient flex flex-col gap-3">
          <span class="font-heading font-bold text-xs uppercase tracking-wider text-ui-muted">${trHtml("Meal photos")}</span>
          <p class="text-xs text-ui-muted">${trHtml("Photos are encrypted and stay on this device. The small photo stays with the meal.")}</p>
          <div class="settings-row flex items-center justify-between py-1">
            <label for="settings-photo-days" class="text-xs font-semibold text-ui-text">${trHtml("Keep full-size photos")}</label>
            <select id="settings-photo-days" class="ui-field settings-language px-3 py-2 font-bold" onchange="window.setFullPhotoDays(this.value)">
              ${[30, 60, 90].map(days => `<option value="${days}" ${prefs.fullPhotoDays === days ? 'selected' : ''}>${trHtml("{0} days", days)}</option>`).join('')}
            </select>
          </div>
          <p class="text-xs text-ui-muted" data-meal-photo-usage="total" data-meal-photo-meals="${state.meals.filter(meal => meal.photoId).length}" role="status"></p>
          <button type="button" id="settings-delete-full-photos" class="ui-secondary-button w-full" onclick="window.confirmDeleteFullPhotos()">${trHtml("Delete full-size photos now")}</button>
          <button type="button" id="settings-delete-photos" class="ui-text-button is-danger w-full" onclick="window.confirmDeleteAllPhotos()">${trHtml("Delete all meal photos")}</button>
        </div>

        <!-- Look Selection Card -->
        <div class="bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl p-4 border border-outline-variant/30 shadow-ambient flex flex-col gap-3">
          <span id="settings-look-title" class="font-heading font-bold text-xs uppercase tracking-wider text-ui-muted">${trHtml("App look")}</span>
          <div class="settings-theme-options grid grid-cols-2 gap-2" role="group" aria-labelledby="settings-look-title">
            ${([['plate', 'Glass plate'], ['classic', 'Classic']] as const).map(([id, label]) => `
              <button type="button" id="settings-look-${id}" aria-pressed="${getLook() === id}" onclick="window.setAppLook('${id}')"
                class="p-3 rounded-xl border flex flex-col items-center justify-center gap-1.5 transition-all ${getLook() === id
                  ? 'bg-primary text-white border-primary shadow-xs font-bold'
                  : 'bg-surface-container-low dark:bg-dark-surface-card-high border-outline-variant/30 text-ui-text hover:border-primary'}">
                <span class="settings-look-sample is-${id}" aria-hidden="true"></span>
                <span class="text-xs">${trHtml(label)}</span>
              </button>`).join('')}
          </div>
          <p class="text-xs text-ui-muted">${trHtml("Both looks have the same features. Switch any time.")}</p>
        </div>

        <!-- Theme Selection Card -->
        <div class="bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl p-4 border border-outline-variant/30 shadow-ambient flex flex-col gap-3">
          <div class="flex items-center justify-between">
            <span class="font-heading font-bold text-xs uppercase tracking-wider text-ui-muted">
              ${trHtml("Appearance Theme")}
            </span>
            <span class="text-xs font-semibold text-primary capitalize">
              ${trHtml(prefs.theme.charAt(0).toUpperCase() + prefs.theme.slice(1))} ${trHtml("Mode")}
            </span>
          </div>

          <div class="settings-theme-options grid grid-cols-3 gap-2" role="group" aria-label="${trHtml("Appearance Theme")}">
            ${[
              { id: 'system', label: tr("System"), icon: 'brightness_auto' },
              { id: 'light', label: tr("Light"), icon: 'light_mode' },
              { id: 'dark', label: tr("Dark"), icon: 'dark_mode' }
            ].map(t => `
              <button 
                type="button"
                id="settings-theme-${t.id}" aria-pressed="${prefs.theme === t.id}" onclick="window.setAppTheme(${htmlJsArg(t.id)})"
                class="p-3 rounded-xl border flex flex-col items-center justify-center gap-1.5 transition-all ${
                  prefs.theme === t.id 
                    ? 'bg-primary text-white border-primary shadow-xs font-bold' 
                    : 'bg-surface-container-low dark:bg-dark-surface-card-high border-outline-variant/30 text-ui-text hover:border-primary'
                }"
              >
                <span class="material-symbols-outlined text-[20px]" aria-hidden="true">${t.icon}</span>
                <span class="text-xs">${t.label}</span>
              </button>
            `).join('')}
          </div>
        </div>

        <!-- Preferred Measurement Units Card -->
        <div class="bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl p-4 border border-outline-variant/30 shadow-ambient flex flex-col gap-3.5">
          <span class="font-heading font-bold text-xs uppercase tracking-wider text-ui-muted">
            ${trHtml("Preferred Units")}
          </span>

          <!-- Weight Unit -->
          <div class="settings-row flex items-center justify-between py-1">
            <div>
              <span class="text-xs font-semibold text-ui-text block">${trHtml("Body Weight")}</span>
              <span class="text-xs text-ui-muted block">${trHtml("Diary, history & goals")}</span>
            </div>

            <div class="settings-segment flex rounded-xl bg-surface-container-low dark:bg-dark-surface-card-high border border-outline-variant/30 p-0.5" role="group" aria-label="${trHtml("Body Weight")}">
              <button 
                type="button"
                id="settings-weightUnit-kg" aria-pressed="${prefs.weightUnit === 'kg'}" onclick="window.setAppWeightUnit('kg')"
                class="px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${prefs.weightUnit === 'kg' ? 'bg-primary text-white shadow-xs' : 'text-on-surface-variant'}"
              >
                ${trHtml("Kilograms (kg)")}
              </button>
              <button 
                type="button"
                id="settings-weightUnit-lb" aria-pressed="${prefs.weightUnit === 'lb'}" onclick="window.setAppWeightUnit('lb')"
                class="px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${prefs.weightUnit === 'lb' ? 'bg-primary text-white shadow-xs' : 'text-on-surface-variant'}"
              >
                ${trHtml("Pounds (lb)")}
              </button>
            </div>
          </div>

          <!-- Food Mass Unit -->
          <div class="settings-row flex items-center justify-between py-1 border-t border-outline-variant/20 pt-2.5">
            <div>
              <span class="text-xs font-semibold text-ui-text block">${trHtml("Food Portion Mass")}</span>
              <span class="text-xs text-ui-muted block">${trHtml("Grams vs Ounces")}</span>
            </div>

            <div class="settings-segment flex rounded-xl bg-surface-container-low dark:bg-dark-surface-card-high border border-outline-variant/30 p-0.5" role="group" aria-label="${trHtml("Food Portion Mass")}">
              <button 
                type="button"
                id="settings-preferredMassUnit-g" aria-pressed="${prefs.preferredMassUnit === 'g'}" onclick="window.setAppMassUnit('g')"
                class="px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${prefs.preferredMassUnit === 'g' ? 'bg-primary text-white shadow-xs' : 'text-on-surface-variant'}"
              >
                ${trHtml("Grams (g)")}
              </button>
              <button 
                type="button"
                id="settings-preferredMassUnit-oz" aria-pressed="${prefs.preferredMassUnit === 'oz'}" onclick="window.setAppMassUnit('oz')"
                class="px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${prefs.preferredMassUnit === 'oz' ? 'bg-primary text-white shadow-xs' : 'text-on-surface-variant'}"
              >
                ${trHtml("Ounces (oz)")}
              </button>
            </div>
          </div>

          <!-- Food Volume Unit -->
          <div class="settings-row flex items-center justify-between py-1 border-t border-outline-variant/20 pt-2.5">
            <div>
              <span class="text-xs font-semibold text-ui-text block">${trHtml("Food Portion Volume")}</span>
              <span class="text-xs text-ui-muted block">${trHtml("Milliliters vs Cups")}</span>
            </div>

            <div class="settings-segment flex rounded-xl bg-surface-container-low dark:bg-dark-surface-card-high border border-outline-variant/30 p-0.5" role="group" aria-label="${trHtml("Food Portion Volume")}">
              <button 
                type="button"
                id="settings-preferredVolumeUnit-ml" aria-pressed="${prefs.preferredVolumeUnit === 'ml'}" onclick="window.setAppVolumeUnit('ml')"
                class="px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${prefs.preferredVolumeUnit === 'ml' ? 'bg-primary text-white shadow-xs' : 'text-on-surface-variant'}"
              >
                ${trHtml("Milliliters (ml)")}
              </button>
              <button 
                type="button"
                id="settings-preferredVolumeUnit-cup" aria-pressed="${prefs.preferredVolumeUnit === 'cup'}" onclick="window.setAppVolumeUnit('cup')"
                class="px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${prefs.preferredVolumeUnit === 'cup' ? 'bg-primary text-white shadow-xs' : 'text-on-surface-variant'}"
              >
                ${trHtml("Cups")}
              </button>
            </div>
          </div>

        </div>

        <!-- Regional & Calendar Settings Card -->
        <div class="bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl p-4 border border-outline-variant/30 shadow-ambient flex flex-col gap-3.5">
          <span class="font-heading font-bold text-xs uppercase tracking-wider text-ui-muted">
            ${trHtml("Regional & Calendar")}
          </span>

          <!-- Week Starts On -->
          <div class="settings-row flex items-center justify-between py-1">
            <div>
              <span class="text-xs font-semibold text-ui-text block">${trHtml("Week Starts On")}</span>
              <span class="text-xs text-ui-muted block">${trHtml("Diary weekly strip anchor")}</span>
            </div>

            <div class="settings-segment flex rounded-xl bg-surface-container-low dark:bg-dark-surface-card-high border border-outline-variant/30 p-0.5" role="group" aria-label="${trHtml("Week Starts On")}">
              <button 
                type="button"
                id="settings-weekStart-monday" aria-pressed="${prefs.weekStart === 'monday'}" onclick="window.setAppWeekStart('monday')"
                class="px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${prefs.weekStart === 'monday' ? 'bg-primary text-white shadow-xs' : 'text-on-surface-variant'}"
              >
                ${trHtml("Monday")}
              </button>
              <button 
                type="button"
                id="settings-weekStart-sunday" aria-pressed="${prefs.weekStart === 'sunday'}" onclick="window.setAppWeekStart('sunday')"
                class="px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${prefs.weekStart === 'sunday' ? 'bg-primary text-white shadow-xs' : 'text-on-surface-variant'}"
              >
                ${trHtml("Sunday")}
              </button>
            </div>
          </div>

          <!-- Language Selector -->
          <div class="settings-row flex items-center justify-between py-1 border-t border-outline-variant/20 pt-2.5">
            <div>
              <span class="text-xs font-semibold text-ui-text block">${trHtml("Interface Language")}</span>
              <span class="text-xs text-ui-muted block">${trHtml("Current active language")}</span>
            </div>

            <select 
              id="app-language-select" aria-label="${trHtml("Interface Language")}"
              onchange="window.setAppLanguage(this.value)"
              class="ui-field settings-language px-3 py-2 font-bold"
            >
              <option value="en" ${prefs.language === 'en' ? 'selected' : ''}>${trHtml("English")}</option>
              <option value="th" ${prefs.language === 'th' ? 'selected' : ''}>${trHtml("Thai")}</option>
            </select>
          </div>

        </div>

        <!-- Accessibility & System Behavior Card -->
        <div class="bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl p-4 border border-outline-variant/30 shadow-ambient flex flex-col gap-3.5">
          <span class="font-heading font-bold text-xs uppercase tracking-wider text-ui-muted">
            ${trHtml("Accessibility & Device")}
          </span>

          <!-- Reduce Motion -->
          <div class="settings-row flex items-center justify-between py-1">
            <div>
              <span class="text-xs font-semibold text-ui-text block">${trHtml("Reduce Motion")}</span>
              <span class="text-xs text-ui-muted block">${trHtml("Minimize transitional animations")}</span>
            </div>

            <button 
              type="button"
              id="settings-reduce-motion" role="switch" aria-checked="${prefs.reduceMotion}" aria-label="${trHtml("Reduce Motion")}"
              onclick="window.toggleAppReduceMotion()" class="settings-switch"
            >
              <span class="settings-switch-track ${prefs.reduceMotion ? 'is-on' : ''}" aria-hidden="true"><span class="settings-switch-knob"></span></span>
            </button>
          </div>

          <!-- Haptic Feedback -->
          <div class="settings-row flex items-center justify-between py-1 border-t border-outline-variant/20 pt-2.5">
            <div>
              <span class="text-xs font-semibold text-ui-text block">${trHtml("Haptic Feedback")}</span>
              <span class="text-xs text-ui-muted block">${trHtml("Tactile response on button actions")}</span>
            </div>

            <button 
              type="button"
              id="settings-haptic" role="switch" aria-checked="${prefs.hapticFeedback}" aria-label="${trHtml("Haptic Feedback")}"
              onclick="window.toggleAppHapticFeedback()" class="settings-switch"
            >
              <span class="settings-switch-track ${prefs.hapticFeedback ? 'is-on' : ''}" aria-hidden="true"><span class="settings-switch-knob"></span></span>
            </button>
          </div>

          ${getFoodAnalysisBackend()?.library ? `
          <!-- Dish Recognition -->
          <div class="settings-row flex items-center justify-between py-1 border-t border-outline-variant/20 pt-2.5">
            <div class="flex-1">
              <span class="text-xs font-semibold text-ui-text block">${trHtml("Recognise dishes on this phone")}</span>
              <span class="text-xs text-ui-muted block">${trHtml("Downloads a {0} MB dish recogniser once from Hugging Face. When off, photos go to the NutriAI server instead.", FOOD_RECOGNISER_DOWNLOAD_MB)}</span>
            </div>

            <button
              type="button"
              id="settings-food-recognition" role="switch" aria-checked="${prefs.onDeviceFoodRecognition}" aria-label="${trHtml("Recognise dishes on this phone")}"
              onclick="window.toggleOnDeviceFoodRecognition()" class="settings-switch"
            >
              <span class="settings-switch-track ${prefs.onDeviceFoodRecognition ? 'is-on' : ''}" aria-hidden="true"><span class="settings-switch-knob"></span></span>
            </button>
          </div>` : ''}

        </div>

        <!-- Reset Local Preferences -->
        <div class="pt-2">
          <button 
            type="button" 
            onclick="window.confirmResetPreferences()"
            class="nutrition-secondary-button ui-secondary-button w-full"
          >
            ${trHtml("Reset Preferences to Default")}
          </button>
        </div>

      </main>

    </div>
  `;
}
