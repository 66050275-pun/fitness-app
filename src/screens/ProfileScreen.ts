import { ACTIVITY_MULTIPLIERS } from '../utils/goalCalculations.ts';
import { tr, trHtml, getLocale } from '../i18n/index.ts';
/**
 * Main Profile & Settings Screen
 * 
 * Replaces old hard-coded layout with a modular menu-based Information Architecture:
 * - Profile Header with NutriAI placeholder avatar & display name
 * - SECTION A: YOUR PROFILE (Personal Info, Goals, History, Schedule, Health Apps, Settings)
 * - SECTION B: NUTRIAI (What's New, Feedback, Rate, Share, Suggest Feature)
 * - SECTION C: HELP & LEGAL (Help Center, Terms, Privacy, Marketing Consent, Disclaimer)
 * - SECTION D: DATA & ACCOUNT (Data & Privacy, Local Account Status)
 */

import { store } from '../store/appState';
import { renderProfileMenuSection } from '../components/Profile/ProfileMenuSection';
import { renderProfileMenuRow } from '../components/Profile/ProfileMenuRow';
import { APP_METADATA } from '../data/appConfig';
import { isBillingAvailable } from '../services/streamlitFoodAnalysis';
import { formatWeight } from '../utils/unitConversions';
import { escapeHtml } from '../utils/sanitize';
import { renderPlateHead } from '../components/Navigation/PlateHeader.ts';
import { renderTargetPlate } from '../components/Plate/platePages.ts';
import { isPlateLook } from '../utils/look.ts';
import { renderDataSources } from '../components/Food/FoodSourceNote.ts';

