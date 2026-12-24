// Merchants recognised without any AI call. Anything matched here never leaves the server.
export const CATEGORIES = ['Video', 'Music', 'Cloud storage', 'Software', 'Gaming', 'News', 'Fitness', 'Shopping', 'Phone and internet', 'Food', 'Education', 'Other'];

const KNOWN = [
  [/netflix/i, 'Netflix', 'Video', 'netflix.com'],
  [/spotify/i, 'Spotify', 'Music', 'spotify.com'],
  [/youtube/i, 'YouTube Premium', 'Video', 'youtube.com'],
  [/disney ?plus|disney\+/i, 'Disney+', 'Video', 'disneyplus.com'],
  [/\bcrave\b/i, 'Crave', 'Video', 'crave.ca'],
  [/apple\.com\/bill/i, 'Apple', 'Other', 'apple.com'],
  [/google one/i, 'Google One', 'Cloud storage', 'one.google.com'],
  [/dropbox/i, 'Dropbox', 'Cloud storage', 'dropbox.com'],
  [/amzn prime|amazon prime/i, 'Amazon Prime', 'Shopping', 'amazon.ca'],
  [/adobe/i, 'Adobe', 'Software', 'adobe.com'],
  [/microsoft 365|msft/i, 'Microsoft', 'Software', 'microsoft.com'],
  [/notion/i, 'Notion', 'Software', 'notion.so'],
  [/github/i, 'GitHub', 'Software', 'github.com'],
  [/playstation/i, 'PlayStation', 'Gaming', 'playstation.com'],
  [/xbox/i, 'Xbox', 'Gaming', 'xbox.com'],
  [/fit4less/i, 'Fit4Less', 'Fitness', 'fit4less.ca'],
  [/goodlife/i, 'GoodLife Fitness', 'Fitness', 'goodlifefitness.com'],
];

// Habits, not subscriptions: a coffee every Friday looks regular but nothing renews.
const HABIT = /coffee|caf[eé]|tim hortons|starbucks|restaurant|pizza|grocer|loblaws|parking|gas\b|petro/i;

const titleCase = (s) => s.toLowerCase().replace(/(^|\s)\p{L}/gu, (c) => c.toUpperCase());

/** @returns {{name, category, site, verdict: 'yes'|'no'|'unsure', source: 'rules'}} */
export function identifyByRules(descriptor) {
  for (const [re, name, category, site] of KNOWN) {
    if (re.test(descriptor)) return { name, category, site, verdict: 'yes', source: 'rules' };
  }
  const name = titleCase(descriptor.replace(/^(paypal|sq|google)\s+/i, '')).slice(0, 40) || 'Unknown';
  return { name, category: 'Other', site: null, verdict: HABIT.test(descriptor) ? 'no' : 'unsure', source: 'rules' };
}
