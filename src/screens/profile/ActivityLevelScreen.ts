import { tr, trHtml } from '../../i18n/index.ts';
import { htmlJsArg } from '../../utils/sanitize.ts';
import { calculateProfileTargets } from '../../utils/profileTargets.ts';
/**
 * Activity Level Sub-Screen
 * 
 * Manages:
 * - 5 Activity Tiers with descriptive explanations
 * - User selection without silent target overwrite
 * - Caloric suggestion preview with explicit opt-in confirmation
 */

import { store } from '../../store/appState';
import { formatDisplayNumber } from '../../utils/safeNumbers.ts';
import { renderSubjectPlate } from '../../components/Plate/platePages.ts';
import { isPlateLook } from '../../utils/look.ts';
import type { ActivityLevel } from '../../types/index.ts';
import { foldNote } from '../../components/Plate/plateFold.ts';

interface ActivityOption {
  level: ActivityLevel;
  title: string;
  description: string;
}

const ACTIVITY_OPTIONS: ActivityOption[] = [
  {
    level: 'sedentary',
    title: 'Sedentary',
    description: 'Little or no regular exercise. Mostly sitting at desk or resting.'
  },
  {
    level: 'light',
    title: 'Lightly Active',
    description: 'Light exercise or active hobbies 1 to 3 days per week.'
  },
  {
    level: 'moderate',
    title: 'Moderately Active',
    description: 'Moderate physical training or cardio sports 3 to 5 days per week.'
  },
  {
    level: 'very_active',
    title: 'Very Active',
    description: 'Hard exercise, heavy strength training, or sports 6 to 7 days per week.'
  },
  {
    level: 'athlete',
    title: 'Athlete / Highly Active',
    description: 'Extremely rigorous training, professional sports, or intense physical manual labor.'
  }
];

