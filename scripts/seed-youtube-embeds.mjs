import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { createClient } from '@supabase/supabase-js';
import { assignSeedAuthors } from './fix-seed-post-authors.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

function loadEnvLocal() {
  const envPath = path.join(root, '.env.local');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

loadEnvLocal();

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const fromJson = args.includes('--from-json');
const OUT_PATH = path.join(root, 'public/data/community_seed_youtube_embeds.json');

const YOUTUBE_API_KEY = process.env.YOUTUBE_API_KEY;
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

// Casual everyday search topics per language.
// Keep titles/bodies sounding like a regular person sharing a helpful video, NOT claiming they filmed it.
const TOPICS = [
  {
    lang: 'en',
    query: 'how to pass DMV road test tips USA',
    title: 'Found this super helpful before taking the DMV road test',
    body: 'Anyone else watch videos like this before their driving test? The stop sign and blind spot tips actually helped a lot.',
    comments: [
      'Yeah this is gold, exaggerating your head turns at blind spots literally saves you points.',
      'Watched something just like this the night before my test and passed first try!',
    ],
    tags: ['usa', 'driving', 'dmv', 'video', 'en'],
  },
  {
    lang: 'en',
    query: 'first week in Canada SIN bank account newcomer tips',
    title: 'Quick rundown of what to knock out your first week in Canada',
    body: 'Just came across this video for newcomers landing in Canada (SIN, bank account, phone plan). What did you guys do first?',
    comments: [
      'Get the phone number and SIN first, then the bank account — makes everything way smoother.',
      'Super accurate, wish I saw this before I landed!',
    ],
    tags: ['canada', 'sin', 'newcomer', 'video', 'en'],
  },
  {
    lang: 'en',
    query: 'moving to Dubai rent cheques Emirates ID explained',
    title: 'Anyone moving to Dubai — this explains rent cheques pretty well',
    body: 'I kept getting confused about Emirates ID, Ejari, and post-dated cheques. Is it still mostly 1–4 cheques a year?',
    comments: [
      'Yeah 1–4 cheques is still super common, though more landlords take monthly/6 cheques if you ask.',
      'Don\'t forget the 5% broker fee + deposit cash upfront!',
    ],
    tags: ['dubai', 'uae', 'rent', 'video', 'en'],
  },
  {
    lang: 'en',
    query: 'moving to Australia TFN Medicare first week tips',
    title: 'Helpful video if you\'re just landing in Australia',
    body: 'Saw this breakdown of getting your TFN, Medicare, and bank account sorted in week one. Anything missing from it?',
    comments: [
      'Apply for TFN online right after landing — it\'s free, don\'t pay any third-party site.',
      'Set up myGov early too, saves a lot of headaches later.',
    ],
    tags: ['australia', 'tfn', 'medicare', 'video', 'en'],
  },
  {
    lang: 'en',
    query: 'Germany Anmeldung address registration Berlin tips',
    title: 'Anyone struggling with Anmeldung in Germany?',
    body: 'Found a decent walkthrough of how address registration actually works. Did you guys get an appointment fast?',
    comments: [
      'Refresh the site early in the morning (7:30–8:30am), cancelled spots pop up daily.',
      'Double check you have the landlord confirmation paper before you go!',
    ],
    tags: ['europe', 'germany', 'anmeldung', 'video', 'en'],
  },
  {
    lang: 'es',
    query: 'examen de manejo DMV estados unidos consejos',
    title: 'Me encontré este video buenísimo para el examen de manejo en EE. UU.',
    body: 'Si alguien está por sacar la licencia, échenle un ojo. ¿A ustedes qué les costó más en la prueba práctica?',
    comments: [
      '¡Buenísimo! Parar completamente en el STOP y voltear a ver el punto ciego es clave.',
      'A mí me salvó ver rutas del DMV en YouTube un día antes.',
    ],
    tags: ['usa', 'driving', 'dmv', 'video', 'es'],
  },
  {
    lang: 'es',
    query: 'primera semana en Canada SIN cuenta bancaria consejos',
    title: 'Buen resumen de qué hacer la primera semana al llegar a Canadá',
    body: 'Me salió este video sobre el SIN y abrir cuenta en el banco. ¿Qué trámite hicieron primero al llegar?',
    comments: [
      'Primero el celular y el SIN, y ya con eso abres cuenta rapidísimo.',
      'Muy buenos tips para no andar perdido los primeros días.',
    ],
    tags: ['canada', 'sin', 'newcomer', 'video', 'es'],
  },
  {
    lang: 'ar',
    query: 'رخصة القيادة في أمريكا نصائح امتحان السواقة',
    title: 'لقيت هالفيديو مفيد جداً للي بيقدم على رخصة السواقة بأمريكا',
    body: 'بيشرح أهم الأخطاء اللي ترسب بالامتحان العملي. حد منكم امتحن قريب؟ كيف كان؟',
    comments: [
      'والله أهم شي الوقوف الكامل عند الـ STOP وتلف راسك تشوف النقطة العمياء.',
      'فيديو حلو كثير، يساعد خصوصاً للي أول مرة يسوق بأمريكا.',
    ],
    tags: ['usa', 'driving', 'dmv', 'video', 'ar'],
  },
  {
    lang: 'ar',
    query: 'السكن والإيجار في دبي الشيكات والهوية الإماراتية',
    title: 'فيديو حلو يشرح سالفة الإيجار والشيكات في دبي للمقيمين الجدد',
    body: 'كثير ناس تسأل عن الشيكات وEjari والهوية الإماراتية، لقيت هالشرح واضح ومختصر. شرايكم؟',
    comments: [
      'ايوه لازم تحسب حساب التأمين وعمولة المكتب 5% قبل ما تستأجر.',
      'مفيد جداً للي رايح دبي أول مرة.',
    ],
    tags: ['dubai', 'uae', 'rent', 'video', 'ar'],
  },
  {
    lang: 'hi',
    query: 'first week in Canada SIN bank account hindi',
    title: 'कनाडा पहुंचने के बाद पहले हफ्ते क्या करें — अच्छा वीडियो मिला',
    body: 'SIN नंबर और बैंक अकाउंट खोलने का प्रोसेस काफी आसान तरीके से बताया है। आप लोगों ने सबसे पहले क्या किया था?',
    comments: [
      'सबसे पहले लोकल SIM और SIN करवा लो, फिर बाकी सब आराम से हो जाता है।',
      'नए आने वालों के लिए काफी काम का वीडियो है।',
    ],
    tags: ['canada', 'sin', 'newcomer', 'video', 'hi'],
  },
  {
    lang: 'ur',
    query: 'driving license test tips USA urdu',
    title: 'امریکہ میں ڈرائیونگ ٹیسٹ کے لیے اچھا ویڈیو ملا',
    body: 'جو لوگ پہلی بار ٹیسٹ دینے جا رہے ہیں، ان کے لیے کافی کام کی باتیں ہیں۔ کسی نے حال ہی میں پاس کیا ہے؟',
    comments: [
      'STOP سائن پر پورا رکنا اور شولڈر چیک کرنا مت بھولنا، یہی مین چیزیں ہیں۔',
      'شکریہ شیئر کرنے کا، واقعی کافی مدد ملتی ہے۔',
    ],
    tags: ['usa', 'driving', 'dmv', 'video', 'ur'],
  },
  {
    lang: 'ru',
    query: 'переезд в Германию регистрация Anmeldung советы',
    title: 'Нашел толковое видео про Anmeldung и первые шаги в Германии',
    body: 'Постоянно спрашивают, как записаться и что брать с собой. А вы быстро поймали термин?',
    comments: [
      'Ловить термин лучше рано утром, когда выкидывают отмененные слоты.',
      'Главное не забыть бумажку от арендодателя!',
    ],
    tags: ['europe', 'germany', 'anmeldung', 'video', 'ru'],
  },
  {
    lang: 'tr',
    query: 'Kanada ilk hafta SIN banka hesabi',
    title: 'Kanada\'ya yeni gidenler için ilk hafta rehberi gibi güzel bir video',
    body: 'SIN numarası ve banka hesabı açma işlerini baya sade anlatmış. İlk gidince en çok nerede zorlandınız?',
    comments: [
      'Sabah erkenden Service Canada\'ya gidince SIN hemen çıkıyor.',
      'Telefon hattı ve banka hesabı ilk gün hallolunca çok rahatlıyor insan.',
    ],
    tags: ['canada', 'sin', 'newcomer', 'video', 'tr'],
  },
  {
    lang: 'fa',
    query: 'مهاجرت به کانادا هفته اول SIN حساب بانکی',
    title: 'یه ویدیوی خوب دیدم درباره کارهای هفته اول بعد رسیدن به کانادا',
    body: 'درباره گرفتن SIN و باز کردن حساب بانکی خیلی ساده توضیح داده. شما اول کدوم کار رو انجام دادین؟',
    comments: [
      'اول سیم‌کارت و SIN رو بگیرین، بقیه کارها خودش پشت سر هم راه میفته.',
      'برای تازه‌واردا واقعاً به درد می‌خوره، مرسی که گذاشتی!',
    ],
    tags: ['canada', 'sin', 'newcomer', 'video', 'fa'],
  },
  {
    lang: 'fr',
    query: 'première semaine au Canada NAS compte bancaire conseils',
    title: 'Une vidéo super pratique pour la première semaine au Canada',
    body: 'Je suis tombé dessus en cherchant des infos sur le NAS et les banques. Vous avez commencé par quoi en arrivant ?',
    comments: [
      'Le numéro de téléphone et le NAS en premier, ensuite la banque en profite avec le forfait nouvel arrivant.',
      'Très clair pour éviter de courir dans tous les sens la première semaine.',
    ],
    tags: ['canada', 'sin', 'newcomer', 'video', 'fr'],
  },
  {
    lang: 'de',
    query: 'Anmeldung Deutschland erste Schritte Tipps',
    title: 'Ganz hilfreiches Video zur Anmeldung und den ersten Schritten',
    body: 'Viele hängen ja am Anfang genau daran fest. Wie schnell habt ihr euren Termin bekommen?',
    comments: [
      'Morgens früh die Website aktualisieren hilft echt am meisten.',
      'Wohnungsgeberbestätigung bloß nicht vergessen!',
    ],
    tags: ['europe', 'germany', 'anmeldung', 'video', 'de'],
  },
  {
    lang: 'zh',
    query: '美国 驾照 路考 技巧 注意事项',
    title: '看到一个讲美国路考挺实用的视频',
    body: '准备去考驾照的朋友可以看看，stop sign 和盲区检查讲得很细。大家一次过了吗？',
    comments: [
      '我当时就是死磕完全停三秒和回头看盲区，一次过的。',
      '考前多看这种路线和扣分点真的很有帮助。',
    ],
    tags: ['usa', 'driving', 'dmv', 'video', 'zh'],
  },
  {
    lang: 'ko',
    query: '미국 운전면허 도로주행 합격 팁',
    title: '미국 운전면허 실기 보기 전에 보기 좋은 영상 찾았어요',
    body: '스톱사인이랑 숄더체크 설명이 깔끔하네요. 다들 한 번에 붙으셨나요?',
    comments: [
      '시험관 보라고 고개 확실히 돌리는 게 진짜 꿀팁이에요!',
      '저도 비슷한 영상 보고 가서 한 번에 붙었어요.',
    ],
    tags: ['usa', 'driving', 'dmv', 'video', 'ko'],
  },
];

function normalizeYtLang(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const code = raw.trim().toLowerCase().split(/[-_]/)[0];
  return code || null;
}

function videoMatchesLanguage(video, targetLang) {
  const audioLang = normalizeYtLang(video?.snippet?.defaultAudioLanguage);
  const metaLang = normalizeYtLang(video?.snippet?.defaultLanguage);
  const detected = audioLang || metaLang;
  // Require detected language to match target when YouTube provides it.
  // For `en`, reject explicitly non-English videos.
  if (!detected) return false;
  return detected === targetLang;
}

async function searchEmbeddableYouTubeVideo(query, lang, usedIds) {
  const searchParams = new URLSearchParams({
    part: 'snippet',
    type: 'video',
    q: query,
    relevanceLanguage: lang,
    videoEmbeddable: 'true',
    videoSyndicated: 'true',
    safeSearch: 'strict',
    maxResults: '15',
    key: YOUTUBE_API_KEY,
  });

  const searchRes = await fetch(`https://www.googleapis.com/youtube/v3/search?${searchParams}`);
  if (!searchRes.ok) {
    const errText = await searchRes.text().catch(() => '');
    throw new Error(`YouTube search failed (${searchRes.status}): ${errText}`);
  }
  const searchData = await searchRes.json();
  const candidates = (searchData.items || [])
    .map((item) => item?.id?.videoId)
    .filter((id) => id && !usedIds.has(id));

  if (candidates.length === 0) return null;

  // Verify status.embeddable, privacyStatus, AND YouTube-detected language via /videos
  const videosParams = new URLSearchParams({
    part: 'status,snippet',
    id: candidates.join(','),
    key: YOUTUBE_API_KEY,
  });
  const videosRes = await fetch(`https://www.googleapis.com/youtube/v3/videos?${videosParams}`);
  if (!videosRes.ok) return null;
  const videosData = await videosRes.json();

  for (const v of videosData.items || []) {
    if (
      v?.status?.embeddable === true &&
      v?.status?.privacyStatus === 'public' &&
      videoMatchesLanguage(v, lang)
    ) {
      return {
        id: v.id,
        url: `https://www.youtube.com/watch?v=${v.id}`,
        ytTitle: v.snippet?.title ?? '',
        channelTitle: v.snippet?.channelTitle ?? '',
        detectedLang:
          normalizeYtLang(v?.snippet?.defaultAudioLanguage) ||
          normalizeYtLang(v?.snippet?.defaultLanguage) ||
          lang,
      };
    }
  }
  return null;
}

async function insertPostsIntoSupabase(posts) {
  if (!supabaseUrl || !serviceRoleKey) {
    console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local');
    process.exit(1);
  }
  const supabase = createClient(supabaseUrl, serviceRoleKey);
  const seedData = JSON.parse(fs.readFileSync(path.join(root, 'public/data/community_seed.json'), 'utf8'));
  const seedProfiles = seedData.profiles;

  const { data: profileRows, error: pErr } = await supabase
    .from('profiles')
    .select('id, username')
    .like('username', 'seed_%');
  if (pErr) throw new Error(`Failed to load seed profiles: ${pErr.message}`);

  const profileIds = new Array(seedProfiles.length);
  for (const row of profileRows ?? []) {
    const m = row.username?.match(/^seed_(\d+)$/);
    if (!m) continue;
    const idx = Number(m[1]) - 1;
    if (idx >= 0 && idx < seedProfiles.length) profileIds[idx] = row.id;
  }
  const allProfileIds = profileIds.filter(Boolean);

  // Check recent text posts so we stagger video timestamps randomly BETWEEN them
  const { data: recentRows } = await supabase
    .from('community_posts')
    .select('created_at')
    .eq('deleted', false)
    .order('created_at', { ascending: false })
    .limit(120);

  const nowMs = Date.now();
  const oldestMs = recentRows?.length
    ? new Date(recentRows[recentRows.length - 1].created_at).getTime()
    : nowMs - 2 * 60 * 60 * 1000;
  const spanMs = Math.max(60 * 60 * 1000, nowMs - oldestMs);

  let inserted = 0;
  let skipped = 0;

  // Duplicate check by video URL
  const videoUrls = posts.map((p) => p.video).filter(Boolean);
  const { data: existingByVideo } = videoUrls.length
    ? await supabase.from('community_posts').select('video').in('video', videoUrls)
    : { data: [] };
  const existingVideos = new Set((existingByVideo || []).map((r) => r.video));

  for (let i = 0; i < posts.length; i++) {
    const p = posts[i];
    if (p.video && existingVideos.has(p.video)) {
      skipped++;
      continue;
    }
    const authorId = profileIds[p.authorIndex];
    const authorProfile = seedProfiles[p.authorIndex];
    if (!authorId || !authorProfile) continue;

    // Evenly + randomly stagger across existing posts so videos never clump
    const slotRatio = (i + 0.35 + Math.random() * 0.3) / Math.max(1, posts.length);
    const createdAtMs = Math.round(nowMs - slotRatio * spanMs);
    const postId = crypto.randomUUID();

    const { error: postErr } = await supabase.from('community_posts').insert({
      id: postId,
      title: p.title.trim(),
      body: p.body.trim(),
      author: authorProfile.displayName ?? authorProfile.username,
      username: authorProfile.username,
      user_id: authorId,
      org_id: null,
      author_type: null,
      language: p.language || 'en',
      tags: Array.isArray(p.tags) ? p.tags : [],
      image: p.image ?? null,
      video: p.video ?? null,
      likes_post: 0,
      visibility: 'community',
      deleted: false,
      created_at: new Date(createdAtMs).toISOString(),
    });
    if (postErr) throw new Error(`Post insert failed (#${i + 1}): ${postErr.message}`);
    inserted++;

    for (let ci = 0; ci < (p.comments || []).length; ci++) {
      const c = p.comments[ci];
      const cAuthorId = profileIds[c.authorIndex];
      const cAuthorProfile = seedProfiles[c.authorIndex];
      if (!cAuthorId || !cAuthorProfile) continue;
      await supabase.from('community_comments').insert({
        id: crypto.randomUUID(),
        post_id: postId,
        user_id: cAuthorId,
        username: cAuthorProfile.username,
        author: cAuthorProfile.displayName ?? cAuthorProfile.username,
        author_type: 'user',
        body: c.body.trim(),
        parent_id: null,
        likes: 0,
        dislikes: 0,
        deleted: false,
        created_at: new Date(createdAtMs + (ci + 1) * 15_000).toISOString(),
      });
    }

    // Add realistic likes
    const likeCount = Math.min(p.likeCount ?? 18, allProfileIds.length);
    const used = new Set();
    const likes = [];
    for (let L = 0; L < likeCount; L++) {
      let idx = Math.floor(Math.random() * profileIds.length);
      for (let t = 0; t < profileIds.length && (used.has(idx) || !profileIds[idx]); t++) {
        idx = (idx + 1) % profileIds.length;
      }
      if (used.has(idx) || !profileIds[idx]) continue;
      used.add(idx);
      likes.push({ post_id: postId, user_id: profileIds[idx] });
    }
    if (likes.length > 0) {
      await supabase.from('community_post_likes').insert(likes);
      await supabase.from('community_posts').update({ likes_post: likes.length }).eq('id', postId);
    }
  }

  console.log(`DONE: inserted ${inserted} YouTube embed posts, skipped ${skipped} duplicates (staggered between existing posts).`);
}

async function run() {
  let posts;
  if (fromJson) {
    if (!fs.existsSync(OUT_PATH)) {
      console.error(`Missing ${OUT_PATH}`);
      process.exit(1);
    }
    posts = JSON.parse(fs.readFileSync(OUT_PATH, 'utf8'));
    console.log(`Loaded ${posts.length} posts from ${OUT_PATH}`);
  } else {
    if (!YOUTUBE_API_KEY) {
      console.error('Missing YOUTUBE_API_KEY in .env.local. Add it and re-run, or use --from-json with curated links.');
      process.exit(1);
    }
    posts = [];
    const usedIds = new Set();
    for (let i = 0; i < TOPICS.length; i++) {
      const topic = TOPICS[i];
      const video = await searchEmbeddableYouTubeVideo(topic.query, topic.lang, usedIds);
      if (!video) {
        console.warn(`No embeddable video found for [${topic.lang}] ${topic.query}`);
        continue;
      }
      usedIds.add(video.id);
      const { authorIndex, commentIndices } = assignSeedAuthors(topic.lang, topic.comments.length, i % 5);
      posts.push({
        title: topic.title,
        body: topic.body,
        video: video.url,
        authorIndex,
        language: topic.lang,
        tags: topic.tags,
        comments: topic.comments.map((c, ci) => ({ body: c, authorIndex: commentIndices[ci] })),
        likeCount: 16 + (i % 19),
      });
      console.log(`Found [${topic.lang}] ${video.url} — ${video.ytTitle} (${video.channelTitle})`);
    }
    fs.writeFileSync(OUT_PATH, JSON.stringify(posts, null, 2) + '\n');
    console.log(`Saved ${posts.length} posts to ${OUT_PATH}`);
  }

  if (dryRun) {
    console.log('Dry run complete. Nothing inserted into Supabase.');
    return;
  }

  await insertPostsIntoSupabase(posts);
}

run().catch((err) => {
  console.error('Failed:', err);
  process.exit(1);
});
