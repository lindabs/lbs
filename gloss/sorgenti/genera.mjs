// GLOSS by LBS: il numero del mattino. Legge i feed pubblici di riviste di moda, beauty e streetwear
// (più qualche fonte sui trend online), poi fa scrivere a Gemini (piano gratuito) il trend del giorno
// e le notizie in italiano, con voce pettegola ma fatti presi solo dalle fonti. Nessuna dipendenza da installare.
//
//   GEMINI_API_KEY=... node gloss/sorgenti/genera.mjs
//
// Opzioni:
//   --prova            non pubblica: salva gloss/sorgenti/.prova.json e stampa il numero nel terminale
//   --senza-ai         salta Gemini e salva solo i titoli originali (per provare la pagina)
//   --riusa-raccolta   non rilegge i feed: usa l'ultima raccolta salvata
//
// Variabili facoltative: GEMINI_MODEL (predefinito gemini-flash-lite-latest), GEMINI_RISERVA (gemini-flash-latest).

import { readFile, writeFile, mkdir, readdir, unlink } from 'node:fs/promises';

const qui = p => new URL(p, import.meta.url);
const args = process.argv.slice(2);
const opz = n => args.includes(n);

const MODELLI = [process.env.GEMINI_MODEL || 'gemini-flash-lite-latest', process.env.GEMINI_RISERVA || 'gemini-flash-latest'];
const CHIAVE = process.env.GEMINI_API_KEY;
const PAUSA_GEMINI = 12_000;   // per restare sotto il limite al minuto del piano gratuito
const ORE = 36;                // quanto indietro guardare nei feed
const PER_FONTE = 14;          // titoli al massimo da ogni feed, così nessuna rivista copre le altre
const TITOLI_MAX = 260;        // titoli al massimo mandati a Gemini
const GIORNI_ARCHIVIO = 30;

const attendi = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// ---------- 1. Le fonti ----------
// [indirizzo, sezione suggerita, per chi]. La sezione è solo un indizio per Gemini, che decide da sé.
// Se un feed non risponde si va avanti senza: il riepilogo dell'esecuzione dice quali hanno funzionato.

const FEED_PREDEFINITI = [
  // riviste, sfilate e lanci
  ['https://www.vogue.com/feed/rss', 'sfilate', 'tutti'],
  ['https://www.vogue.it/feed/rss', 'sfilate', 'tutti'],
  ['https://www.elle.com/rss/all.xml/', 'lanci', 'lei'],
  ['https://www.elle.com/it/rss/all.xml/', 'lanci', 'lei'],
  ['https://www.harpersbazaar.com/rss/all.xml/', 'sfilate', 'lei'],
  ['https://www.harpersbazaar.com/it/rss/all.xml/', 'sfilate', 'lei'],
  ['https://www.cosmopolitan.com/it/rss/all.xml/', 'trend', 'lei'],
  ['https://www.marieclaire.com/rss/all.xml/', 'lanci', 'lei'],
  ['https://www.glamour.com/feed/rss', 'trend', 'lei'],
  ['https://www.allure.com/feed/rss', 'lanci', 'lei'],
  ['https://www.whowhatwear.com/rss', 'trend', 'lei'],
  ['https://fashionista.com/.rss/full/', 'lanci', 'tutti'],
  ['https://www.thecut.com/rss/index.xml', 'trend', 'lei'],
  ['https://people.com/style/feed/', 'lanci', 'tutti'],
  ['https://wwd.com/feed/', 'sfilate', 'tutti'],
  ['https://wwd.com/beauty-industry-news/feed/', 'lanci', 'tutti'],
  ['https://footwearnews.com/feed/', 'lanci', 'tutti'],
  ['https://www.businessoffashion.com/arc/outboundfeeds/rss/', 'sfilate', 'tutti'],
  ['https://www.theguardian.com/fashion/rss', 'trend', 'tutti'],
  ['https://rss.nytimes.com/services/xml/rss/nyt/FashionandStyle.xml', 'trend', 'tutti'],
  ['https://www.pambianconews.com/feed/', 'sfilate', 'tutti'],
  ['https://it.fashionnetwork.com/rss/feed/fashionnetwork_rss.php', 'sfilate', 'tutti'],
  // uomo e streetwear
  ['https://www.gq.com/feed/rss', 'lanci', 'lui'],
  ['https://www.gqitalia.it/feed/rss', 'lanci', 'lui'],
  ['https://www.esquire.com/rss/all.xml/', 'lanci', 'lui'],
  ['https://www.esquire.com/it/rss/all.xml/', 'lanci', 'lui'],
  ['https://hypebeast.com/feed', 'lanci', 'tutti'],
  ['https://www.highsnobiety.com/feed/', 'lanci', 'tutti'],
  ['https://www.dazeddigital.com/rss', 'trend', 'tutti'],
  // trend online: di cosa si parla e cosa si cerca
  ['https://www.reddit.com/r/femalefashionadvice/top/.rss?t=day', 'trend', 'lei'],
  ['https://www.reddit.com/r/malefashionadvice/top/.rss?t=day', 'trend', 'lui'],
  ['https://www.reddit.com/r/BeautyGuruChatter/top/.rss?t=day', 'trend', 'lei'],
  ['https://trends.google.com/trending/rss?geo=IT', 'trend', 'tutti'],
];
// Per le prove si possono usare altri feed: GLOSS_FEED="https://...,https://..."
const FEED = process.env.GLOSS_FEED ? process.env.GLOSS_FEED.split(',').map(u => [u.trim(), 'trend', 'tutti']) : FEED_PREDEFINITI;

