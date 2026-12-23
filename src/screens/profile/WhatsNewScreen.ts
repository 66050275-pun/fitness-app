import { trHtml } from '../../i18n/index.ts';
/**
 * What's New Sub-Screen
 *
 * Every release in src/data/changelog.ts, newest first: the newest one open and marked Latest,
 * the older ones folded. A re-render of this screen keeps an opened card open (ScreenTransitions).
 */

import { APP_METADATA, CHANGELOG, type ChangelogEntry } from '../../data/appConfig';
import { formatReleaseDate } from '../../utils/releaseDate';

const CARD = 'bg-surface-container-lowest dark:bg-dark-surface-card rounded-2xl border border-outline-variant/30 shadow-ambient';

function highlightList(highlights: readonly string[]): string {
  return `
    <ul class="flex flex-col gap-2">
      ${highlights.map(highlight => `
        <li class="flex items-start gap-2.5 text-xs text-ui-text">
          <span class="material-symbols-outlined text-[18px] text-primary shrink-0 mt-0.5" aria-hidden="true">check_circle</span>
          <span class="leading-relaxed min-w-0 break-words">${trHtml(highlight)}</span>
        </li>
      `).join('')}
    </ul>`;
}

function latestCard(release: ChangelogEntry): string {
  return `
    <div class="${CARD} p-5 flex flex-col gap-3">
      <div class="flex items-center justify-between gap-3 border-b border-outline-variant/20 pb-3">
        <div class="min-w-0">
          <h2 class="font-heading font-extrabold text-base text-on-surface dark:text-white break-words">
            ${trHtml(release.title)}
          </h2>
          <span class="text-xs text-ui-muted block mt-0.5">
            ${trHtml('Released {0} • Build {1}', formatReleaseDate(release.date), release.build)}
          </span>
        </div>
        <span class="shrink-0 px-2 py-0.5 rounded-lg bg-primary text-white text-[11px] font-bold">
          ${trHtml("Latest")}
        </span>
      </div>
      <div class="flex flex-col gap-2 pt-1">
        <span class="text-[11px] font-bold uppercase tracking-wider text-ui-muted">
          ${trHtml("Key Highlights")}
        </span>
        ${highlightList(release.highlights)}
      </div>
    </div>`;
}

function foldedCard(release: ChangelogEntry): string {
  const date = formatReleaseDate(release.date);
  const count = release.highlights.length;
  return `
    <details class="group ${CARD}">
      <summary class="list-none [&::-webkit-details-marker]:hidden cursor-pointer select-none rounded-2xl p-4 flex items-center gap-3 scroll-mt-[calc(var(--vault-bar-height)+5.5rem)] scroll-mb-28">
        <span class="flex-1 min-w-0 flex flex-col items-start gap-1">
          <span class="px-2.5 py-0.5 rounded-full bg-primary/10 text-primary dark:text-primary-container text-[11px] font-extrabold">v${release.version}</span>
          <span class="font-heading font-bold text-sm text-on-surface dark:text-white break-words">${trHtml(release.title)}</span>
          <span class="text-xs text-ui-muted">${count === 1
            ? trHtml('{0} • Build {1} • 1 update', date, release.build)
            : trHtml('{0} • Build {1} • {2} updates', date, release.build, count)}</span>
        </span>
        <span class="material-symbols-outlined text-[22px] text-ui-muted shrink-0 transition-transform group-open:rotate-180" aria-hidden="true">expand_more</span>
      </summary>
      <div class="px-4 pb-4">
        ${highlightList(release.highlights)}
      </div>
    </details>`;
}

export function renderWhatsNewScreen(releases: readonly ChangelogEntry[] = CHANGELOG): string {
  const [latest, ...earlier] = releases;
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
            <span class="material-symbols-outlined text-[20px]" aria-hidden="true">arrow_back</span>
          </button>
          <h1 class="font-heading font-bold text-base text-on-surface dark:text-white">${trHtml("What's New")}</h1>
        </div>

        <span class="px-2.5 py-1 rounded-full bg-primary/10 text-primary dark:text-primary-container text-[11px] font-extrabold">
          v${APP_METADATA.version}
        </span>
      </header>

      <!-- Main Canvas -->
      <main class="px-screen-gutter flex flex-col gap-4 pt-4">
        ${latestCard(latest)}
        ${earlier.length ? `
          <h2 class="ui-section-title pt-2">${trHtml('Earlier updates')}</h2>
          ${earlier.map(foldedCard).join('')}
        ` : ''}
      </main>

    </div>
  `;
}
