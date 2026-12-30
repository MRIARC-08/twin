/**
 * Names for people who leave the field blank, in the shape Reddit hands you one:
 * Adjective_Noun_47. Neutral and a little goofy, nothing that could be read as a
 * slight in any pairing. Kept in a plain module with no imports so the join form and
 * the server both draw from the same list.
 */
const ADJECTIVES = [
  'Amber',
  'Breezy',
  'Copper',
  'Cosy',
  'Dusky',
  'Golden',
  'Hazy',
  'Honey',
  'Lilac',
  'Lunar',
  'Marble',
  'Mellow',
  'Misty',
  'Mossy',
  'Paper',
  'Peach',
  'Plum',
  'Quiet',
  'Rainy',
  'Rust',
  'Silver',
  'Slate',
  'Solar',
  'Sunny',
  'Tidal',
  'Velvet',
  'Warm',
  'Wintry',
  'Woolly',
  'Zesty',
];

const NOUNS = [
  'Anchor',
  'Badger',
  'Basket',
  'Beetle',
  'Canvas',
  'Cedar',
  'Clover',
  'Comet',
  'Cricket',
  'Dune',
  'Echo',
  'Ember',
  'Fable',
  'Fern',
  'Finch',
  'Fox',
  'Garden',
  'Gecko',
  'Glacier',
  'Harbour',
  'Heron',
  'Hollow',
  'Island',
  'Juniper',
  'Kettle',
  'Kite',
  'Lantern',
  'Ledge',
  'Lemur',
  'Lynx',
  'Magpie',
  'Marten',
  'Meadow',
  'Moth',
  'Oak',
  'Orchard',
  'Otter',
  'Pebble',
  'Puffin',
  'Quartz',
  'Reed',
  'Robin',
  'Seal',
  'Sparrow',
  'Thistle',
  'Tide',
  'Valley',
  'Wren',
  'Yak',
];

/**
 * One suggestion. Random, so two people opening the form at once rarely match. Two
 * digits, which keeps the whole name well inside the field's 40 characters.
 */
export function generatedName(): string {
  const a = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
  const n = NOUNS[Math.floor(Math.random() * NOUNS.length)];
  const digits = 10 + Math.floor(Math.random() * 90);
  return `${a}_${n}_${digits}`;
}

/**
 * Two letters for a stacked circle. A generated name gives its two initials; a
 * single-word name gives its first letter and the next one along, so a circle is
 * never empty.
 */
export function initials(name: string): string {
  const words = name
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}