const decodificaEntita = s => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const senzaCdata = s => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
const decodifica = s => decodificaEntita(senzaCdata(s)).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const campo = (xml, ...nomi) => {
  for (const n of nomi) {
    const m = xml.match(new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, 'i'));
    if (m && decodifica(m[1])) return decodifica(m[1]);
  }
  return '';
};

// L'immagine che il feed stesso propone per l'articolo: la pagina la mostra collegata alla fonte, senza copiarla.
function immagineDi(x) {
  const grezzo = decodificaEntita(senzaCdata(x));
  const media = [...x.matchAll(/<media:content\b[^>]*>/gi)].map(([t]) => t)
    .find(t => /url="/i.test(t) && /medium="image"|type="image|\.(jpe?g|png|webp)/i.test(t));
  const candidati = [
    media?.match(/url="([^"]+)"/i)?.[1],
    x.match(/<media:thumbnail[^>]*url="([^"]+)"/i)?.[1],
    x.match(/<enclosure[^>]*type="image[^"]*"[^>]*url="([^"]+)"/i)?.[1],
    x.match(/<enclosure[^>]*url="([^"]+)"[^>]*type="image/i)?.[1],
    x.match(/<ht:picture>([^<]+)<\/ht:picture>/i)?.[1],
    grezzo.match(/<img[^>]+src=["'](https?:\/\/[^"']+)["']/i)?.[1],
  ];
  const u = candidati.find(Boolean);
  if (!u) return '';
  const pulito = decodificaEntita(u.trim());
  return /^https:\/\//i.test(pulito) && !/pixel|spacer|1x1|feedburner|gravatar/i.test(pulito) ? pulito : '';
}

const dominioDi = url => { try { return new URL(url).hostname.replace(/^(www|feeds|rss|it|en)\./, ''); } catch { return ''; } };

