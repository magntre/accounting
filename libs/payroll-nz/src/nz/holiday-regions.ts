export const holidayRegions = [
  'auckland',
  'taranaki',
  'hawkes-bay',
  'wellington',
  'marlborough',
  'nelson',
  'canterbury',
  'canterbury-south',
  'westland',
  'otago',
  'southland',
  'chatham-islands',
] as const;

export type HolidayRegion = (typeof holidayRegions)[number];
