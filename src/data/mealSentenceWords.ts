/** The words "Type how you ate" understands. Everything stays on the device; what is not here is left in the name of the food. */
import type { FoodUnit, MealType } from '../types/index.ts';

/** Always between two foods. A comma or a dot inside a number is not one of them (see mealSentence.ts). */
export const HARD_SEPARATORS: readonly string[] = ['แล้วก็', 'แล้ว', 'ตามด้วย', '+', ',', '、', '\n'];
/** Also part of the names of dishes, so they only separate under the conditions in mealSentence.ts. */
export const SOFT_SEPARATORS_TH: readonly string[] = ['กับ', 'และ'];
export const SOFT_SEPARATORS_EN: readonly string[] = ['and', 'with', 'then'];

/** `alone`: also the start of a food (เย็นตาโฟ, ขนมจีน), so it only counts as a meal when it stands by itself. */
export const MEAL_WORDS: readonly { word: string; meal: MealType; alone?: true }[] = [
  { word: 'เช้า', meal: 'breakfast' }, { word: 'breakfast', meal: 'breakfast' },
  { word: 'กลางวัน', meal: 'lunch' }, { word: 'เที่ยง', meal: 'lunch' }, { word: 'lunch', meal: 'lunch' },
  { word: 'เย็น', meal: 'dinner', alone: true }, { word: 'ค่ำ', meal: 'dinner' }, { word: 'dinner', meal: 'dinner' },
  { word: 'ว่าง', meal: 'snack', alone: true }, { word: 'ขนม', meal: 'snack', alone: true }, { word: 'ดึก', meal: 'snack', alone: true }, { word: 'snack', meal: 'snack' },
];

/** `label` finds the unit in the names of a food's portions, such as "1 standard plate (~350 g)". `unit` is the app's own. */
export interface SentenceUnit { words: readonly string[]; units?: readonly FoodUnit[]; label?: RegExp }
export const SENTENCE_UNITS: readonly SentenceUnit[] = [
  { words: ['จาน', 'plate', 'plates'], label: /\bplate\b|จาน/i },
  { words: ['ทัพพี', 'ladle', 'ladles'], label: /\bladle\b|ทัพพี/i },
  { words: ['ถ้วย', 'cup', 'cups'], units: ['cup'], label: /\bcup\b|ถ้วย/i },
  { words: ['ชาม', 'bowl', 'bowls'], units: ['bowl'], label: /\bbowl\b|ชาม/i },
  { words: ['แก้ว', 'glass', 'glasses'], label: /\bglass\b|แก้ว/i },
  { words: ['ขวด', 'bottle', 'bottles'], label: /\bbottle\b|ขวด/i },
  { words: ['กล่อง', 'box', 'boxes', 'carton', 'cartons'], label: /\b(?:box|carton)\b|กล่อง/i },
  { words: ['ถุง', 'bag', 'bags'], label: /\bbag\b|ถุง/i },
  { words: ['ซอง', 'sachet', 'sachets', 'packet', 'packets'], label: /\b(?:sachet|packet)\b|ซอง/i },
  { words: ['ไม้', 'skewer', 'skewers', 'stick', 'sticks'], label: /\b(?:skewer|stick)\b|ไม้/i },
  { words: ['ชิ้น', 'piece', 'pieces'], units: ['piece'] },
  { words: ['slice', 'slices', 'แผ่น'], units: ['slice'] },
  { words: ['ฟอง', 'ลูก', 'ผล'], units: ['piece'] },
  { words: ['scoop', 'scoops', 'สกู๊ป'], units: ['scoop'] },
  { words: ['serving', 'servings', 'ที่'], units: ['serving'] },
  { words: ['ช้อนโต๊ะ', 'tbsp'], units: ['tbsp'] }, { words: ['ช้อนชา', 'tsp'], units: ['tsp'] },
  { words: ['กิโลกรัม', 'กิโล', 'กก.', 'kg'], units: ['kg'] },
  { words: ['กรัม', 'grams', 'gram', 'g'], units: ['g'] },
  { words: ['มิลลิลิตร', 'มล.', 'มล', 'ml.', 'ml'], units: ['ml'] },
  { words: ['oz'], units: ['oz'] },
];
/** A unit word that goes on like this is a food: แก้วมังกร, ลูกชิ้น. */
export const NOT_A_UNIT: Readonly<Record<string, string>> = { แก้ว: 'มังกร', ลูก: 'ชิ้น|ชุบ|เดือย|ตาล', ผล: 'ไม้', ที่: '[ก-ฮเ-ไ]' };

/** Thai numbers only count before a unit: สามชั้น is pork belly, not three of something. */
export const THAI_NUMBERS: Readonly<Record<string, number>> = { หนึ่ง: 1, นึง: 1, สอง: 2, สาม: 3, สี่: 4, ห้า: 5, หก: 6, เจ็ด: 7, แปด: 8, เก้า: 9, สิบ: 10, ครึ่ง: 0.5 };
export const ENGLISH_NUMBERS: Readonly<Record<string, number>> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, half: 0.5 };

/** Amounts nobody can weigh. They are flagged and the user picks: never a number of grams. A longer one stands before a shorter one. */
export const VAGUE_AMOUNTS: readonly RegExp[] = [
  /ครึ่ง\s?ๆ(?:\s?กลาง\s?ๆ)?/u, /นิดหน่อย/u, /นิดเดียว/u, /เล็กน้อย/u, /(?<!หวาน|เผ็ด|เค็ม|มัน)น้อย(?!หน่า)/u, /เยอะ(?:\s?ๆ)?/u, /พิเศษ/u,
  /\ba (?:little )?bit(?: of)?\b/i, /\ba little\b/i, /\ba lot(?: of)?\b/i, /\blots of\b/i, /\bextra\b(?! virgin)/i,
];