async function leggiFeed([url, sezione, per]) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(30_000), headers: { 'user-agent': 'gloss-by-lbs (rassegna personale di moda)', accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' } });
    if (!r.ok) throw new Error(r.status);
    const xml = await r.text();
    const google = /<ht:news_item/i.test(xml);
    const reddit = /reddit\.com\/r\//i.test(xml);
    const limite = Date.now() - ORE * 3600_000;
    const voci = [...xml.matchAll(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi)].map(([x]) => {
      const href = x.match(/<link[^>]*href="([^"]+)"/i)?.[1];
      const data = Date.parse(campo(x, 'pubDate', 'dc:date', 'updated', 'published'));
      let t = campo(x, 'title');
      let s = campo(x, 'description', 'summary', 'content:encoded', 'content');
      let u = campo(x, 'link') || decodificaEntita(href || '');
      if (google) { // una ricerca in crescita: il titolo è la parola cercata, sotto le notizie che la spiegano
        s = [...x.matchAll(/<ht:news_item_title>([\s\S]*?)<\/ht:news_item_title>/gi)].map(m => decodifica(m[1])).join(' · ');
        u = decodifica(x.match(/<ht:news_item_url>([\s\S]*?)<\/ht:news_item_url>/i)?.[1] || '') || u;
        t = `Ricerca in crescita su Google in Italia: «${t}»`;
      }
      if (reddit) { s = s.replace(/submitted by .*$/i, '').trim(); t = `Discussione su ${(u.match(/r\/\w+/) || ['Reddit'])[0]}: ${t}`; }
      return { t, s: s.slice(0, 260), u, d: dominioDi(u) || dominioDi(url), img: immagineDi(x), sezione, per, data };
    }).filter(v => v.t && /^https?:\/\//.test(v.u) && !(v.data < limite));
    log(`  ${dominioDi(url)}: ${voci.length} articoli`);
    return { url, voci };
  } catch (e) {
    log(`  non disponibile: ${url} (${e.message})`);
    return { url, voci: [], errore: String(e.message) };
  }
}

const normalizza = t => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

async function raccogli() {
  log(`Leggo ${FEED.length} feed...`);
  const risultati = await Promise.all(FEED.map(leggiFeed));
  const visti = new Set();
  const voci = [];
  // un giro per volta su tutte le fonti: così entrano i titoli più recenti di ognuna
  const code = risultati.map(r => r.voci.sort((a, b) => (b.data || 0) - (a.data || 0)).slice(0, PER_FONTE));
  for (let i = 0; i < PER_FONTE && voci.length < TITOLI_MAX; i++) {
    for (const c of code) {
      const v = c[i];
      if (!v) continue;
      const k = normalizza(v.t);
      if (visti.has(k)) continue;
      visti.add(k);
      voci.push(v);
    }
  }
  const stato = risultati.map(r => ({ url: r.url, articoli: r.voci.length, ...(r.errore ? { errore: r.errore } : {}) }));
  log(`Titoli raccolti: ${voci.length} da ${stato.filter(s => s.articoli).length} fonti su ${FEED.length}`);
  return { voci: voci.slice(0, TITOLI_MAX), stato };
}

// ---------- 2. I marchi: il sito ufficiale, quando lo conosciamo ----------

const { marchi: MARCHI } = JSON.parse(await readFile(qui('marchi.json'), 'utf8'));
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const perNome = new Map();
const regoleTesto = [];
for (const [nome, m] of Object.entries(MARCHI)) {
  for (const n of [nome, ...(m.alias || [])]) {
    perNome.set(normalizza(n), { nome, url: m.url });
    if (!m.soloEsplicito) regoleTesto.push({ nome, re: new RegExp(`(?<![\\p{L}])${esc(n)}(?![\\p{L}])`, 'u') });
  }
}
regoleTesto.sort((a, b) => b.re.source.length - a.re.source.length);

function marchiDi(daGemini, testo) {
  const trovati = new Map();
  for (const n of daGemini || []) {
    const nome = String(n).trim();
    if (!nome) continue;
    const noto = perNome.get(normalizza(nome));
    if (noto) trovati.set(noto.nome, { nome: noto.nome, url: noto.url, ufficiale: true });
    else if (!trovati.has(nome)) trovati.set(nome, { nome, url: 'https://www.google.com/search?q=' + encodeURIComponent(nome + ' sito ufficiale'), ufficiale: false });
  }
  for (const r of regoleTesto) {
    if (trovati.size >= 4) break;
    if (!trovati.has(r.nome) && r.re.test(testo)) { const m = MARCHI[r.nome]; trovati.set(r.nome, { nome: r.nome, url: m.url, ufficiale: true }); }
  }
  return [...trovati.values()].slice(0, 4);
}

