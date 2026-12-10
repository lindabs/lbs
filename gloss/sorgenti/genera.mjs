// GLOSS by LBS: il numero del mattino. Legge i feed pubblici di riviste di moda, beauty e streetwear
// e decine di ricerche su Google News (lanci, sfilate, collaborazioni, beauty, sneaker, red carpet),
// poi fa scrivere a Gemini (piano gratuito) il trend del giorno e le notizie in italiano, con voce pettegola
// ma fatti presi solo dalle fonti, e gli fa rileggere i testi come farebbe un caporedattore.
// Se le notizie sono troppe, le migliori escono oggi e le altre restano in riserva per il numero di domani.
// Nessuna dipendenza da installare.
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

// Flash scrive meglio in italiano; se è occupato o ha finito la quota del giorno si passa a Flash-Lite.
const MODELLI = [process.env.GEMINI_MODEL || 'gemini-flash-latest', process.env.GEMINI_RISERVA || 'gemini-flash-lite-latest'];
const CHIAVE = process.env.GEMINI_API_KEY;
const PAUSA_GEMINI = 12_000;   // per restare sotto il limite al minuto del piano gratuito
const ORE = 36;                // quanto indietro guardare nei feed
const PER_FONTE = 14;          // titoli al massimo da ogni feed, così nessuna rivista copre le altre
const PER_RICERCA = 8;         // titoli al massimo da ogni ricerca su Google News
const TITOLI_MAX = 420;        // titoli al massimo mandati a Gemini
const IN_PARALLELO = 8;        // feed letti insieme, per non tempestare nessun sito
const PUBBLICA_MAX = 20;       // carte al massimo nel mazzo del giorno (più il trend)
const DA_IERI_MAX = 4;         // posti nel mazzo per le notizie rimaste in riserva dal giorno prima
const RISERVA_MAX = 16;        // notizie al massimo conservate per domani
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
  ['https://www.glamour.com/feed/rss', 'trend', 'lei'],
  ['https://www.allure.com/feed/rss', 'lanci', 'lei'],
  ['https://www.whowhatwear.com/rss', 'trend', 'lei'],
  ['https://fashionista.com/.rss/full/', 'lanci', 'tutti'],
  ['https://wwd.com/feed/', 'sfilate', 'tutti'],
  ['https://wwd.com/beauty-industry-news/feed/', 'lanci', 'tutti'],
  ['https://footwearnews.com/feed/', 'lanci', 'tutti'],
  ['https://www.theguardian.com/fashion/rss', 'trend', 'tutti'],
  ['https://rss.nytimes.com/services/xml/rss/nyt/FashionandStyle.xml', 'trend', 'tutti'],
  ['https://www.vogue.co.uk/feed/rss', 'sfilate', 'tutti'],
  ['https://www.teenvogue.com/feed/rss', 'trend', 'lei'],
  ['https://www.vanityfair.it/feed/rss', 'lanci', 'tutti'],
  ['https://www.vanityfair.com/feed/rss', 'lanci', 'tutti'],
  ['https://www.iodonna.it/feed/', 'trend', 'lei'],
  // uomo e streetwear
  ['https://www.gq.com/feed/rss', 'lanci', 'lui'],
  ['https://www.gqitalia.it/feed/rss', 'lanci', 'lui'],
  ['https://www.esquire.com/rss/all.xml/', 'lanci', 'lui'],
  ['https://www.esquire.com/it/rss/all.xml/', 'lanci', 'lui'],
  ['https://hypebeast.com/feed', 'lanci', 'tutti'],
  ['https://www.highsnobiety.com/feed/', 'lanci', 'tutti'],
  ['https://www.dazeddigital.com/rss', 'trend', 'tutti'],
  ['https://sneakernews.com/feed/', 'lanci', 'tutti'],
  // trend online: cosa si cerca in Italia (Reddit dai server di GitHub non risponde, quindi non c'è)
  ['https://trends.google.com/trending/rss?geo=IT', 'trend', 'tutti'],
];

