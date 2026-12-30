import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

/**
 * 50 new seed profiles (seed_201 .. seed_250, indices 200 .. 249):
 * - +1 profile for each of the 32 languages currently at 3 profiles (brings them to 4)
 * - +1 extra profile for 18 high-traffic immigrant/diaspora languages (brings them to 5)
 * Total: 32 + 18 = 50 profiles -> 250 total seed profiles.
 */
const NEW_PROFILES_201_250 = [
  // +1 for all 32 languages currently at 3 profiles
  { lang: 'fr', displayName: 'Camille Moreau' },
  { lang: 'de', displayName: 'Lukas Schneider' },
  { lang: 'it', displayName: 'Chiara Romano' },
  { lang: 'pt', displayName: 'Rafael Costa' },
  { lang: 'pl', displayName: 'Marek Zieliński' },
  { lang: 'ro', displayName: 'Ioana Marinescu' },
  { lang: 'el', displayName: 'Δημήτρης Κωνσταντίνου' },
  { lang: 'he', displayName: 'נועם אברהם' },
  { lang: 'hi', displayName: 'रोहित वर्मा' },
  { lang: 'bn', displayName: 'তানভীর আহমেদ' },
  { lang: 'ta', displayName: 'கார்த்திக் சுப்பிரமணியன்' },
  { lang: 'pa', displayName: 'ਜਸਪ੍ਰੀਤ ਸਿੰਘ' },
  { lang: 'ur', displayName: 'عمران صدیقی' },
  { lang: 'ps', displayName: 'فرید احمدزی' },
  { lang: 'ku', displayName: 'Dilşad Hesen' },
  { lang: 'id', displayName: 'Rizky Pratama' },
  { lang: 'ms', displayName: 'Aisyah Rahman' },
  { lang: 'vi', displayName: 'Lê Hoàng' },
  { lang: 'th', displayName: 'นภา ศรีสุข' },
  { lang: 'my', displayName: 'သန္တာအောင်' },
  { lang: 'ne', displayName: 'सन्तोष अधिकारी' },
  { lang: 'am', displayName: 'ዳዊት ታደሰ' },
  { lang: 'so', displayName: 'Cabdiraxmaan Maxamed' },
  { lang: 'sw', displayName: 'Amani Ochieng' },
  { lang: 'ha', displayName: 'Yusuf Danjuma' },
  { lang: 'hy', displayName: 'Արման Գրիգորյան' },
  { lang: 'ka', displayName: 'ლევან ბერიძე' },
  { lang: 'kk', displayName: 'Даурен Қасымов' },
  { lang: 'az', displayName: 'Aysel Quliyeva' },
  { lang: 'uz', displayName: 'Sardor Toshmatov' },
  { lang: 'uk', displayName: 'Тарас Мельник' },
  { lang: 'ug', displayName: 'ئالمىرا مەمەت' },

  // +1 extra for 18 diaspora/immigrant community languages (total 5 each)
  { lang: 'es', displayName: 'Diego Herrera' },
  { lang: 'fr', displayName: 'Youssef Benali' },
  { lang: 'de', displayName: 'Hannah Hoffmann' },
  { lang: 'it', displayName: 'Matteo Conti' },
  { lang: 'pt', displayName: 'Beatriz Almeida' },
  { lang: 'pl', displayName: 'Zofia Wójcik' },
  { lang: 'ro', displayName: 'Mihai Stoica' },
  { lang: 'hi', displayName: 'नेहा गुप्ता' },
  { lang: 'bn', displayName: 'নুসরাত জাহান' },
  { lang: 'ta', displayName: 'திவ்யா நாராயணன்' },
  { lang: 'pa', displayName: 'ਸਿਮਰਨ ਕੌਰ' },
  { lang: 'ur', displayName: 'ثنا مرزا' },
  { lang: 'ku', displayName: 'Şîlan Ehmed' },
  { lang: 'id', displayName: 'Putri Wulandari' },
  { lang: 'vi', displayName: 'Vũ Thảo' },
  { lang: 'am', displayName: 'ሰላም ገብሬ' },
  { lang: 'so', displayName: 'Hodan Cabdi' },
  { lang: 'uk', displayName: 'Ірина Савченко' },
];

if (NEW_PROFILES_201_250.length !== 50) {
  throw new Error(`Expected 50 new profiles, got ${NEW_PROFILES_201_250.length}`);
}

const seedPath = path.join(root, 'public/data/community_seed.json');
const refPath = path.join(root, 'public/data/seed_author_indices_by_language.json');

const seed = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
const baseProfiles = seed.profiles.slice(0, 200);
if (baseProfiles.length !== 200) {
  throw new Error(`Expected 200 base profiles in community_seed.json, got ${baseProfiles.length}`);
}

const langIndices = JSON.parse(fs.readFileSync(refPath, 'utf8'));
// Remove any indices >= 200 so re-running this script is idempotent
for (const lang of Object.keys(langIndices)) {
  langIndices[lang] = langIndices[lang].filter((idx) => idx < 200);
}

const addedProfiles = [];
let idx = 200;
for (const entry of NEW_PROFILES_201_250) {
  const num = String(idx + 1).padStart(3, '0');
  addedProfiles.push({ username: `seed_${num}`, displayName: entry.displayName });
  if (!langIndices[entry.lang]) langIndices[entry.lang] = [];
  langIndices[entry.lang].push(idx);
  idx++;
}

seed.profiles = [...baseProfiles, ...addedProfiles];
fs.writeFileSync(seedPath, JSON.stringify(seed, null, 2) + '\n');
fs.writeFileSync(refPath, JSON.stringify(langIndices, null, 2) + '\n');

const minCount = Math.min(...Object.values(langIndices).map((arr) => arr.length));
console.log(`Updated community_seed.json -> ${seed.profiles.length} total profiles (added ${addedProfiles.length}: seed_201..seed_250)`);
console.log(`Updated seed_author_indices_by_language.json -> ${Object.keys(langIndices).length} languages, min ${minCount} profiles/lang`);