export function renderActivityLevelScreen(): string {
  const state = store.getState();
  const profile = state.userProfile;
  const currentLevel = profile?.activityLevel ?? null;
  const currentTarget = state.calorieTarget;
  const current = ACTIVITY_OPTIONS.find(option => option.level === currentLevel);
  // The same calculation that runs on save, so a tier never shows a number it will not apply.
  const targetsFor = (activityLevel: ActivityLevel) => calculateProfileTargets({ ...profile, activityLevel });
  const sample = targetsFor('moderate');
  const incomplete = 'issue' in sample && sample.issue === 'missing_profile';

  return `
    <div class="flex flex-col min-h-screen pb-16 bg-surface dark:bg-dark-surface transition-colors animate-fade-in">
      
      <!-- App Bar -->
      <header class="sticky top-0 z-40 bg-surface/90 dark:bg-dark-surface/90 backdrop-blur-md px-screen-gutter pt-4 pb-3 flex items-center justify-between border-b border-outline-variant/20">
        <div class="flex items-center gap-2">
          <button 
            type="button" 
            onclick="window.goBackFromProfileSubpage()" 
            aria-label="${trHtml("Back to Profile")}"
            class="w-9 h-9 rounded-full bg-surface-container-low dark:bg-dark-surface-card border border-outline-variant/30 flex items-center justify-center text-on-surface-variant hover:text-on-surface active:scale-95 transition-all"
          >
            <span class="material-symbols-outlined text-[20px]">arrow_back</span>
          </button>
          <h1 class="font-heading font-bold text-base text-on-surface dark:text-white">${trHtml("Activity Level")}</h1>
        </div>

        <button 
          type="button" 
          onclick="window.saveActivityLevel()"
          class="min-h-11 text-xs font-bold text-white px-4 rounded-full bg-primary hover:brightness-105 active:scale-95 transition-all shadow-xs"
        >
          ${trHtml("Save")}
        </button>
      </header>

      ${isPlateLook() ? renderSubjectPlate(formatDisplayNumber(currentTarget, 0), tr('kcal a day'), `<h2>${trHtml(current?.title ?? 'Activity Level')}</h2><p>${trHtml(current?.description ?? 'Not set')}</p>`) : ''}
      <!-- Main Canvas -->
      <main class="px-screen-gutter flex flex-col gap-4 pt-4">

        <!-- Explanation Banner -->
        ${foldNote(`<div class="p-3.5 rounded-2xl bg-surface-container-lowest dark:bg-dark-surface-card border border-outline-variant/30 flex items-start gap-3 shadow-ambient">
          <span class="material-symbols-outlined text-[20px] text-primary shrink-0 mt-0.5">fitness_center</span>
          <p class="text-xs text-ui-muted leading-relaxed">
            ${trHtml("Choose the tier that best matches your typical weekly routine. Saving a new level updates your daily targets unless you choose Keep Current.")}
          </p>
        </div>`, 'What changes when you save')}

        ${incomplete ? `<p class="px-1 text-xs text-ui-muted leading-relaxed">${trHtml('Automatic estimates need your age, height, weight and a female or male calculation profile.')}</p>` : ''}

        <!-- Activity Options List -->
        <div class="flex flex-col gap-2.5">
          ${ACTIVITY_OPTIONS.map(opt => {
            const isSelected = currentLevel === opt.level;
            const targets = targetsFor(opt.level);
            const suggestedCalories = 'issue' in targets ? null : targets.goals.calorieTarget;

            return `
              <button
                type="button"
                id="activity-card-${opt.level}"
                aria-pressed="${isSelected}"
                onclick="window.selectActivityTier(${htmlJsArg(opt.level)}, ${suggestedCalories})"
                class="w-full text-left p-4 rounded-2xl border transition-all cursor-pointer flex flex-col gap-2 ${isSelected
                    ? 'bg-primary/5 dark:bg-primary/10 border-primary ring-1 ring-primary/40 shadow-ambient' 
                    : 'bg-surface-container-lowest dark:bg-dark-surface-card border-outline-variant/30 hover:border-primary/40'}"
              >
                <div class="flex items-center justify-between gap-3">
                  <div class="min-w-0 flex flex-1 items-center gap-2.5">
                    <div class="w-7 h-7 shrink-0 rounded-full flex items-center justify-center ${isSelected ? 'bg-primary text-white' : 'bg-surface-container-low dark:bg-dark-surface-card-high text-on-surface-variant'}">
                      <span class="material-symbols-outlined text-[16px]">
                        ${isSelected ? 'check' : 'radio_button_unchecked'}
                      </span>
                    </div>
                    <span class="min-w-0 break-words font-heading font-bold text-sm text-on-surface dark:text-white">
                      ${trHtml(opt.title)}
                    </span>
                  </div>

                  <span class="max-w-[35%] text-right text-xs font-mono font-bold text-ui-muted shrink-0">
                    ${suggestedCalories === null ? isPlateLook() ? '' : trHtml('Manual target') : `~${suggestedCalories} ${trHtml("kcal")}`}
                  </span>
                </div>

                <p class="text-xs text-ui-muted pl-9 leading-relaxed">
                  ${trHtml(opt.description)}
                </p>
                ${'issue' in targets && targets.issue === 'plan_does_not_fit' ? `<p class="text-xs text-ui-muted pl-9 leading-relaxed">${trHtml('This activity estimate cannot fit your selected program. Keep your current target or review your goal settings.')}</p>` : ''}
              </button>
            `;
          }).join('')}
        </div>

        <!-- Preview & Suggestion Dialog Card -->
        <div id="activity-suggestion-card" class="hidden p-4 rounded-2xl bg-surface-container-low dark:bg-dark-surface-card-high border border-outline-variant/30 flex flex-col gap-3">
          <div class="flex items-start gap-2.5">
            <span class="material-symbols-outlined text-primary text-[20px] shrink-0 mt-0.5">lightbulb</span>
            <div>
              <span class="font-heading font-bold text-xs text-on-surface dark:text-white block">
                ${trHtml("Update Daily Calorie Target?")}
              </span>
              <p class="text-xs text-ui-muted mt-0.5 leading-relaxed" id="activity-suggestion-text">
                ${trHtml("Your current daily goal is")} <strong>${currentTarget} ${trHtml("kcal")}</strong>${trHtml(". Would you like to recalibrate it to the suggested amount?")}
              </p>
            </div>
          </div>

          <div class="flex items-center justify-end gap-2 pt-1 border-t border-outline-variant/20">
            <button 
              type="button"
              onclick="window.dismissActivitySuggestion()"
              class="min-h-11 px-3 rounded-xl border border-outline-variant/30 text-xs font-semibold text-on-surface-variant hover:bg-surface-container"
            >
              ${trHtml("Keep Current (")}${currentTarget} ${trHtml("kcal)")}
            </button>
            <button 
              type="button"
              id="apply-suggested-calorie-btn"
              onclick="window.applySuggestedCalorieTarget()"
              class="min-h-11 px-3 rounded-xl bg-primary text-white text-xs font-bold shadow-xs active:scale-95 transition-all"
            >
              ${trHtml("Apply Suggestion")}
            </button>
          </div>
        </div>

        <!-- Save Button -->
        <button 
          type="button" 
          onclick="window.saveActivityLevel()"
          class="w-full py-3 rounded-xl bg-primary text-white text-xs font-bold shadow-sm hover:brightness-105 active:scale-95 transition-all text-center mt-1"
        >
          ${trHtml("Confirm Activity Level")}
        </button>

      </main>

    </div>
  `;
}