// Le ricerche: Google News restituisce gli articoli delle ultime 24 ore di qualsiasi testata, anche di quelle
// che non hanno un feed o che non lo danno ai server di GitHub (per quelle si cerca con site:).
// [parole, sezione, per, lingua]. Si aggiungono e si tolgono liberamente.
const RICERCHE = [
  // in italiano
  ['nuova collezione moda', 'lanci', 'tutti', 'it'],
  ['capsule collection collaborazione', 'lanci', 'tutti', 'it'],
  ['nuova linea make-up', 'lanci', 'lei', 'it'],
  ['nuova fragranza', 'lanci', 'tutti', 'it'],
  ['nuovo rossetto OR nuovo mascara OR nuova skincare', 'lanci', 'lei', 'it'],
  ['sneaker in uscita', 'lanci', 'tutti', 'it'],
  ['sfilata collezione', 'sfilate', 'tutti', 'it'],
  ['direttore creativo maison', 'sfilate', 'tutti', 'it'],
  ['red carpet look', 'sfilate', 'tutti', 'it'],
  ['moda uomo tendenze', 'trend', 'lui', 'it'],
  ['look uomo celebrità', 'trend', 'lui', 'it'],
  ['tendenze moda TikTok', 'trend', 'tutti', 'it'],
  ['street style', 'trend', 'tutti', 'it'],
  // in inglese
  ['celebrity launches beauty brand', 'lanci', 'lei', 'en'],
  ['launches fashion collection', 'lanci', 'tutti', 'en'],
  ['fashion collaboration drop', 'lanci', 'tutti', 'en'],
  ['new fragrance launch', 'lanci', 'tutti', 'en'],
  ['sneaker release date', 'lanci', 'tutti', 'en'],
  ['menswear collection', 'lanci', 'lui', 'en'],
  ['runway show collection review', 'sfilate', 'tutti', 'en'],
  ['creative director appointed fashion house', 'sfilate', 'tutti', 'en'],
  ['red carpet fashion', 'sfilate', 'tutti', 'en'],
  ['celebrity outfit spotted', 'trend', 'tutti', 'en'],
  ['viral fashion trend', 'trend', 'tutti', 'en'],
  ['TikTok beauty trend', 'trend', 'lei', 'en'],
  ['men style trend', 'trend', 'lui', 'en'],
  ['best dressed men', 'trend', 'lui', 'en'],
  ["men's fashion week", 'sfilate', 'lui', 'en'],
  // testate che non danno il feed ai server di GitHub
  ['site:businessoffashion.com', 'sfilate', 'tutti', 'en'],
  ['site:pambianconews.com', 'sfilate', 'tutti', 'it'],
  ['site:fashionnetwork.com moda', 'sfilate', 'tutti', 'it'],
  ['site:donnamoderna.com moda', 'trend', 'lei', 'it'],
  ['site:people.com style', 'lanci', 'tutti', 'en'],
  ['site:thecut.com fashion', 'trend', 'lei', 'en'],
  ['site:marieclaire.com fashion', 'lanci', 'lei', 'en'],
  ['site:refinery29.com fashion', 'trend', 'lei', 'en'],
];
const LINGUE = { it: 'hl=it&gl=IT&ceid=IT:it', en: 'hl=en-US&gl=US&ceid=US:en' };
const ricerca = ([parole, sezione, per, lingua]) =>
  [`https://news.google.com/rss/search?q=${encodeURIComponent(parole + ' when:1d')}&${LINGUE[lingua]}`, sezione, per];

// Per le prove si possono usare altri feed: GLOSS_FEED="https://...,https://..." (allora niente ricerche)
const FEED = process.env.GLOSS_FEED ? process.env.GLOSS_FEED.split(',').map(u => [u.trim(), 'trend', 'tutti'])
  : [...FEED_PREDEFINITI, ...RICERCHE.map(ricerca)];