// ---------- 3. La redazione: Gemini ----------

const ISTRUZIONI = `Sei la redazione di GLOSS by LBS, una rassegna di moda del mattino scritta in italiano,
con la voce di una narratrice pettegola e ironica che sa tutto di tutti: frasi brevi, frecciatine leggere, tanto stile.
Ricevi titoli di articoli pubblicati nelle ultime ore da riviste di moda, beauty e streetwear, numerati da 0.
Ognuno ha tra parentesi la fonte, una sezione suggerita e per chi è (lei, lui, tutti); alcuni hanno un breve sommario.

Regole sui fatti, da rispettare sempre:
- Usa SOLO i fatti contenuti nei titoli e nei sommari. Non inventare prodotti, prezzi, date, collaborazioni, nomi o citazioni.
- La voce può essere maliziosa, i fatti no: se una cosa è una voce di corridoio o un'indiscrezione, dillo ("pare che", "si mormora").
- Mai commenti sul corpo, sul peso o sull'età delle persone. Mai insinuazioni sulla vita privata che non siano nelle fonti.
- Ignora offerte e sconti, liste di acquisti sponsorizzate, oroscopi, ricette e notizie che non riguardano moda, beauty o stile.
- Le "Ricerche in crescita su Google" e le discussioni di Reddit servono a capire di cosa si parla: usale solo se riguardano moda o beauty.

Cosa scrivere:
- "apertura": una frase di benvenuto della narratrice sulla mattinata, al massimo 20 parole, ispirata alle notizie di oggi.
- "trend": il tema di stile che ritorna di più nelle fonti di oggi.
  "nome": 2-5 parole; "perche": 2 frasi su cos'è e perché se ne parla adesso, solo dalle fonti;
  "palette": 4 colori ispirati al trend, ognuno con un nome evocativo in italiano e il codice esadecimale (#rrggbb);
  "idee": tre idee per indossarlo, con "occasione" = "Di giorno", "In ufficio", "La sera",
  e per ognuna "lei" e "lui": una frase pratica con capi comuni, che chiunque può avere nell'armadio.
- "notizie": da 12 a 24 notizie, unendo i titoli che parlano dello stesso fatto. Per ognuna:
  "sezione": "lanci" (nuovi prodotti, collezioni in negozio, collaborazioni, drop, linee beauty delle celebrità),
             "sfilate" (passerelle, collezioni presentate, direttori creativi, fashion week, red carpet),
             "trend" (tendenze, street style, cosa si indossa e si cerca online, discussioni social);
  "per": "lei", "lui" o "tutti";
  "tema": una tra abbigliamento, scarpe, borse, gioielli, beauty, profumi, sneaker, accessori;
  "titolo": inizia con "Avvistata:", "Avvistato:", "Avvistate:" o "Avvistati:", accordato con il soggetto, al massimo 14 parole
            (es. "Avvistata: Selena Gomez con un nuovo rossetto Rare Beauty");
  "testo": 1 o 2 frasi con la voce della narratrice;
  "spunto": per le sfilate e i trend, una frase su come rubare l'idea con capi comuni
            (es. "la camicia bianca sopra il lupetto nero: la versione da tutti i giorni"); per i lanci lascia "";
  "persone": i nomi delle persone famose citate (anche vuoto);
  "marchi": i marchi citati, scritti come li scrivono le fonti (anche vuoto);
  "fonti": i numeri dei titoli su cui si basa.
- Varia: lusso e passerelle, ma anche high street, sneaker e beauty; cerca un equilibrio tra lei e lui.
- Non ripetere le notizie già raccontate nei giorni scorsi, elencate in fondo, a meno che non ci sia un fatto nuovo.`;

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    apertura: { type: 'STRING' },
    trend: {
      type: 'OBJECT',
      properties: {
        nome: { type: 'STRING' },
        perche: { type: 'STRING' },
        palette: { type: 'ARRAY', items: { type: 'OBJECT', properties: { nome: { type: 'STRING' }, hex: { type: 'STRING' } }, required: ['nome', 'hex'] } },
        idee: { type: 'ARRAY', items: { type: 'OBJECT', properties: { occasione: { type: 'STRING' }, lei: { type: 'STRING' }, lui: { type: 'STRING' } }, required: ['occasione', 'lei', 'lui'] } },
        fonti: { type: 'ARRAY', items: { type: 'INTEGER' } },
      },
      required: ['nome', 'perche', 'palette', 'idee', 'fonti'],
    },
    notizie: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          sezione: { type: 'STRING', enum: ['lanci', 'sfilate', 'trend'] },
          per: { type: 'STRING', enum: ['lei', 'lui', 'tutti'] },
          tema: { type: 'STRING' },
          titolo: { type: 'STRING' },
          testo: { type: 'STRING' },
          spunto: { type: 'STRING' },
          persone: { type: 'ARRAY', items: { type: 'STRING' } },
          marchi: { type: 'ARRAY', items: { type: 'STRING' } },
          fonti: { type: 'ARRAY', items: { type: 'INTEGER' } },
        },
        required: ['sezione', 'per', 'tema', 'titolo', 'testo', 'fonti'],
      },
    },
  },
  required: ['apertura', 'trend', 'notizie'],
};

