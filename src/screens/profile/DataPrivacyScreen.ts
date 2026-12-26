import { getLanguage, trHtml } from '../../i18n/index.ts';
/**
 * Data & Privacy Sub-Screen
 * 
 * Manages:
 * - Local storage explanation
 * - JSON Data Export
 * - Granular deletion:
 *   - Delete food history
 *   - Delete workout history
 *   - Delete weight history
 *   - Delete all local data (with typing "DELETE" requirement)
 */

import { store } from '../../store/appState';
import { getFoodAnalysisBackend } from '../../services/foodAnalysisBackend.ts';
import { escapeHtml } from '../../utils/sanitize.ts';
import { isPlateLook } from '../../utils/look.ts';
import { foldNote } from '../../components/Plate/plateFold.ts';

export function renderDataPrivacyScreen(): string {
  const state = store.getState();
  const mealCount = state.meals.length;
  const workoutCount = state.workoutHistory.length;
  const weightCount = state.weightHistory.length;
  const customFoodCount = state.customFoods.length;
  // With the shared food library on, the server's own notice says where a photo and its fingerprint go.
  const analysisBackend = getFoodAnalysisBackend();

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
          <h1 class="font-heading font-bold text-base text-on-surface dark:text-white">${trHtml("Data & Privacy")}</h1>
        </div>
        ${isPlateLook() ? `<button id="plate-lock" type="button" class="plate-pill" onclick="document.getElementById('vault-lock')?.click()"><span class="material-symbols-outlined" aria-hidden="true">lock</span>${trHtml('Lock')}</button>` : ''}
      </header>

      <!-- Main Canvas -->
      <main class="px-screen-gutter flex flex-col gap-4 pt-4">

        <div class="bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl p-5 border border-outline-variant/30 shadow-ambient flex flex-col gap-3">
          <div>
            <h2 class="font-heading font-bold text-sm text-on-surface dark:text-white">${trHtml("Goal Setup")}</h2>
            <p class="text-xs text-ui-muted mt-1">${trHtml("Review your onboarding answers or run the goal setup again. Existing history is preserved until you explicitly delete it.")}</p>
          </div>
          <button type="button" onclick="window.restartGoalSetup()" class="w-full min-h-11 px-3 rounded-xl border border-primary/30 text-primary dark:text-primary-container text-xs font-bold flex items-center justify-between">
            <span>${trHtml("Review or Restart Goal Setup")}</span><span class="material-symbols-outlined text-[18px]">chevron_right</span>
          </button>
        </div>

        <section class="bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl p-5 border border-outline-variant/30 shadow-ambient flex flex-col gap-3">
          <h2 class="font-heading font-bold text-sm text-on-surface dark:text-white">${trHtml('Food photo AI processing')}</h2>
          ${foldNote(`<p class="text-sm text-ui-muted leading-relaxed">${analysisBackend?.library
            ? `${escapeHtml(analysisBackend.photoProcessingNotice[getLanguage()])} ${trHtml('Reviewed nutrition stays in your encrypted browser vault; your profile and vault PIN are not sent for analysis.')}`
            : trHtml('When you approve AI analysis, the selected food photo passes through NutriAI’s server to Maxplus and its model service. The server does not save food photos. Provider processing and retention follow their own policies. Reviewed nutrition stays in your encrypted browser vault; your profile and vault PIN are not sent for analysis.')}</p>
          <p class="text-sm text-ui-muted leading-relaxed">${trHtml('Meal photos you add, and the photo of a scan you log, are kept encrypted on this device only.')}</p>`, 'What happens to a photo you scan')}
        </section>

        <!-- Local Storage Architecture Card -->
        <div class="bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl p-5 border border-outline-variant/30 shadow-ambient flex flex-col gap-3">
          <div class="flex items-center gap-3">
            <div class="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
              <span class="material-symbols-outlined text-[24px]">verified_user</span>
            </div>
            <div>
              <h2 class="font-heading font-bold text-sm text-on-surface dark:text-white">
                ${trHtml("Encrypted Browser Vault")}
              </h2>
              <span class="text-xs text-ui-muted block mt-0.5">
                ${trHtml("Passcode protected • Health data stays in this browser")}
              </span>
            </div>
          </div>

          ${foldNote(`<p class="text-xs text-ui-muted leading-relaxed pt-1 border-t border-outline-variant/20">
            ${trHtml("Your profile, health records, feedback drafts and photo are encrypted before they are saved in this browser. The passphrase is not saved or sent to a server. While unlocked, this app and anyone using your device can access your data. Use Lock when finished. Hosting providers still receive normal page requests and network metadata.")}
          </p>
          <p class="text-xs text-ui-muted leading-relaxed">
            ${trHtml("An account is optional and only for AI credits.")} ${trHtml("With an account, the server holds your email, the sign-in method and its ID, your credit balance, and for each scan the time, a random job number, the credits used and how it ended. That shows when you used AI, not what you ate. No photo, dish or body data is kept with it.")}
          </p>`, 'What is kept here, and what the server holds')}

          <!-- Storage Statistics Matrix -->
          <div class="grid grid-cols-2 gap-2 pt-1">
            <div class="p-2.5 rounded-xl bg-surface-container-low dark:bg-dark-surface-card-high flex items-center justify-between text-xs">
              <span class="text-ui-muted">${trHtml("Meals Logged:")}</span>
              <span class="font-bold text-on-surface dark:text-white">${mealCount}</span>
            </div>
            <div class="p-2.5 rounded-xl bg-surface-container-low dark:bg-dark-surface-card-high flex items-center justify-between text-xs">
              <span class="text-ui-muted">${trHtml("Workouts:")}</span>
              <span class="font-bold text-on-surface dark:text-white">${workoutCount}</span>
            </div>
            <div class="p-2.5 rounded-xl bg-surface-container-low dark:bg-dark-surface-card-high flex items-center justify-between text-xs">
              <span class="text-ui-muted">${trHtml("Weight Entries:")}</span>
              <span class="font-bold text-on-surface dark:text-white">${weightCount}</span>
            </div>
            <div class="p-2.5 rounded-xl bg-surface-container-low dark:bg-dark-surface-card-high flex items-center justify-between text-xs">
              <span class="text-ui-muted">${trHtml("Custom Foods:")}</span>
              <span class="font-bold text-on-surface dark:text-white">${customFoodCount}</span>
            </div>
          </div>
        </div>

        <!-- Export Data Card -->
        <div class="bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl p-5 border border-outline-variant/30 shadow-ambient flex flex-col gap-3">
          <div class="flex items-center justify-between">
            <div>
              <h2 class="font-heading font-bold text-sm text-on-surface dark:text-white">
                ${trHtml("Export Local Backup")}
              </h2>
              <span class="text-xs text-ui-muted block mt-0.5">
                ${trHtml("Download a passphrase protected archive, including your photo")}
              </span>
            </div>
            <div class="w-9 h-9 rounded-xl bg-surface-container-low dark:bg-dark-surface-card-high text-primary flex items-center justify-center">
              <span class="material-symbols-outlined text-[20px]">download</span>
            </div>
          </div>

          ${foldNote(`<p class="text-xs text-ui-muted leading-relaxed">
            ${trHtml("The backup stays encrypted with your current passphrase. Keep the passphrase separately: there is no password recovery. Restore from the unlock screen on a browser without an existing vault. Clearing browser storage, private browsing or changing the app URL can make local data unavailable.")}
          </p>`, 'No password recovery: read this before you export')}

          <details class="text-xs text-ui-muted leading-relaxed">
            <summary class="cursor-pointer py-3.5 font-semibold text-ui-text">${trHtml("Moving to a new web address?")}</summary>
            <p class="mt-2">${trHtml("Export here first. At the new address, restore the file from the unlock screen before creating a vault. Check your diary there before clearing this browser. Signing in for credits does not move your diary.")}</p>
          </details>

          <label class="flex items-start gap-3 text-xs text-ui-text" for="backup-full-photos">
            <input id="backup-full-photos" type="checkbox" class="h-5 w-5 shrink-0">
            <span><span class="font-semibold block" data-meal-photo-usage="backup"></span>
              <span class="text-ui-muted">${trHtml("Small meal photos are always in the backup. Without this, full-size photos stay on this device only.")}</span></span>
          </label>

          <button 
            type="button" 
            onclick="window.exportAppData()"
            class="w-full py-2.5 rounded-xl bg-primary text-white text-xs font-bold shadow-xs hover:brightness-105 active:scale-95 transition-all text-center flex items-center justify-center gap-1.5"
          >
            <span class="material-symbols-outlined text-[16px]">file_download</span>
            <span>${trHtml("Export Encrypted Backup")}</span>
          </button>
        </div>

        <!-- Danger Zone: Granular Deletion Card -->
        <div class="bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl p-5 border border-error/30 shadow-ambient flex flex-col gap-3.5">
          <div class="flex items-center gap-2 text-error">
            <span class="material-symbols-outlined text-[20px]">delete_forever</span>
            <span class="font-heading font-bold text-xs uppercase tracking-wider">
              ${trHtml("Data Management & Deletion")}
            </span>
          </div>

          <p class="text-xs text-ui-muted leading-relaxed">
            ${trHtml("Selectively clear specific historical records while preserving your profile, or reset all local application data. Your vault passphrase remains in use. Deletions cannot be undone; downloaded backups are not erased.")}
          </p>

          <!-- Granular Delete Buttons -->
          <div class="flex flex-col gap-2 pt-1">
            <button 
              type="button"
              onclick="window.confirmDeleteFoodHistory()"
              class="w-full py-2.5 px-3 rounded-xl border border-outline-variant/30 hover:border-error/50 text-left flex items-center justify-between text-xs font-bold text-ui-text hover:bg-error/5 transition-colors"
            >
              <span>${trHtml("Delete Food & Diary History (")}${mealCount} ${trHtml("items)")}</span>
              <span class="material-symbols-outlined text-[18px] text-error">delete</span>
            </button>

            <button 
              type="button"
              onclick="window.confirmDeleteWorkoutHistory()"
              class="w-full py-2.5 px-3 rounded-xl border border-outline-variant/30 hover:border-error/50 text-left flex items-center justify-between text-xs font-bold text-ui-text hover:bg-error/5 transition-colors"
            >
              <span>${trHtml("Delete Workout History (")}${workoutCount} ${trHtml("workouts)")}</span>
              <span class="material-symbols-outlined text-[18px] text-error">delete</span>
            </button>

            <button 
              type="button"
              onclick="window.confirmDeleteWeightHistory()"
              class="w-full py-2.5 px-3 rounded-xl border border-outline-variant/30 hover:border-error/50 text-left flex items-center justify-between text-xs font-bold text-ui-text hover:bg-error/5 transition-colors"
            >
              <span>${trHtml("Delete Weight History (")}${weightCount} ${trHtml("records)")}</span>
              <span class="material-symbols-outlined text-[18px] text-error">delete</span>
            </button>

            <button 
              type="button"
              onclick="window.confirmDeleteAllLocalData()"
              class="w-full py-2.5 px-3 rounded-xl bg-error/10 border border-error/30 text-left flex items-center justify-between text-xs font-bold text-error hover:bg-error/20 transition-colors mt-1"
            >
              <span>${trHtml("Delete All Local Data (Complete Reset)")}</span>
              <span class="material-symbols-outlined text-[18px] text-error">warning</span>
            </button>
          </div>
        </div>

      </main>

    </div>
  `;
}
