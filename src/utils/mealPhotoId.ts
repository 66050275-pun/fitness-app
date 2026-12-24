const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Photo ids are made with crypto.randomUUID(); anything else in saved data is not one of ours. */
export function isMealPhotoId(value: unknown): value is string { return typeof value === 'string' && UUID.test(value); }