let ultimaGemini = 0;
let modelloUsato = null;

async function gemini(istruzioni, testo, schema) {
  const elenco = [...MODELLI];
  const scadenza = Date.now() + 25 * 60_000;
  for (const giro of [1, 2]) {
    for (const modello of elenco) {
      for (let tentativo = 1; tentativo <= 3; tentativo++) {
        if (Date.now() > scadenza) { log('  tempo massimo per Gemini raggiunto'); return null; }
        const pausa = ultimaGemini + PAUSA_GEMINI - Date.now();
        if (pausa > 0) await attendi(pausa);
        ultimaGemini = Date.now();
        let r, corpo;
        try {
          r = await fetch(`${process.env.GEMINI_BASE || 'https://generativelanguage.googleapis.com'}/v1beta/models/${modello}:generateContent`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-goog-api-key': CHIAVE },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: istruzioni }] },
              contents: [{ role: 'user', parts: [{ text: testo }] }],
              generationConfig: { responseMimeType: 'application/json', responseSchema: schema, temperature: 0.6, maxOutputTokens: 32768 },
            }),
            signal: AbortSignal.timeout(120_000),
          });
          corpo = await r.json();
        } catch (e) {
          log(`  ${modello} non risponde (${e.cause?.code || e.name})`);
          break;
        }
        if (r.ok) {
          const parti = corpo.candidates?.[0]?.content?.parts || [];
          const json = parti.filter(p => !p.thought).map(p => p.text || '').join('');
          try {
            const dati = JSON.parse(json);
            modelloUsato = modello;
            log(`  fatto con ${modello}`);
            return dati;
          } catch { log(`  ${modello}: risposta non leggibile (${corpo.candidates?.[0]?.finishReason})`); continue; }
        }
        const msg = String(corpo?.error?.message || r.status).slice(0, 120);
        if (r.status === 401 || r.status === 403) throw new Error(`Gemini ha rifiutato la chiave (${r.status}): ${msg}. Controlla il secret GEMINI_API_KEY.`);
        if (r.status === 429) {
          if (/per ?day|PerDay/i.test(JSON.stringify(corpo))) { log(`  ${modello}: quota giornaliera esaurita`); break; }
          const ritardo = corpo?.error?.details?.find(d => d.retryDelay)?.retryDelay;
          const secondi = Math.min(ritardo ? parseFloat(ritardo) : 60, 90);
          log(`  ${modello}: limite al minuto, attendo ${Math.round(secondi)} s`);
          await attendi(secondi * 1000 + 1000);
          continue;
        }
        log(`  ${modello}: errore ${r.status} (${msg})`);
        if (r.status === 400 || r.status === 404) break;
        if (r.status >= 500) await attendi(15_000 * tentativo);
      }
    }
    if (giro === 1) { log('  tutti i modelli sono occupati, riprovo tra due minuti'); await attendi(120_000); }
  }
  return null;
}

