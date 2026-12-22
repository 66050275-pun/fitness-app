import { trHtml, translatedLabel, tr } from '../i18n/index.ts';
import { escapeHtml } from '../utils/sanitize.ts';
import { htmlJsArg } from '../utils/sanitize.ts';
import { store } from '../store/appState';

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