const eRicerca = url => /news\.google\.com\/rss\/search/.test(url);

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
    const notizieGoogle = /news\.google\.com\/rss\/articles/i.test(xml);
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
      if (notizieGoogle) { // il titolo finisce con « - Testata» e la testata vera è nel campo source
        const fonte = x.match(/<source[^>]*url="([^"]+)"[^>]*>([\s\S]*?)<\/source>/i);
        if (fonte) { const nome = decodifica(fonte[2]); if (nome && t.endsWith(' - ' + nome)) t = t.slice(0, -nome.length - 3); }
        s = '';
        return { t, s, u, d: dominioDi(fonte?.[1] || '') || 'news.google.com', img: '', sezione, per, data };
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
  const risultati = new Array(FEED.length);
  let prossimo = 0;
  await Promise.all(Array.from({ length: IN_PARALLELO }, async () => {
    while (prossimo < FEED.length) { const i = prossimo++; risultati[i] = await leggiFeed(FEED[i]); }
  }));
  const visti = new Set();
  const voci = [];
  // un giro per volta su tutte le fonti: così entrano i titoli più recenti di ognuna
  const code = risultati.map(r => r.voci.sort((a, b) => (b.data || 0) - (a.data || 0)).slice(0, eRicerca(r.url) ? PER_RICERCA : PER_FONTE));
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
  const ricerche = stato.filter(s => eRicerca(s.url));
  log(`Titoli raccolti: ${voci.length} da ${stato.filter(s => s.articoli && !eRicerca(s.url)).length} feed su ${FEED.length - ricerche.length}` +
    ` e ${ricerche.filter(s => s.articoli).length} ricerche su ${ricerche.length}`);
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

const VOCE = `La voce di GLOSS:
- Una narratrice che sa tutto di tutti: ironica, pungente, elegante. Fa sorridere con una frecciatina, mai con una parolaccia.
  Pensa a una editor di moda brillante che spettegola al bar, non a un commento sotto un post.
- Frasi brevi e precise, con verbi forti e dettagli concreti presi dalle fonti (il colore, il tessuto, il nome del capo).
- Una sola battuta per notizia, alla fine o nel punto giusto. Meglio un'allusione che una spiegazione.
- Vietato: volgarità, insulti, sarcasmo cattivo, giudizi sul corpo, maiuscole urlate, più di un punto esclamativo, emoji.
- Vietate le frasi vuote o goffe, per esempio:
  «questa cosa è qualcosa che mi piace», «è sicuramente qualcosa da tenere d'occhio», «non vediamo l'ora»,
  «un must-have assoluto», «iconico» e «di tendenza» usati come riempitivo, «che dire?», «insomma»,
  «continua a scrivere la sua storia», «fa battere il cuore», «non smette di stupire», «un tuffo nel passato»,
  «non è mai stato così…», «non passa inosservato», «vietato passare inosservate», «continua la sua marcia»,
  «senza rinunciare allo stile», «prima di subito», «i paparazzi esultano», «c'è da scommettere che»,
  «quando X incontra Y», chiudere con una morale generica che andrebbe bene per qualsiasi notizia,
  ripetere la stessa parola nella stessa frase, cominciare due notizie nello stesso modo.
- Niente parole inglesi quando esiste quella italiana (no «fare il prowl»): restano i nomi dei capi e dei marchi
  che in Italia si dicono così (sneaker, drop, red carpet).
- Esempi del tono giusto (lo stile, non i fatti):
  «Il rossetto è nude, il nome no: Selena sa sempre come farsi notare.»
  «Cappotto lungo, spalle importanti e zero gioielli: a Milano il minimalismo si è messo i tacchi.»
  «Le sneaker escono sabato. Le code, a quanto pare, sono già uscite.»
  «Nessuno l'ha confermato, ma quel bomber è passato per troppe spalle famose per essere un caso.»
- Niente riferimenti al tempo come «oggi», «stamattina», «ieri»: una notizia può uscire anche il giorno dopo.`;