// ---------- 4. Il numero ----------

const PER = ['lei', 'lui', 'tutti'];
const SEZIONI = ['lanci', 'sfilate', 'trend'];
const TEMI = ['abbigliamento', 'scarpe', 'borse', 'gioielli', 'beauty', 'profumi', 'sneaker', 'accessori'];
const testo = (s, max = 600) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const hex = s => /^#[0-9a-f]{6}$/i.test(String(s).trim()) ? String(s).trim().toLowerCase() : null;

function fontiDi(indici, voci) {
  return [...new Set((indici || []).filter(i => Number.isInteger(i) && voci[i]))].slice(0, 4).map(i => voci[i]);
}

function notizia(n, voci) {
  const usate = fontiDi(n.fonti, voci);
  if (!usate.length) return null; // una notizia senza fonte non si pubblica
  const titolo = testo(n.titolo, 160);
  if (!titolo) return null;
  const conImmagine = usate.find(v => v.img);
  const testoPerMarchi = [titolo, n.testo, ...usate.map(v => v.t)].join(' — ');
  return {
    sezione: SEZIONI.includes(n.sezione) ? n.sezione : 'trend',
    per: PER.includes(n.per) ? n.per : 'tutti',
    tema: TEMI.includes(String(n.tema).toLowerCase()) ? String(n.tema).toLowerCase() : '',
    titolo,
    testo: testo(n.testo),
    spunto: testo(n.spunto, 300),
    persone: (n.persone || []).map(p => testo(p, 60)).filter(Boolean).slice(0, 4),
    marchi: marchiDi(n.marchi, testoPerMarchi),
    immagine: conImmagine ? { src: conImmagine.img, da: conImmagine.d, link: conImmagine.u } : null,
    fonti: usate.map(({ t, d, u }) => ({ t, d, u })),
  };
}

function soloTitoli(voci) {
  return voci.slice(0, 30).map(v => ({
    sezione: v.sezione, per: v.per, tema: '', titolo: v.t, testo: v.s, spunto: '', persone: [],
    marchi: marchiDi([], v.t), immagine: v.img ? { src: v.img, da: v.d, link: v.u } : null, fonti: [{ t: v.t, d: v.d, u: v.u }],
  }));
}

async function giaRaccontate() {
  try {
    const cartella = qui('../dati/archivio/');
    const file = (await readdir(cartella)).filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().reverse().slice(0, 3);
    const titoli = [];
    for (const f of file) titoli.push(...(JSON.parse(await readFile(new URL(f, cartella), 'utf8')).notizie || []).map(n => n.titolo));
    return titoli;
  } catch { return []; }
}

const fileRaccolta = qui('.raccolta.json');
let raccolta;
if (opz('--riusa-raccolta')) raccolta = JSON.parse(await readFile(fileRaccolta, 'utf8'));
else { raccolta = await raccogli(); await writeFile(fileRaccolta, JSON.stringify(raccolta)); }
const { voci, stato } = raccolta;

if (voci.length < 20) {
  console.error(`Solo ${voci.length} titoli raccolti: troppo pochi per un numero. Resta online quello di ieri.`);
  for (const s of stato) console.error(`  ${s.articoli ? 'ok ' : 'no '} ${s.url}${s.errore ? ' (' + s.errore + ')' : ''}`);
  process.exit(1);
}

const senzaAi = opz('--senza-ai') || !CHIAVE;
if (!CHIAVE && !opz('--senza-ai')) log('GEMINI_API_KEY mancante: salvo solo i titoli originali.');

