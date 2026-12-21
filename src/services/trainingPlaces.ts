import type { EquipmentId, TrainingPlace, TrainingPlaceKind } from '../types/index.ts';
import { EQUIPMENT_IDS } from '../data/exerciseRequirements.ts';

export const TRAINING_PLACE_KINDS: readonly TrainingPlaceKind[] = ['gym', 'condo_gym', 'home', 'outdoor', 'other'];
export const TRAINING_PLACE_KIND_LABELS: Readonly<Record<TrainingPlaceKind, string>> = {
  gym: 'Gym', condo_gym: 'Condo gym', home: 'At home', outdoor: 'Outdoors', other: 'Other',
};
export const MAX_TRAINING_PLACES = 8;
export const MAX_PLACE_NAME_LENGTH = 40;
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

function cleanName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  // Counted in characters, not UTF-16 units, so an emoji at the limit is never cut in half.
  return [...raw.replace(/\p{Cc}/gu, '').trim()].slice(0, MAX_PLACE_NAME_LENGTH).join('').trim();
}

function cleanEquipment(raw: unknown): EquipmentId[] {
  const known = new Set<unknown>(EQUIPMENT_IDS);
  return Array.isArray(raw) ? [...new Set(raw.filter((item): item is EquipmentId => known.has(item)))] : [];
}

/** Copies only the known fields, so nothing that could locate the user is ever carried along. */
export function sanitizeTrainingPlaces(raw: unknown): TrainingPlace[] {
  if (!Array.isArray(raw)) return [];
  const now = new Date().toISOString();
  const timestamp = (value: unknown) => typeof value === 'string' && ISO_TIMESTAMP.test(value) && !Number.isNaN(Date.parse(value)) ? value : now;
  const places = new Map<string, TrainingPlace>();
  for (const candidate of raw) {
    if (!candidate || typeof candidate !== 'object') continue;
    const { id, kind, equipment, createdAt, updatedAt } = candidate as Record<string, unknown>;
    const name = cleanName((candidate as Record<string, unknown>).name);
    if (typeof id !== 'string' || !id.trim() || !name || places.has(id)) continue;
    places.set(id, {
      id, name,
      kind: TRAINING_PLACE_KINDS.find(known => known === kind) ?? 'other',
      equipment: cleanEquipment(equipment),
      createdAt: timestamp(createdAt), updatedAt: timestamp(updatedAt),
    });
    if (places.size === MAX_TRAINING_PLACES) break;
  }
  return [...places.values()];
}

export function sanitizeActiveTrainingPlaceId(raw: unknown, places: readonly TrainingPlace[]): string | null {
  return places.find(place => place.id === raw)?.id ?? null;
}

export function activeTrainingPlace(state: { trainingPlaces: readonly TrainingPlace[]; activeTrainingPlaceId: string | null }): TrainingPlace | null {
  return state.trainingPlaces.find(place => place.id === state.activeTrainingPlaceId) ?? null;
}