const ISTRUZIONI = `Sei la redazione di GLOSS by LBS, una rassegna di moda del mattino scritta in italiano.
Ricevi titoli di articoli pubblicati nelle ultime ore da riviste di moda, beauty e streetwear e da ricerche sulle notizie,
numerati da 0. Ognuno ha tra parentesi la fonte, una sezione suggerita e per chi è (lei, lui, tutti); alcuni hanno un breve sommario.

${VOCE}

Regole sui fatti, da rispettare sempre:
- Usa SOLO i fatti contenuti nei titoli e nei sommari. Non inventare prodotti, prezzi, date, collaborazioni, nomi o citazioni.
- La voce può essere maliziosa, i fatti no: se una cosa è una voce di corridoio o un'indiscrezione, dillo ("pare che", "si mormora").
- Mai commenti sul corpo, sul peso o sull'età delle persone. Mai insinuazioni sulla vita privata che non siano nelle fonti.
- Niente notizie su bambini e ragazzi minorenni, nemmeno se sono figli di famiglie reali o di celebrità.
- Traduci con cura dall'inglese: se non sei sicura di cosa voglia dire un'espressione (per esempio «chinstrap beard»
  è un tipo di barba, non un cinturino), scrivila in modo semplice o scegli un'altra notizia.
- Ignora offerte e sconti, liste di acquisti sponsorizzate, oroscopi, ricette e notizie che non riguardano moda, beauty o stile:
  giocattoli, gadget, auto, sport, arredamento e aste di oggetti entrano solo se parlano di un capo, un accessorio o un prodotto beauty.
- Le "Ricerche in crescita su Google" e le discussioni di Reddit servono a capire di cosa si parla: usale solo se riguardano moda o beauty.

Cosa scrivere:
- "apertura": una frase di benvenuto della narratrice sulla mattinata, al massimo 20 parole, ispirata alle notizie di oggi.
- "trend": il tema di stile che ritorna di più nelle fonti di oggi.
  "nome": 2-5 parole; "perche": 2 frasi su cos'è e perché se ne parla adesso, solo dalle fonti;
  "palette": 4 colori ispirati al trend, ognuno con un nome evocativo in italiano e il codice esadecimale (#rrggbb);
  "idee": tre idee per indossarlo, con "occasione" = "Di giorno", "In ufficio", "La sera",
  e per ognuna "lei" e "lui": una frase pratica con capi comuni, che chiunque può avere nell'armadio.
- "notizie": da 26 a 36 notizie, unendo i titoli che parlano dello stesso fatto.
  Mettile in ordine: prima le più succose e sorprendenti, poi le altre: le ultime potrebbero uscire domani.
  Nelle prime venti alterna le sezioni, lusso e high street, e metti almeno 5 notizie per lui
  (moda uomo, celebrità maschili, sneaker, orologi, grooming) e almeno 5 per lei.
  Per ognuna:
  "sezione": "lanci" (nuovi prodotti, collezioni in negozio, collaborazioni, drop, linee beauty delle celebrità),
             "sfilate" (passerelle, collezioni presentate, direttori creativi, fashion week, red carpet),
             "trend" (tendenze, street style, look delle celebrità fuori dal red carpet, cosa si cerca online);
  "per": "lei", "lui" o "tutti": conta chi lo indossa o a chi è rivolto (un uomo famoso con una borsa è "lui");
  "minori": true se la notizia riguarda bambini o ragazzi minorenni (queste notizie non vengono pubblicate), altrimenti false;
  "tema": una tra abbigliamento, scarpe, borse, gioielli, beauty, profumi, sneaker, accessori;
  "titolo": inizia sempre con "Avvistata:", "Avvistato:", "Avvistate:" o "Avvistati:", con i due punti, accordato con il soggetto, al massimo 14 parole.
            Il soggetto è chi o cosa è stato visto: una persona, un capo, un prodotto, una collezione
            (es. "Avvistata: Selena Gomez con un nuovo rossetto Rare Beauty", "Avvistate: le sneaker Celine x Reebok in bordeaux");
  "testo": 1 o 2 frasi con la voce della narratrice;
  "spunto": per le sfilate e i trend, una frase concreta su come rifare il look con capi che si trovano in qualsiasi armadio
            o negozio: quali capi, come abbinarli, con cosa (es. "camicia bianca sopra un lupetto nero, jeans dritti e mocassini").
            Ogni spunto deve essere diverso dagli altri, senza formule ripetute. Se non c'è un look da rifare
            (un profumo, un'acconciatura, un oggetto, una nomina) o per i lanci, lascia "";
  "marchi": solo marchi di moda, beauty, gioielli e orologi (non squadre, musei o aziende di altri settori), scritti come nelle fonti;
  "persone": i nomi delle persone famose citate (anche vuoto);
  "fonti": i numeri dei titoli su cui si basa.
- Varia: lusso e passerelle, ma anche high street, sneaker e beauty; cerca un equilibrio tra lei e lui.
- Non ripetere le notizie già raccontate nei giorni scorsi, elencate in fondo, a meno che non ci sia un fatto nuovo.`;