let numero;
if (senzaAi) {
  numero = { apertura: '', trend: null, notizie: soloTitoli(voci), soloTitoli: true };
} else {
  const vecchi = await giaRaccontate();
  const elenco = voci.map((v, i) => `[${i}] ${v.t} (${v.d}; ${v.sezione}; ${v.per})` + (v.s && v.s !== v.t ? `\n    ${v.s}` : '')).join('\n');
  const coda = vecchi.length ? `\n\n### Già raccontate nei giorni scorsi\n${vecchi.map(t => '- ' + t).join('\n')}` : '';
  log(`Gemini: scrivo il numero da ${voci.length} titoli`);
  const r = await gemini(ISTRUZIONI, `### Titoli di oggi\n${elenco}${coda}`, SCHEMA);
  if (!r) { console.error('Gemini non ha risposto: resta online il numero di ieri.'); process.exit(1); }
  const notizie = (r.notizie || []).map(n => notizia(n, voci)).filter(Boolean);
  const t = r.trend || {};
  const trend = t.nome ? {
    nome: testo(t.nome, 80),
    perche: testo(t.perche),
    palette: (t.palette || []).map(c => ({ nome: testo(c.nome, 40), hex: hex(c.hex) })).filter(c => c.nome && c.hex).slice(0, 5),
    idee: (t.idee || []).map(x => ({ occasione: testo(x.occasione, 30), lei: testo(x.lei, 300), lui: testo(x.lui, 300) })).filter(x => x.occasione && (x.lei || x.lui)).slice(0, 3),
    fonti: fontiDi(t.fonti, voci).map(({ t, d, u }) => ({ t, d, u })),
  } : null;
  if (notizie.length < 5) { console.error(`Solo ${notizie.length} notizie con le loro fonti: resta online il numero di ieri.`); process.exit(1); }
  numero = { apertura: testo(r.apertura, 200), trend, notizie };
}

const adesso = new Date();
const giorno = adesso.toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' }); // AAAA-MM-GG
const uscita = { data: giorno, generato: adesso.toISOString(), modello: senzaAi ? null : modelloUsato, ...numero };

if (opz('--prova')) {
  await writeFile(qui('.prova.json'), JSON.stringify(uscita, null, 1));
  console.log(`\n${uscita.apertura}`);
  if (uscita.trend) {
    console.log(`\n★ Il trend: ${uscita.trend.nome}\n  ${uscita.trend.perche}`);
    console.log('  ' + uscita.trend.palette.map(c => `${c.nome} ${c.hex}`).join(' · '));
    for (const x of uscita.trend.idee) console.log(`  ${x.occasione} — lei: ${x.lei} | lui: ${x.lui}`);
  }
  for (const n of uscita.notizie) {
    console.log(`\n[${n.sezione} · ${n.per}${n.tema ? ' · ' + n.tema : ''}] ${n.titolo}\n  ${n.testo}`);
    if (n.spunto) console.log(`  ✂ ${n.spunto}`);
    if (n.marchi.length) console.log('  marchi: ' + n.marchi.map(m => `${m.nome} → ${m.url}${m.ufficiale ? '' : ' (ricerca)'}`).join(', '));
    console.log(`  ${n.immagine ? 'con immagine' : 'senza immagine'} · fonti: ${n.fonti.map(f => f.d).join(', ')}`);
  }
  console.log('\nFonti:');
  for (const s of stato) console.log(`  ${s.articoli ? 'ok ' : 'no '} ${String(s.articoli).padStart(3)}  ${s.url}${s.errore ? ' (' + s.errore + ')' : ''}`);
  log('Prova salvata in gloss/sorgenti/.prova.json (il sito non è stato toccato)');
} else {
  const dati = qui('../dati/');
  const archivio = qui('../dati/archivio/');
  await mkdir(archivio, { recursive: true });
  await writeFile(new URL('oggi.json', dati), JSON.stringify(uscita));
  await writeFile(new URL(`${giorno}.json`, archivio), JSON.stringify(uscita));
  const tutti = (await readdir(archivio)).filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().reverse();
  for (const f of tutti.slice(GIORNI_ARCHIVIO)) await unlink(new URL(f, archivio));
  await writeFile(new URL('indice.json', archivio), JSON.stringify(tutti.slice(0, GIORNI_ARCHIVIO).map(f => f.slice(0, 10))));
  log(`Fatto: il numero del ${giorno} con ${uscita.notizie.length} notizie.`);
}
