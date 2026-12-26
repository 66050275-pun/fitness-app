import { trHtml, translatedLabel, tr } from '../i18n/index.ts';
import { escapeHtml } from '../utils/sanitize.ts';
import { htmlJsArg } from '../utils/sanitize.ts';
import { store } from '../store/appState';
import { foodLabel } from '../i18n/foodLabels.ts';
import { renderSuggestionDish } from '../components/Food/PlateBits.ts';
import { renderPlateHead } from '../components/Navigation/PlateHeader.ts';
import { renderFilledIcon } from '../components/Plate/plateIcons.ts';
import { dishSize, icon, whole } from '../components/Plate/plateParts.ts';
import { isPlateLook } from '../utils/look.ts';

const SAMPLE_PROMPTS = [
  'Suggest high-protein dinner',
  'Review my macros today',
  'Pre-workout snack idea',
  'How is my hydration?'
];

const promptChip = (chip: string) =>
  `<button type="button" onclick="window.sendPrompt(${htmlJsArg(tr(chip))})" class="ui-chip">${trHtml(chip)}</button>`;

export function renderAICoachScreen(): string {
  const { chatHistory } = store.getState();
  if (isPlateLook()) return renderPlateCoach(chatHistory);

  return `
    <div class="coach-screen">
      <header class="nutrition-header coach-header">
        <button type="button" id="coach-back" onclick="window.navigateApp('dashboard')" class="ui-icon-button" aria-label="${trHtml('Back')}">
          <span class="material-symbols-outlined" aria-hidden="true">arrow_back</span>
        </button>
        <div class="coach-identity">
          <h1>${trHtml("NutriAI Coach")}</h1>
          <span class="coach-badge">${trHtml("Demo Coach")}</span>
          <p>${trHtml("Local demo replies · No AI server")}</p>
        </div>
        <button type="button" id="coach-clear" onclick="window.clearChat()" class="ui-icon-button" aria-label="${trHtml('Clear chat')}">
          <span class="material-symbols-outlined" aria-hidden="true">restart_alt</span>
        </button>
      </header>

      <main id="chat-messages-container" class="coach-messages no-scrollbar">
        ${chatHistory.map(msg => `
          <div class="coach-message ${msg.sender === 'user' ? 'is-user' : 'is-coach'}">
            <div class="coach-message-row">
              ${msg.sender === 'coach' ? `<span class="coach-avatar material-symbols-outlined" aria-hidden="true">smart_toy</span>` : ''}
              <p class="coach-bubble text-sm leading-relaxed">${escapeHtml(msg.sender === 'coach' ? translatedLabel(msg.text) : msg.text)}</p>
            </div>
            <span class="coach-time">${trHtml(msg.time)}</span>
            ${msg.actionChips && msg.actionChips.length > 0 ? `<div class="coach-replies">${msg.actionChips.map(promptChip).join('')}</div>` : ''}
          </div>
        `).join('')}
      </main>

      <div class="coach-prompts no-scrollbar" data-scroll-key="coach-prompts">${SAMPLE_PROMPTS.map(promptChip).join('')}</div>

      <footer class="coach-composer">
        <form onsubmit="event.preventDefault(); window.submitChat();">
          <button type="button" id="coach-scan-food" onclick="window.navigateApp('scanner')" class="ui-icon-button" aria-label="${trHtml('Scan food')}">
            <span class="material-symbols-outlined" aria-hidden="true">photo_camera</span>
          </button>
          <input id="chat-input" type="text" class="ui-field" autocomplete="off" enterkeyhint="send"
            aria-label="${trHtml("Ask anything about nutrition...")}" placeholder="${trHtml("Ask anything about nutrition...")}" />
          <button type="submit" id="coach-send" class="ui-icon-button coach-send" aria-label="${trHtml('Send message')}">
            <span class="material-symbols-outlined" aria-hidden="true">send</span>
          </button>
        </form>
      </footer>
    </div>
  `;
}

/** Food the user can really log now, under the last answer. */
function renderPlateIdeas(): string {
  const { userPreferences } = store.getState();
  const items = userPreferences.fillMyDaySuggestions ? store.getFillSuggestions().slice(0, 3) : [];
  if (!items.length) return '';
  return `<section class="coach-ideas" aria-labelledby="coach-ideas-title"><h2 id="coach-ideas-title" class="plate-h2">${trHtml('Ready to put on your plate')}</h2><ul class="plate-ideas">${items.map((item, i) => {
    const food = item.foodId ? store.getFoodDefinitionById(item.foodId) : undefined;
    return `<li><button id="coach-idea-${i}" type="button" style="--dish:${dishSize(item.nutrition.calories, 5.6, 70, 104)}px" onclick="window.logFillSuggestion(${htmlJsArg(item.key)})">${renderSuggestionDish(item)}<span>${escapeHtml(food ? foodLabel(food, item.name) : item.name)}</span>
      <small class="ui-number">${whole(item.nutrition.calories)} ${trHtml('kcal')}<br>${trHtml('Protein')} ${whole(item.nutrition.protein)} ${trHtml('g-short')}</small></button></li>`;
  }).join('')}</ul></section>`;
}

function renderPlateCoach(chatHistory: ReturnType<typeof store.getState>['chatHistory']): string {
  const last = chatHistory[chatHistory.length - 1];
  return `<div class="coach-screen plate-screen">
    ${renderPlateHead({ title: tr('NutriAI Coach'), note: tr('Sample coach, answers from this device'), back: { onclick: "window.navigateApp('dashboard')", label: 'Back', id: 'coach-back' },
      action: `<button type="button" id="coach-clear" onclick="window.clearChat()" class="plate-round" aria-label="${trHtml('Clear chat')}">${icon('replay')}</button>` })}
    <main id="chat-messages-container" class="coach-messages no-scrollbar">
      ${chatHistory.map(msg => `<div class="coach-message ${msg.sender === 'user' ? 'is-user' : 'is-coach'}"><p class="plate-bubble">${escapeHtml(msg.sender === 'coach' ? translatedLabel(msg.text) : msg.text)}<span class="sr-only"> ${trHtml(msg.time)}</span></p>
        ${msg === last && msg.actionChips?.length ? `<div class="coach-replies">${msg.actionChips.map(promptChip).join('')}</div>` : ''}</div>`).join('')}
      ${last?.sender === 'coach' ? renderPlateIdeas() : ''}
    </main>
    <div class="coach-prompts no-scrollbar" data-scroll-key="coach-prompts">${SAMPLE_PROMPTS.map(promptChip).join('')}</div>
    <footer class="coach-composer"><form class="plate-pill" onsubmit="event.preventDefault(); window.submitChat();">
      <button type="button" id="coach-scan-food" onclick="window.navigateApp('scanner')" aria-label="${trHtml('Scan food')}">${icon('photo_camera')}</button>
      <input id="chat-input" type="text" autocomplete="off" enterkeyhint="send" aria-label="${trHtml('Ask anything about nutrition...')}" placeholder="${trHtml('Ask about food')}" />
      <button type="submit" id="coach-send" aria-label="${trHtml('Send message')}">${renderFilledIcon('send')}</button></form></footer>
  </div>`;
}