const REVISIONE = `Sei la caporedattrice di GLOSS by LBS, una rassegna di moda in italiano.
Ricevi in JSON i testi scritti dalla redazione, ognuno con i titoli degli articoli da cui è nato ("fonti").
Rileggili con occhio severo: il lettore deve sorridere, non sbadigliare.

${VOCE}

Regole:
- Non aggiungere fatti: niente nomi, marchi, prodotti, numeri, date o luoghi che non siano nel testo o nelle sue fonti.
- Controlla che il testo dica quello che dicono le fonti: se c'è un errore di traduzione o un fatto che le fonti non dicono, correggilo.
- I titoli devono restare all'inizio con "Avvistata:", "Avvistato:", "Avvistate:" o "Avvistati:", al massimo 14 parole.
- "testo": 1 o 2 frasi. "spunto": una frase pratica, o vuoto se era vuoto. "apertura": al massimo 20 parole.
- Ogni "testo" deve avere la sua battuta: una frecciatina ironica legata a quella notizia. Non toglierla mai:
  se è generica o vietata, sostituiscila con una migliore; se manca, aggiungila. Un testo solo informativo è un testo sbagliato.
- Riscrivi ogni frase fatta o vietata (vedi sopra), ogni battuta generica che andrebbe bene per qualsiasi notizia,
  ogni frase goffa, ripetuta o volgare. Se un testo è già brillante e preciso, restituiscilo uguale.
- "spunto" deve dire quali capi comuni usare e come abbinarli; se è vago o non ha senso (per esempio per un profumo
  o un oggetto), lascialo vuoto.
- Fai in modo che due notizie non comincino allo stesso modo e che le battute non si somiglino tutte.
- Restituisci tutte le notizie, con lo stesso "id".`;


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
          minori: { type: 'BOOLEAN' },
        },
        required: ['sezione', 'per', 'tema', 'titolo', 'testo', 'fonti', 'minori'],
      },
    },
  },
  required: ['apertura', 'trend', 'notizie'],
};

const SCHEMA_REVISIONE = {
  type: 'OBJECT',
  properties: {
    apertura: { type: 'STRING' },
    trend_perche: { type: 'STRING' },
    notizie: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { id: { type: 'INTEGER' }, titolo: { type: 'STRING' }, testo: { type: 'STRING' }, spunto: { type: 'STRING' } },
        required: ['id', 'titolo', 'testo', 'spunto'],
      },
    },
  },
  required: ['apertura', 'notizie'],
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
              generationConfig: { responseMimeType: 'application/json', responseSchema: schema, temperature: 0.7, maxOutputTokens: 32768 },
            }),
            signal: AbortSignal.timeout(300_000), // Flash ragiona prima di scrivere: con 400 titoli ci mette qualche minuto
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

// «Avvistata la borsa…» diventa «Avvistata: la borsa…», come vuole la pagina
const avvistato = t => t.replace(/^(avvistat[aoie])\b\s*[:,.–-]?\s*/i, (_, a) => a[0].toUpperCase() + a.slice(1).toLowerCase() + ': ');

