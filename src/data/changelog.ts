/**
 * Release history, newest first. The top entry is the app's version everywhere (APP_METADATA), and
 * package.json carries the same number. Every user-visible change adds a line here in the same commit
 * (README, "Releases and What's New").
 */

export interface ChangelogEntry {
  /** Semver, e.g. "1.7.0". */
  version: string;
  /** "YYYY-MM-DD", or "YYYY-MM" when only the month is known. */
  date: string;
  /** 100 + minor * 10 + patch for 1.x. */
  build: number;
  /** English text, also the translation key. */
  title: string;
  /** English text, also the translation keys: short lines about what the user can now do. */
  highlights: string[];
}

export const CHANGELOG: readonly ChangelogEntry[] = [
  {
    version: '1.17.0',
    date: '2026-12-28',
    build: 270,
    title: 'Log the same meal as before in one press',
    highlights: [
      'Open a breakfast, lunch, dinner or snack from the last 7 days, untick what you did not eat, and save the rest at once',
      'Home asks if this meal is the same as before while it is still empty',
    ]
  },
  {
    version: '1.16.0',
    date: '2026-12-27',
    build: 260,
    title: 'Type a whole meal as one sentence',
    highlights: [
      'Type what you ate in one sentence, check the items, and save them all at once',
      'When an amount is not clear, such as “a bit”, you choose how much it was',
    ]
  },
  {
    version: '1.15.3',
    date: '2026-12-26',
    build: 253,
    title: 'Workout calories add up',
    highlights: [
      'Deleting a workout shorter than 30 seconds no longer takes calories away from that day',
      'A workout you did for another day stays on that day after you reopen the app, and deleting it corrects that day',
    ]
  },
  {
    version: '1.15.2',
    date: '2026-12-26',
    build: 252,
    title: 'Easier to read and to press',
    highlights: [
      'Clear Draft on the feedback page empties every field',
      'The tip for your next set shows in full while you rest',
      'Quick Food Log shows what is missing below the header, and the whole date',
      'Small buttons, on/off switches and unit switches are easier to press',
      'Faint text in the classic look is clearer in light and dark',
      'Long notes, exercise names, food units and weights are no longer cut off',
      'Personal records show the weight in kg, not with a stray k',
      'Units, food makers and names of days are complete in Thai',
    ]
  },
  {
    version: '1.15.1',
    date: '2026-12-26',
    build: 251,
    title: 'Credit history and moving your diary',
    highlights: [
      'See how many credits are on hold while a food scan is in progress',
      'Learn how to move your diary to a new web address with an encrypted backup',
      'Continue your workout after the app locks, with every exercise, set and weight in place',
      'Find a workout summary you have not saved yet waiting after your passcode',
      'Deleting a workout or clearing workout history removes its burned calories from that day',
      'Scanned meals remember your selected date, let you change it on the review screen, and open the diary on that day',
      'Hidden the eating window reminder switch until real reminders are available; your saved choice is kept',
      'Going back from food screens returns to the screen you opened them from',
    ]
  },
  {
    version: '1.15.0',
    date: '2026-12-26',
    build: 250,
    title: 'Windows open from where you tap',
    highlights: [
      'The add button opens into the wheel and closes back into the button',
      'Windows grow out of what you tap and shrink back to it when they close',
    ]
  },
  {
    version: '1.14.0',
    date: '2026-12-26',
    build: 240,
    title: 'Add food in fewer steps',
    highlights: [
      'Quick Add is one wheel, with the Mini Cut and Lean Bulk tools behind More',
      'Scan the photo in New batch and Add a dish: the AI fills in the name and the numbers',
      'The search in New batch and Add a dish finds packaged products too',
      'Change the amount, date and time of a meal after logging it',
      'A plank counts seconds, with a timer you can pause',
      'Averages say how many days they come from, and an unknown value is never counted as 0',
      'Protein, carbs and fat have a frame each, and 2 pieces show 280 × 2 = 560',
      'Fields and dates match the leaf look',
    ]
  },
  {
    version: '1.13.2',
    date: '2026-12-26',
    build: 232,
    title: 'Easier to see what belongs to what',
    highlights: [
      'Every topic has its own tray, and long explanations wait behind one line',
      'Insights shows a plate for every day of 7, 30 or 90 days',
      'Insights is split into summary, food, training and vitamins',
    ]
  },
  {
    version: '1.13.1',
    date: '2026-12-26',
    build: 231,
    title: 'Your dish, your way',
    highlights: [
      'Turn a dish you log often into your own version: less rice, an extra egg, less oil',
      'See the usual plate and yours side by side, then log yours with one tap',
    ]
  },
  {
    version: '1.13.0',
    date: '2026-12-26',
    build: 230,
    title: 'A closer look at your plate',
    highlights: [
      'Every page has a glass plate look, where each meal is a plate sized by its calories',
      'Switch back to the classic look any time in App Settings',
      'A bar fills up in the 3 seconds before a photo goes to the AI',
      'Hold a dish on Home to see its name, protein, carbs and fat.',
      'Watch plates, water and weights respond as you log meals, drinks and sets.',
    ]
  },
  {
    version: '1.12.1',
    date: '2026-12-25',
    build: 221,
    title: 'Clearer privacy text',
    highlights: [
      'Clearer privacy text about what stays on your device',
    ]
  },
  {
    version: '1.12.0',
    date: '2026-12-25',
    build: 220,
    title: 'Fewer wasted food scans',
    highlights: [
      'Pick a dish again without a new photo when a step fails',
      'Fill in missing nutrients once, free',
    ]
  },
  {
    version: '1.11.0',
    date: '2026-12-25',
    build: 210,
    title: 'Thai packaged products',
    highlights: [
      'Thai packaged products from Open Food Facts are now built in and updated daily, with clear credit to Open Food Facts',
      'Packaged products are logged as one piece, with 100 g still one tap away',
      'A product you log keeps its picture in your diary',
      'Fixed: one egg from the food list was counted as 50 servings',
      'See where product data comes from and under which licences: tap the i on a product, or look in Profile',
      'See foods you already eat that fit what is left of today',
      'A box you already cooked comes first',
    ]
  },
  {
    version: '1.10.0',
    date: '2026-12-24',
    build: 200,
    title: 'Meal photos',
    highlights: [
      'Meal photos for every meal, shared dishes and meal prep',
      'Products found online are saved to the NutriAI product library',
    ]
  },
  {
    version: '1.9.0',
    date: '2026-12-24',
    build: 190,
    title: 'Meal check-in',
    highlights: [
      'Check in after a meal: how full you feel and your energy, in two taps',
      'See your own meal patterns in Insights after a week of check-ins',
    ]
  },
  {
    version: '1.8.0',
    date: '2026-12-23',
    build: 180,
    title: 'Detailed mode',
    highlights: [
      'Detailed mode in Settings: add a side photo for more accurate portions',
      'Simpler scan screens when Detailed mode is off',
    ]
  },
  {
    version: '1.7.0',
    date: '2026-12-23',
    build: 170,
    title: 'Shared dishes and the food library',
    highlights: [
      'Shared dishes: add the dishes on the table, pick your share and log only your part',
      'Food scan can check a shared dish library before asking the AI, once the library is switched on',
      'Library results have portion buttons and a "Not this dish" button',
      'The dish library also recognises a dish when the photo is turned or mirrored',
      "What's New now lists every update",
    ]
  },
  {
    version: '1.6.0',
    date: '2026-12-22',
    build: 160,
    title: 'Meal prep and easier reading',
    highlights: [
      'Meal prep: record a batch, split it into boxes and log one box in two taps',
      'Daily calories and macros update when you save a new goal or activity level',
      'Bodyweight exercises are logged by reps only',
      'Easier to read: no tiny text, a built-in Thai font and one style for buttons and chips',
      'Lighter glass, and AI Coach has bigger named buttons',
    ]
  },
  {
    version: '1.5.0',
    date: '2026-12-21',
    build: 150,
    title: 'Liquid Glass and days that change',
    highlights: [
      'New Liquid Glass look for cards, dialogs and the floating bottom bar',
      '"Plan changed today?" on Home gives tips for eating out, travelling or no time to cook',
      '"This week\'s story" in Insights: what went well, what stood out and one thing to try',
      'Training places: save your gyms and their equipment and get workouts that fit',
    ]
  },
  {
    version: '1.4.0',
    date: '2026-10-29',
    build: 140,
    title: 'A refreshed design and better search',
    highlights: [
      'Every screen refined, from the header and Home to workouts, Insights and Profile',
      'Food search understands both Thai and English names',
      'Food pictures in search results',
    ]
  },
  {
    version: '1.3.0',
    date: '2026-10-17',
    build: 130,
    title: 'AI food photo analysis',
    highlights: [
      'Food photos are analysed by AI with up to 40 nutrients',
      'Add several photos of one meal and pick from the likely dishes',
      'Scans keep going in the app with step-by-step progress',
      'The exercise catalog grows to 254 illustrated exercises',
    ]
  },
  {
    version: '1.2.0',
    date: '2026-10-12',
    build: 120,
    title: 'Thai foods, PIN and special programs',
    highlights: [
      'Thai food catalog',
      'Suggested weights for your next workout, based on your past sets',
      'The centre button opens six quick actions',
      'Six-digit PIN with an on-screen keypad',
      'New four-step setup that sets your daily targets for you',
      'Special programs: special nutrition plans, six Phasic Recomp tools and the Hidden Fat Scanner',
    ]
  },
  {
    version: '1.1.0',
    date: '2026-10-10',
    build: 110,
    title: 'Private data and illustrated workouts',
    highlights: [
      'Your private data is kept in an encrypted vault on this device',
      'Use NutriAI on your phone through the web',
      'Illustrated exercises in routines, the catalog and live workouts',
      'Front and back muscle map for workout programs',
      'Rest timer with a round clock, pause and time controls',
      'Smoother screen changes, and Thai and English worded the same across the app',
    ]
  },
  {
    version: '1.0.0',
    date: '2026-09',
    build: 100,
    title: 'Initial Android Release',
    highlights: [
      'Visual Nutrition Scanner with instant AI detection (demo mode)',
      'Comprehensive Micronutrient profiles with coverage percentage tracking',
      '4-Step Custom Food Wizard with 4–4–9 calorie validation',
      'Dynamic Multi-Year Diary with anchored weekly strip and Calorie Progress Rings',
      'Personal Records and Workout History tracking',
      'Weight Goal, Activity Level, and Weight History tracking',
      'Intermittent Eating Schedule window customization',
      'System, Light, and Dark mode theme support',
    ]
  }
];

export const LATEST_RELEASE = CHANGELOG[0];