export function renderProfileScreen(): string {
  const state = store.getState();
  const profile = state.userProfile;
  const prefs = state.userPreferences;
  const unit = prefs?.weightUnit || 'kg';

  const hasName = !!(profile?.displayName && profile.displayName.trim());
  const displayName = hasName ? profile.displayName.trim() : tr("Set up your profile");
  
  let goalLabel = tr("No goal set");
  if (profile?.dietProgram === 'mini_cut') goalLabel = tr('Mini Cut');
  else if (profile?.dietProgram === 'lean_bulk') goalLabel = tr('Lean Bulk');
  else if (profile?.weightGoalType === 'lose') goalLabel = tr('Cut');
  else if (profile?.weightGoalType === 'maintain') goalLabel = tr('Maintain');
  else if (profile?.weightGoalType === 'gain') goalLabel = tr('Bulk');

  const calorieTarget = state.calorieTarget || 2100;
  const weightCount = state.weightHistory?.length || 0;
  const scheduleActive = state.eatingSchedule?.enabled || false;
  const currentWeightFormatted = formatWeight(profile?.currentWeightKg, unit);
  const themeLabel = (prefs?.theme ? tr(prefs.theme.charAt(0).toUpperCase() + prefs.theme.slice(1)) : tr("System"));
  const activityLabel = profile?.activityLevel ? ACTIVITY_MULTIPLIERS[profile.activityLevel]?.label || tr('Moderately Active') : tr("Moderate");
  const profileImageUrl = state.profileImageUrl;

  // Initials for avatar placeholder
  let initials = 'NA';
  if (hasName) {
    const parts = displayName.split(/\s+/);
    initials = parts.length > 1 ? (parts[0][0] + parts[1][0]).toUpperCase() : parts[0].slice(0, 2).toUpperCase();
  }

  // Section A Rows
  const sectionARows = [
    renderProfileMenuRow({
      id: 'personal-info',
      label: tr("Personal Information"),
      description: currentWeightFormatted !== '--' ? tr("Weight: {0}", currentWeightFormatted) : tr("Profile & biometric details"),
      icon: 'person',
      status: isPlateLook() && currentWeightFormatted !== '--' ? currentWeightFormatted : undefined,
      action: "window.openProfileSubpage('personal_info')"
    }),
    renderProfileMenuRow({
      id: 'weight-goal',
      label: tr("Goal Settings"),
      description: goalLabel,
      icon: 'flag',
      status: goalLabel,
      action: "window.openProfileSubpage('weight_goal')"
    }),
    renderProfileMenuRow({
      id: 'nutrition-goals',
      label: tr("Nutrition Goals"),
      description: tr("{0} kcal target", calorieTarget.toLocaleString(getLocale())),
      icon: 'ads_click',
      status: tr("{0} kcal", calorieTarget),
      action: "window.openProfileSubpage('nutrition_goals')"
    }),
    renderProfileMenuRow({
      id: 'activity-level',
      label: tr("Activity Level"),
      description: tr("Daily expenditure multiplier"),
      icon: 'fitness_center',
      status: activityLabel,
      action: "window.openProfileSubpage('activity_level')"
    }),
    renderProfileMenuRow({
      id: 'weight-history',
      label: tr("Weight History"),
      description: tr("{0} recorded measurement{1}", weightCount, weightCount !== 1 ? 's' : ''),
      icon: 'monitoring',
      status: isPlateLook() ? tr("{0} times", weightCount) : `${weightCount}`,
      action: "window.openProfileSubpage('weight_history')"
    }),
    renderProfileMenuRow({
      id: 'eating-schedule',
      label: tr("Eating Schedule"),
      description: tr("Intermittent eating & fasting window"),
      icon: 'hourglass_empty',
      status: scheduleActive ? tr("Active") : tr("Off"),
      action: "window.openProfileSubpage('eating_schedule')"
    }),
    renderProfileMenuRow({
      id: 'health-connections',
      label: tr("Connected Health Apps"),
      description: tr("Google Health Connect integration"),
      icon: 'health_and_safety',
      status: tr("Coming soon"),
      action: "window.openProfileSubpage('health_connections')"
    }),
    renderProfileMenuRow({
      id: 'app-settings',
      label: tr("App Settings"),
      description: tr("Theme, units, week start & accessibility"),
      icon: 'settings',
      status: themeLabel,
      action: "window.openProfileSubpage('app_settings')"
    })
  ].join('');

  // Section B Rows
  const sectionBRows = [
    renderProfileMenuRow({
      id: 'whats-new',
      label: tr("What's New"),
      description: tr("Release highlights for v{0}", APP_METADATA.version),
      icon: 'new_releases',
      status: `v${APP_METADATA.version}`,
      action: "window.openProfileSubpage('whats_new')"
    }),
    renderProfileMenuRow({
      id: 'send-feedback',
      label: tr("Send Feedback"),
      description: tr("Report an issue or send suggestions"),
      icon: 'feedback',
      action: "window.openProfileSubpage('feedback')"
    }),
    renderProfileMenuRow({
      id: 'suggest-feature',
      label: tr("Suggest a Feature"),
      description: tr("Request new nutritional tools"),
      icon: 'lightbulb',
      action: "window.openProfileSubpage('feedback', 'Feature Request')"
    }),
    renderProfileMenuRow({
      id: 'rate-app',
      label: tr("Rate NutriAI"),
      description: tr("Review on Google Play Store"),
      icon: 'star',
      status: tr("Available after release"),
      disabled: true,
      action: ''
    }),
    renderProfileMenuRow({
      id: 'share-app',
      label: tr("Share NutriAI"),
      description: tr("Invite friends to track nutrition"),
      icon: 'share',
      action: 'window.shareNutriAI()'
    })
  ].join('');

  // Section C Rows
  const sectionCRows = [
    renderProfileMenuRow({
      id: 'help-center',
      label: tr("Help Center"),
      description: tr("Frequently asked questions & guides"),
      icon: 'help',
      action: "window.openProfileSubpage('help_center')"
    }),
    renderProfileMenuRow({
      id: 'terms-of-use',
      label: tr("Terms of Use"),
      description: tr("Provisional draft terms"),
      icon: 'description',
      status: tr("Draft"),
      action: "window.openProfileSubpage('terms_of_use')"
    }),
    renderProfileMenuRow({
      id: 'privacy-policy',
      label: tr("Privacy Policy"),
      description: tr("On-device data storage policy"),
      icon: 'shield',
      status: tr("Draft"),
      action: "window.openProfileSubpage('privacy_policy')"
    }),
    renderProfileMenuRow({
      id: 'marketing-consent',
      label: tr("Marketing Consent"),
      description: tr("Promotional communications preference"),
      icon: 'check_box',
      status: prefs?.marketingConsent ? tr("Opted In") : tr("Off"),
      action: "window.openProfileSubpage('marketing_consent')"
    }),
    renderProfileMenuRow({
      id: 'health-disclaimer',
      label: tr("Health Disclaimer"),
      description: tr("Important medical advisory notice"),
      icon: 'health_and_safety',
      action: "window.openProfileSubpage('health_disclaimer')"
    })
  ].join('');

  // Near the top, because people look at their balance often. Only while credits are switched on.
  const creditsRow = isBillingAvailable() ? renderProfileMenuRow({
    id: 'ai-credits',
    label: tr("AI credits"),
    description: tr("Balance, history and account"),
    icon: 'toll',
    action: "window.openProfileSubpage('ai_credits')"
  }) : '';

  // Section D Rows
  const sectionDRows = [
    renderProfileMenuRow({
      id: 'data-privacy',
      label: tr("Data & Privacy"),
      description: tr("Export backup archive or delete records"),
      icon: 'privacy_tip',
      action: "window.openProfileSubpage('data_privacy')"
    })
  ].join('');

  return `
    <div class="profile-screen flex flex-col min-h-screen bg-surface dark:bg-dark-surface transition-colors">
      
      ${isPlateLook() ? renderPlateHead({ title: tr('Profile'), back: { onclick: "window.navigateApp('dashboard')", label: 'Back to Home', id: 'profile-back' },
        action: `<button type="button" class="plate-pill" onclick="window.openProfileSubpage('personal_info')">${trHtml('Edit')}</button>` }) : `<!-- Top App Bar -->
      <header class="sticky top-0 z-40 bg-surface/90 dark:bg-dark-surface/90 backdrop-blur-md px-screen-gutter pt-4 pb-3 flex items-center justify-between border-b border-outline-variant/20">
        <div class="flex items-center gap-2">
          <button 
            type="button"
            onclick="window.navigateApp('dashboard')" 
            aria-label="${trHtml("Back to Home")}"
            id="profile-back" class="ui-icon-button shrink-0"
          >
            <span class="material-symbols-outlined" aria-hidden="true">arrow_back</span>
          </button>
          <h1 class="font-heading font-bold text-lg text-on-surface dark:text-white">${trHtml("Profile")}</h1>
        </div>

        <button 
          type="button"
          onclick="window.openProfileSubpage('personal_info')" 
          class="nutrition-secondary-button ui-secondary-button"
        >
          ${trHtml("Edit Profile")}
        </button>
      </header>`}

      <!-- Main Canvas -->
      <main class="px-screen-gutter flex flex-col gap-5 pt-4">
        
        <!-- 1. Profile Header / Identity Card -->
        ${isPlateLook() ? `${renderTargetPlate(store.getEffectiveNutritionGoals(), displayName, goalLabel)}
        <div class="plate-photo-row"><input id="profile-photo-input" type="file" accept="image/jpeg,image/png,image/webp" class="sr-only" onchange="window.handleProfilePhotoSelected(this)">
          <button type="button" onclick="document.getElementById('profile-photo-input')?.click()">${profileImageUrl ? `<img src="${escapeHtml(profileImageUrl)}" width="32" height="32" alt="">${trHtml('Change profile photo')}` : trHtml('Add a profile photo')}</button>
          ${profileImageUrl ? `<button type="button" onclick="window.removeProfilePhoto()">${trHtml('Remove photo')}</button>` : ''}</div>` : `
        <section class="bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl p-4 border border-outline-variant/30 shadow-ambient flex items-center justify-between gap-3">
          <div class="flex items-center gap-3.5 min-w-0">
            <button type="button" onclick="document.getElementById('profile-photo-input')?.click()" aria-label="${trHtml("Change profile photo")}" class="relative w-14 h-14 overflow-hidden rounded-full bg-gradient-to-tr from-primary to-primary-container text-on-primary flex items-center justify-center shadow-md border-2 border-surface dark:border-dark-surface shrink-0 cursor-pointer hover:scale-105 transition-transform">
              ${profileImageUrl ? `<img src="${escapeHtml(profileImageUrl)}" class="w-full h-full object-cover" alt="${trHtml("Profile photo")}">` : `<span class="font-heading font-extrabold text-base tracking-wider select-none">${escapeHtml(initials)}</span>`}
              <span class="absolute bottom-0 right-0 w-3.5 h-3.5 rounded-full bg-primary ring-2 ring-surface dark:ring-dark-surface flex items-center justify-center">
                <span class="material-symbols-outlined text-[11px] text-white">edit</span>
              </span>
            </button>
            <input id="profile-photo-input" type="file" accept="image/jpeg,image/png,image/webp" class="sr-only" onchange="window.handleProfilePhotoSelected(this)">

            <!-- Identity Info -->
            <div class="flex flex-col min-w-0">
              <h2 class="font-heading font-extrabold text-base text-on-surface dark:text-white leading-tight break-words">
                ${escapeHtml(displayName)}
              </h2>
              <div class="flex items-center gap-1.5 mt-1 flex-wrap">
                <span class="px-2 py-0.5 rounded-full bg-primary/10 text-primary dark:text-primary-container text-[11px] font-bold">
                  ${escapeHtml(goalLabel)}
                </span>
                <span class="text-xs text-ui-muted">
                  ${trHtml("• Local Profile")}
                </span>
              </div>
              ${profileImageUrl ? `<button type="button" onclick="window.removeProfilePhoto()" class="mt-1.5 text-xs font-bold text-error text-left">${trHtml("Remove photo")}</button>` : ''}
            </div>
          </div>

          <button 
            type="button" 
            onclick="window.openProfileSubpage('personal_info')"
            aria-label="${trHtml("Edit Profile")}"
            class="ui-icon-button shrink-0"
          >
            <span class="material-symbols-outlined" aria-hidden="true">chevron_right</span>
          </button>
        </section>`}

        ${creditsRow ? renderProfileMenuSection({ id: 'section-ai-credits', rowsHtml: creditsRow }) : ''}

        <!-- 2. SECTION A — YOUR PROFILE -->
        ${renderProfileMenuSection({
          id: 'section-your-profile',
          title: tr("Your Profile"),
          description: tr("Personal biometrics, nutrition targets, and schedules"),
          rowsHtml: sectionARows
        })}

        <!-- 3. SECTION B — NUTRIAI -->
        ${renderProfileMenuSection({
          id: 'section-nutriai',
          title: 'NutriAI',
          description: tr("App updates, community feedback, and sharing"),
          rowsHtml: sectionBRows
        })}

        <!-- 4. SECTION C — HELP & LEGAL -->
        ${renderProfileMenuSection({
          id: 'section-help-legal',
          title: tr("Help & Legal"),
          description: tr("Guides, policies, consent, and disclaimers"),
          rowsHtml: sectionCRows
        })}

        <!-- 5. SECTION D — DATA & ACCOUNT -->
        ${renderProfileMenuSection({
          id: 'section-data-account',
          title: tr("Data & Account"),
          description: tr("Device storage and cloud readiness"),
          rowsHtml: sectionDRows
        })}

        <!-- Account Status Card -->
        <div class="bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl p-4 border border-outline-variant/30 shadow-ambient flex flex-col gap-3">
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2.5">
              <span class="material-symbols-outlined text-[20px] text-primary">cloud_off</span>
              <div>
                <span class="font-heading font-bold text-xs text-on-surface dark:text-white block">
                  ${trHtml("Your health data stays on this device")}
                </span>
                <span class="text-xs text-ui-muted block mt-0.5">
                  ${trHtml("Encrypted, with or without an account. An account is optional and only for AI credits.")}
                </span>
              </div>
            </div>

            <span class="shrink-0 whitespace-nowrap px-2 py-0.5 rounded-full text-[11px] font-bold bg-surface-container-low dark:bg-dark-surface-card-high text-on-surface-variant border border-outline-variant/30">
              ${trHtml("Offline")}
            </span>
          </div>

          <button 
            type="button" 
            disabled 
            class="w-full py-2.5 rounded-xl bg-surface-container-low dark:bg-dark-surface-card-high text-ui-muted border border-outline-variant/30 text-xs font-bold cursor-not-allowed text-center"
          >
            ${trHtml("Cloud Account Sync • Coming Soon")}
          </button>
        </div>

        <div class="bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl p-4 border border-outline-variant/30 shadow-ambient">
          ${renderDataSources()}
        </div>

        <!-- App Metadata Footer -->
        <footer class="text-center py-4 flex flex-col gap-0.5 select-none">
          <p class="text-xs font-semibold text-ui-muted">
            ${trHtml("NutriAI for Android • Version")} ${APP_METADATA.version} ${trHtml("(Build")} ${APP_METADATA.build})
          </p>
          <p class="text-xs text-ui-muted">
            ${trHtml("Vital Intelligence • On-Device Engine")}
          </p>
        </footer>

      </main>

    </div>
  `;
}
