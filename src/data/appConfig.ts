import { tr } from '../i18n/index.ts';
import { formatReleaseDate } from '../utils/releaseDate.ts';
import { LATEST_RELEASE } from './changelog.ts';
/**
 * Application Configuration & Content Data
 * 
 * Centralized metadata for:
 * - App version & release information
 * - Changelog / What's New (kept in ./changelog.ts and re-exported here)
 * - Help Center FAQs (Accordion)
 * - Legal Document texts (Draft state)
 */

export { CHANGELOG, LATEST_RELEASE, type ChangelogEntry } from './changelog.ts';

export interface FaqItem {
  id: string;
  question: string;
  answer: string;
  category: string;
}

export interface LegalDocument {
  id: string;
  title: string;
  status: 'draft' | 'published';
  lastUpdated: string;
  summary: string;
  sections: { title: string; content: string }[];
}

export const APP_METADATA = {
  name: 'NutriAI',
  get version() { return LATEST_RELEASE.version; },
  get build() { return String(LATEST_RELEASE.build); },
  get platform() { return tr("Android (Capacitor Native)"); },
  get releaseDate() { return formatReleaseDate(LATEST_RELEASE.date); },
  supportEmail: 'support@nutriai.app',
  playStoreListingAvailable: false,
  publicShareUrl: ''
} as const;

export const HELP_CENTER_FAQS: FaqItem[] = [
  {
    id: 'faq-food-logging',
    category: 'Logging',
    get question() { return tr("How does food logging work in NutriAI?"); },
    get answer() { return tr("Log meals using the food catalog, custom foods, Quick Log, or a photo when AI analysis is available. Photos are sent for analysis only with your consent. Review the estimated portion and nutrients before saving a meal."); }
  },
  {
    id: 'faq-macro-calculations',
    category: 'Nutrition',
    get question() { return tr("How do nutrition and calorie calculations work?"); },
    get answer() { return tr("NutriAI utilizes standard physiological energy density factors: 4 kcal per gram of protein, 4 kcal per gram of carbohydrate, and 9 kcal per gram of fat. When creating or editing foods, you can calculate calories directly from macronutrients to ensure numerical consistency."); }
  },
  {
    id: 'faq-micronutrient-coverage',
    category: 'Micronutrients',
    get question() { return tr("How does micronutrient coverage work?"); },
    get answer() { return tr("Micronutrient summaries use the nutrient values recorded for meals, including AI estimates when available. Missing values are not counted as zero. Coverage shows how much of your logged food has reported nutrient data."); }
  },
  {
    id: 'faq-workout-history',
    category: 'Fitness',
    get question() { return tr("How does workout history and PR tracking work?"); },
    get answer() { return tr("Workouts are recorded with individual exercises, sets, repetitions, and weights. The system automatically inspects your completed sets to identify all-time Personal Records (PRs) by maximum weight and calculated one-rep max."); }
  },
  {
    id: 'faq-local-data',
    category: 'Data & Privacy',
    get question() { return tr("Where is my data stored?"); },
    get answer() { return tr("Your logs, profile, feedback drafts and profile photo are saved in an encrypted browser vault protected by your PIN. Hosting services receive normal page requests and network metadata. Export an encrypted backup from Data & Privacy; there is no PIN recovery or automatic device sync.") + ' ' + tr("An account is optional and only for AI credits."); }
  },
  {
    id: 'faq-scanner-estimates',
    category: 'Scanner',
    get question() { return tr("Why are scanned nutritional values estimates?"); },
    get answer() { return tr("Visual AI food scanning estimates portion sizes and ingredients based on photographic appearance. Prepared meals vary significantly in cooking oils, sauces, and actual density, so scanned items should be treated as nutritional estimates rather than certified laboratory analyses."); }
  }
];

export const TERMS_OF_USE_DOC: LegalDocument = {
  id: 'terms_of_use',
  get title() { return tr("Terms of Use"); },
  status: 'draft',
  lastUpdated: 'December 2026',
  get summary() { return tr("Draft legal terms. Not yet finalized for commercial release."); },
  sections: [
    {
      get title() { return tr("1. Acceptance of Terms"); },
      get content() { return tr("NutriAI is currently provided as a local personal nutrition and fitness tracking application. By using this application, you agree to these provisional draft terms."); }
    },
    {
      get title() { return tr("2. General Informational Use"); },
      get content() { return tr("All calculations, micronutrient analyses, calorie counts, and workout logs are intended for general personal wellness tracking and educational purposes only."); }
    },
    {
      get title() { return tr("3. Local Storage & Responsibility"); },
      get content() { return tr("Because your diary and health data are only on your device, you are responsible for maintaining backups using the built-in encrypted backup feature in Data & Privacy."); }
    }
  ]
};

export const PRIVACY_POLICY_DOC: LegalDocument = {
  id: 'privacy_policy',
  get title() { return tr("Privacy Policy"); },
  status: 'draft',
  lastUpdated: 'December 2026',
  get summary() { return tr("Draft privacy notice for the current public test build."); },
  sections: [
    {
      get title() { return tr("1. On-Device Data Storage"); },
      get content() { return tr("Your diary, body data and goals stay encrypted on this device, with or without an account. The key comes from your PIN, which is never saved or sent. Data is decrypted in memory while the app is unlocked. An account is optional and only for AI credits. With one, the server holds your email, the sign-in method and its ID, your credit balance, and for each scan the time, a random job number, the credits used and how it ended. That shows when you used AI, not what you ate. No photo, dish or body data is kept with it."); }
    },
    {
      get title() { return tr("2. Zero Telemetry & Tracking"); },
      get content() { return tr("We do not employ third-party behavioral trackers, advertising pixels, or telemetry SDKs, and the app makes no analytics requests. Only if you open AI credits or link an account there, the app talks to our credits service: about signing in, your email, your balance, and a random job number for each scan. It sends no health data there. Hosting services handle page requests and network metadata. Public source code does not publish the browser vault. This does not protect against a compromised device, malicious browser extension, or malicious future app update while unlocked."); }
    },
    {
      get title() { return tr("3. User Rights & Data Deletion"); },
      get content() { return tr("You retain complete ownership of your data. You may export your complete data as a JSON file or delete individual data sections (meals, workouts, weights) or all local data at any time. An account for AI credits is deleted separately, in AI credits."); }
    }
  ]
};

export const HEALTH_DISCLAIMER_DOC: LegalDocument = {
  id: 'health_disclaimer',
  get title() { return tr("Health Disclaimer"); },
  status: 'draft',
  lastUpdated: 'September 2026',
  get summary() { return tr("Important medical and health notice for all NutriAI users."); },
  sections: [
    {
      get title() { return tr("Not Medical Advice"); },
      get content() { return tr("NutriAI provides general nutrition and fitness information. It is not a substitute for professional medical advice, diagnosis, or treatment."); }
    },
    {
      get title() { return tr("Consultation with Healthcare Professionals"); },
      get content() { return tr("Always seek the advice of your physician, registered dietitian, or other qualified health provider with any questions you may have regarding a medical condition, weight management goals, or physical exercise program."); }
    },
    {
      get title() { return tr("Emergency Situations"); },
      get content() { return tr("If you think you may have a medical emergency, call your doctor or local emergency services immediately."); }
    }
  ]
};