function notizia(n, voci) {
  const usate = fontiDi(n.fonti, voci);
  if (!usate.length) return null; // una notizia senza fonte non si pubblica
  const titolo = avvistato(testo(n.titolo, 160));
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

// La rilettura cambia solo le parole: se in un testo compare un numero o un nome che prima non c'era,
// si tiene la versione della redazione.
const minuscolo = s => String(s).toLowerCase();
function fedele(nuovo, vecchio, extra = '') {
  const base = minuscolo(vecchio + ' ' + extra);
  if ((nuovo.match(/\d+/g) || []).some(n => !base.includes(n))) return false;
  for (const frase of nuovo.split(/(?<=[.!?…:;»«"])\s+/)) {
    const nomi = (frase.match(/[\p{Lu}][\p{L}\p{M}'’&.-]*/gu) || []);
    const inizio = frase.replace(/^[^\p{L}]+/u, '');
    for (const n of nomi) {
      if (inizio.startsWith(n) || n.length < 2) continue;
      if (!base.includes(minuscolo(n.replace(/[.'’-]+$/, '')))) return false;
    }
  }
  return true;
}

async function rileggi(numero) {
  const testi = {
    apertura: numero.apertura,
    trend_perche: numero.trend?.perche || '',
    notizie: numero.notizie.map((n, id) => ({ id, titolo: n.titolo, testo: n.testo, spunto: n.spunto, fonti: n.fonti.map(f => f.t) })),
  };
  log(`Gemini: rileggo ${testi.notizie.length} notizie`);
  const r = await gemini(REVISIONE, JSON.stringify(testi), SCHEMA_REVISIONE);
  if (!r) { log('  rilettura non riuscita: tengo i testi della redazione'); return 0; }
  let cambiate = 0, scartate = 0;
  const scegli = (nuovo, vecchio, max, extra) => {
    const t = testo(nuovo, max);
    if (!t || t === vecchio) return vecchio;
    if (!fedele(t, vecchio, extra)) { scartate++; return vecchio; }
    cambiate++;
    return t;
  };
  numero.apertura = scegli(r.apertura, numero.apertura, 200, '');
  if (numero.trend && r.trend_perche) numero.trend.perche = scegli(r.trend_perche, numero.trend.perche, 600, '');
  for (const x of r.notizie || []) {
    const n = numero.notizie[x.id];
    if (!n) continue;
    const contesto = [n.titolo, n.testo, n.spunto, ...n.fonti.map(f => f.t)].join(' ');
    const titoloNuovo = avvistato(testo(x.titolo, 160));
    if (/^Avvistat[aoie]:/i.test(titoloNuovo)) n.titolo = scegli(titoloNuovo, n.titolo, 160, contesto);
    n.testo = scegli(x.testo, n.testo, 600, contesto);
    if (n.spunto && x.spunto === '') { n.spunto = ''; cambiate++; }
    else if (n.spunto) n.spunto = scegli(x.spunto, n.spunto, 300, contesto);
  }
  log(`  ${cambiate} testi ritoccati` + (scartate ? `, ${scartate} proposte scartate perché aggiungevano nomi o numeri` : ''));
  return cambiate;
}

// La riserva: le notizie avanzate dal numero precedente (al massimo di due giorni fa) che non sono già uscite.
async function riservaDiIeri(giorno, giaUscite, urlDiOggi) {
  try {
    const cartella = qui('../dati/archivio/');
    const limite = new Date(Date.parse(giorno) - 2 * 86400_000).toISOString().slice(0, 10);
    const f = (await readdir(cartella)).filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f) && f.slice(0, 10) < giorno && f.slice(0, 10) >= limite).sort().pop();
    if (!f) return [];
    const usati = new Set(giaUscite.map(normalizza));
    return (JSON.parse(await readFile(new URL(f, cartella), 'utf8')).riserva || [])
      .filter(n => !usati.has(normalizza(n.titolo)) && !(n.fonti || []).some(x => urlDiOggi.has(x.u)));
  } catch { return []; }
}

// Il mazzo: le migliori di oggi, e ogni quattro carte una rimasta da ieri.
function componiMazzo(nuove, daIeri) {
  const oggiN = Math.min(nuove.length, PUBBLICA_MAX - Math.min(daIeri.length, DA_IERI_MAX));
  const ieri = daIeri.slice(0, PUBBLICA_MAX - oggiN).map(n => ({ ...n, daIeri: true }));
  const mazzo = [];
  let j = 0;
  nuove.slice(0, oggiN).forEach((n, i) => { mazzo.push(n); if ((i + 1) % 4 === 0 && j < ieri.length) mazzo.push(ieri[j++]); });
  while (j < ieri.length) mazzo.push(ieri[j++]);
  return { mazzo, riserva: nuove.slice(oggiN, oggiN + RISERVA_MAX) };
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

let numero, vecchi = [], riserva = [];
const adesso = new Date();
const giorno = adesso.toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' }); // AAAA-MM-GG
if (senzaAi) {
  numero = { apertura: '', trend: null, notizie: soloTitoli(voci), soloTitoli: true };
} else {
  vecchi = await giaRaccontate();
  const elenco = voci.map((v, i) => `[${i}] ${v.t} (${v.d}; ${v.sezione}; ${v.per})` + (v.s && v.s !== v.t ? `\n    ${v.s}` : '')).join('\n');
  const coda = vecchi.length ? `\n\n### Già raccontate nei giorni scorsi\n${vecchi.map(t => '- ' + t).join('\n')}` : '';
  log(`Gemini: scrivo il numero da ${voci.length} titoli`);
  const r = await gemini(ISTRUZIONI, `### Titoli di oggi\n${elenco}${coda}`, SCHEMA);
  if (!r) { console.error('Gemini non ha risposto: resta online il numero di ieri.'); process.exit(1); }
  const notizie = (r.notizie || []).filter(n => !n.minori).map(n => notizia(n, voci)).filter(Boolean);
  const t = r.trend || {};
  const trend = t.nome ? {
    nome: testo(t.nome, 80),
    perche: testo(t.perche),
    palette: (t.palette || []).map(c => ({ nome: testo(c.nome, 40), hex: hex(c.hex) })).filter(c => c.nome && c.hex).slice(0, 5),
    idee: (t.idee || []).map(x => ({ occasione: testo(x.occasione, 30), lei: testo(x.lei, 300), lui: testo(x.lui, 300) })).filter(x => x.occasione && (x.lei || x.lui)).slice(0, 3),
    fonti: fontiDi(t.fonti, voci).map(({ t, d, u }) => ({ t, d, u })),
  } : null;
  const urlDiOggi = new Set(notizie.flatMap(n => n.fonti.map(f => f.u)));
  const daIeri = await riservaDiIeri(giorno, vecchi, urlDiOggi);
  const composto = componiMazzo(notizie, daIeri);
  riserva = composto.riserva;
  log(`Mazzo: ${composto.mazzo.length} carte (${composto.mazzo.filter(n => n.daIeri).length} rimaste da ieri), ${riserva.length} in riserva per domani`);
  if (composto.mazzo.length < 5) { console.error(`Solo ${composto.mazzo.length} notizie con le loro fonti: resta online il numero di ieri.`); process.exit(1); }
  numero = { apertura: testo(r.apertura, 200), trend, notizie: composto.mazzo };
  // si rilegge anche la riserva, così domani è già pronta; le notizie di ieri sono già state rilette
  const daRileggere = { apertura: numero.apertura, trend, notizie: [...numero.notizie.filter(n => !n.daIeri), ...riserva] };
  await rileggi(daRileggere);
  numero.apertura = daRileggere.apertura;
}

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
    console.log(`\n[${n.daIeri ? 'DA IERI · ' : ''}${n.sezione} · ${n.per}${n.tema ? ' · ' + n.tema : ''}] ${n.titolo}\n  ${n.testo}`);
    if (n.spunto) console.log(`  ✂ ${n.spunto}`);
    if (n.marchi.length) console.log('  marchi: ' + n.marchi.map(m => `${m.nome} → ${m.url}${m.ufficiale ? '' : ' (ricerca)'}`).join(', '));
    console.log(`  ${n.immagine ? 'con immagine' : 'senza immagine'} · fonti: ${n.fonti.map(f => f.d).join(', ')}`);
  }
  if (riserva.length) {
    console.log(`\nIn riserva per domani (${riserva.length}):`);
    for (const n of riserva) console.log(`  - ${n.titolo}`);
  }
  console.log('\nFonti:');
  for (const s of stato) console.log(`  ${s.articoli ? 'ok ' : 'no '} ${String(s.articoli).padStart(3)}  ${s.url}${s.errore ? ' (' + s.errore + ')' : ''}`);
  log('Prova salvata in gloss/sorgenti/.prova.json (il sito non è stato toccato)');
} else {
  const dati = qui('../dati/');
  const archivio = qui('../dati/archivio/');
  await mkdir(archivio, { recursive: true });
  await writeFile(new URL('oggi.json', dati), JSON.stringify(uscita));
  await writeFile(new URL(`${giorno}.json`, archivio), JSON.stringify({ ...uscita, riserva }));
  const tutti = (await readdir(archivio)).filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().reverse();
  for (const f of tutti.slice(GIORNI_ARCHIVIO)) await unlink(new URL(f, archivio));
  await writeFile(new URL('indice.json', archivio), JSON.stringify(tutti.slice(0, GIORNI_ARCHIVIO).map(f => f.slice(0, 10))));
  log(`Fatto: il numero del ${giorno} con ${uscita.notizie.length} notizie e ${riserva.length} in riserva.`);
}
