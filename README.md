# LBS

Biglietto da visita digitale e progetti formali di LBS.

- **Biglietto da visita**: https://lindabs.github.io/lbs/
- **Ciak, si sceglie** (il gioco per scegliere il film in due): https://lindabs.github.io/lbs/ciak/
- **La cartolina che si apre** (l'annuncio di un viaggio a sorpresa): https://lindabs.github.io/lbs/cartolina/
  esempi: [Santorini](https://lindabs.github.io/lbs/cartolina/per-te/#santorini) · [Parigi](https://lindabs.github.io/lbs/cartolina/per-te/#parigi)
- **Buon Appetito** (cena di festa a tappe): https://lindabs.github.io/lbs/cena/
- **Il mondo stamattina** (notiziario del mattino sul globo): https://lindabs.github.io/lbs/mondo/
- **Il cielo è di tutti** (tour virtuale in 3D dell'Open Day): https://lindabs.github.io/lbs/openday/
- **GLOSS by LBS** (la moda del mattino: lanci, sfilate e trend, per lei e per lui): https://lindabs.github.io/lbs/gloss/

## Come è organizzata la repository

```
index.html          il biglietto da visita (pagina principale)
anteprima.jpg       l'immagine che compare quando il link viene condiviso (WhatsApp, social)
qr-biglietto.png    il QR code che apre il biglietto
ciak/               Ciak, si sceglie (pagina pubblica e anteprima)
ciak/sorgenti/      archivio dei film, trame, script per TMDB e per ricostruire la pagina
cartolina/          La cartolina che si apre: la pagina "Crea la tua cartolina" (chi regala)
cartolina/per-te/   la busta che apre chi riceve
cartolina/mete.js   le mete (disegni, francobolli, indizi e testi predefiniti) e la codifica del link
cartolina/mete.css  caratteri e animazioni delle illustrazioni, condivisi dalle due pagine
cartolina/caratteri/ caratteri ospitati in locale (nessuna richiesta a Google Fonts)
cartolina/sorgenti/ vetrina e script per rigenerare anteprime e miniatura del biglietto
cena/index.html     Buon Appetito: percorso a tappe, piano della serata e invito per gli ospiti
cena/anteprima.jpg  l'immagine di anteprima del link della cena
mondo/index.html    Il mondo stamattina: il globo e il pannello delle notizie
mondo/anteprima.jpg l'immagine di anteprima del link del mondo
mondo/dati/         paesi, confini e il notiziario del giorno (oggi-it.json, più l'archivio di 30 giorni)
mondo/sorgenti/     lo script del mattino (genera.mjs) e quello che prepara paesi e confini
mondo/lib/          globe.gl, ospitato in locale
.github/workflows/mondo.yml  l'automatismo che ogni mattina scrive il notiziario
openday/index.html  Il cielo è di tutti: la pagina del tour (interfaccia e stili)
openday/app/        il tour: dati.js (tutti i testi), stanze.js, luce.js, ombre.js, racconto.js, main.js
openday/lib/        three.js, ospitato in locale
gloss/index.html    GLOSS by LBS: la pagina del numero del mattino
gloss/dati/         il numero di oggi (oggi.json) e l'archivio di 30 giorni, scritti dall'automatismo
gloss/sorgenti/     lo script del mattino (genera.mjs), i siti dei marchi (marchi.json) e l'anteprima del link
.github/workflows/gloss.yml  l'automatismo che ogni mattina scrive il numero
```

### Aggiornare Ciak
Dentro `ciak/sorgenti/`: aggiungi i film in `films_src.py`, poi
`python3 fetch_tmdb.py && python3 fetch_providers.py && python3 build.py --sito ../index.html`.
Gli script leggono i dati da TMDB: la chiave non va mai scritta nei file.

### La cartolina che si apre
Un solo link per chi regala: `cartolina/`. Si sceglie la meta, si compila il modulo e si invia
il link su WhatsApp. Non si crea una pagina per ogni cartolina: nomi, date e messaggio viaggiano
dentro il link, dopo il `#` (es. `cartolina/per-te/#1Tcq…`). Quella parte dell'indirizzo non
arriva mai al server, e niente viene salvato. Chi ha il link può però leggerne il contenuto.

- Esempi pronti: `cartolina/per-te/#santorini` e `cartolina/per-te/#parigi`.
- `?anteprima` (usato dal pulsante "Prova la cartolina") ignora la data di apertura;
  `?attesa` mostra il conto alla rovescia.
- Per aggiungere una meta: una nuova voce in `METE` dentro `cartolina/mete.js`, con la sua
  funzione di disegno e il francobollo. Compare da sola nel modulo.
- Dopo aver cambiato le illustrazioni, rigenera anteprime e miniatura:
  `python3 -m http.server 8765`, poi `node cartolina/sorgenti/anteprima.js`.
  La miniatura `cartolina/sorgenti/miniatura.jpg` va poi incollata, in base64, nella galleria di `index.html`.

## Buon Appetito

Identità propria, «Lume di candela», distinta dal biglietto. Una sola pagina, senza cookie né tracciamento.
Cinque tappe (occasione, ospiti, esigenze, atmosfera, tempo ed energie) e un piano completo:
menù, lista della spesa, mise en place, playlist, tabella di marcia e invito da mandare su WhatsApp.

- Le risposte e il piano restano sul telefono di chi lo usa (localStorage).
- L'invito viaggia tutto dentro il link (`cena/#invito=…`): il sito non lo riceve.
- I font sono incorporati nella pagina, quindi nessuna richiesta a server esterni.
- Ricette, mise en place e playlist sono in fondo al file, negli oggetti `R`, `MISE` e `PL`:
  per aggiungere una ricetta basta copiare un blocco esistente e cambiarne i valori.

## Il mondo stamattina

Un globo da girare: si tocca un paese e si legge il notiziario del giorno, in italiano, con i link alle fonti.
Tutto gratuito: le notizie vengono da [GDELT](https://www.gdeltproject.org/), i riassunti dal piano gratuito
di Gemini, il lavoro lo fa GitHub Actions e il sito resta su GitHub Pages.

- Ogni mattina alle 3:37 UTC (4:37 in inverno, 5:37 in estate) parte `.github/workflows/mondo.yml`.
  Raccoglie i titoli delle ultime 24 ore dai feed RSS pubblici di alcune testate internazionali (BBC,
  Al Jazeera, DW, New York Times, ANSA…) e la stampa locale paese per paese da GDELT (al massimo un'ora: se è lento si prosegue con i soli feed),
  li fa riassumere a Gemini e salva `mondo/dati/oggi-it.json`.
- Serve il secret `GEMINI_API_KEY` (Settings → Secrets and variables → Actions), creato su Google AI Studio
  con un account senza fatturazione: così non può mai costare nulla. La chiave non va mai scritta nei file.
- Per una prova: Actions → «Il mondo stamattina» → Run workflow, con alcuni paesi nel campo (es. `IT,FR,SD`).
  Il risultato compare nel riepilogo dell'esecuzione e il sito non viene toccato. Lasciando il campo vuoto
  si genera e si pubblica il notiziario completo.
- In locale: `GEMINI_API_KEY=... node mondo/sorgenti/genera.mjs --solo IT,FR`
  (`--senza-ai` salva solo i titoli, `--riusa-raccolta` salta GDELT e riusa l'ultima raccolta).
- Se GDELT o Gemini non rispondono, resta online il notiziario del giorno prima. Se un gruppo di paesi
  non viene riassunto, il sito mostra i titoli originali.
- Il modello si cambia con le variabili `GEMINI_MODEL` e `GEMINI_RISERVA` (predefiniti `gemini-flash-lite-latest`,
  il più disponibile nel piano gratuito, e `gemini-flash-latest`). Per aggiungere l'inglese: `LINGUA=en`, le istruzioni in inglese in `genera.mjs`
  e un selettore nella pagina.

## Il cielo è di tutti

Il tour virtuale dell'Open Day, costruito dalla progettazione in sei tappe: si cammina nella scuola in 3D
con una guida di 5 anni, si toccano le stelline per leggere allestimento, materiali e ruoli.

- Tappa 1, ingresso: teli, stelle dorate, spirali, luci LED, parole dei bambini, tavolo dell'accoglienza.
- Tappa 2, aula immersiva: il cielo animato ispirato alla Notte Stellata su pareti e soffitto, musica, foto dei laboratori
  (il pulsante «Carica le foto dei laboratori» mette le vostre foto sul pannello).
- Tappa 3, atelier della luce: tavolo luminoso su cui posare sagome, gemme, acetati; la composizione si fotografa e riceve un titolo.
- Tappa 4, atelier delle ombre: ombre vere sul telo con lampada, torcia, tre luci colorate e proiettore, anche l'ombra del corpo.
- Tappa 5, angolo lettura: l'albo, le domande per la conversazione e i cartoncini «Nel mio cielo c'è…».
- Tappa 6, costellazione: ogni famiglia appende la sua stella; poi la frase conclusiva.
- «Progetto» riporta tutta la progettazione, con il materiale occorrente da spuntare; «Documentazione» raccoglie foto, frasi e stelle.
- Tutto resta sul dispositivo di chi lo usa (localStorage e IndexedDB). La musica è generata dal browser.
- Testi, parole dei bambini ed esempi si cambiano in `openday/app/dati.js`. Le parole appese all'ingresso sono esempi.
- Link diretto a una tappa: `openday/#tappa-4`.

## GLOSS by LBS

La moda del mattino, con la voce di una narratrice pettegola: ogni titolo si apre con «Avvistata:».
La grafica è quella di un blog di moda di metà anni 2000, nei colori bordeaux seta del biglietto: rosa antico a pois, widget nella colonna laterale.
Le notizie sono un mazzo di carte da sfogliare: a destra si salvano nei preferiti, a sinistra si passa, toccando si apre l'articolo completo.
La prima carta è il trend del giorno.
In alto il trend del giorno con la sua palette e tre idee per indossarlo (di giorno, in ufficio, la sera, per lei e per lui);
poi i post, di tre tipi: **Nuovi lanci** (prodotti, collaborazioni, linee beauty delle celebrità), **Dalle sfilate**
(con «Ruba l'idea»: come portare il look della passerella con quello che si ha già) e **Trend online**.

- Ogni mattina alle 5:07 UTC (6:07 in inverno, 7:07 in estate) parte `.github/workflows/gloss.yml`.
  GitHub a volte salta le partenze programmate: per questo ce ne sono due di riserva (6:37 e 8:07 UTC),
  che si fermano subito se il numero del giorno è già uscito. Legge i feed RSS
  pubblici di una quarantina di riviste di moda, beauty e streetwear (Vogue, Elle, Harper's Bazaar, GQ, Esquire, WWD,
  Hypebeast, Vanity Fair, Sneaker News…), le ricerche in crescita su Google
  in Italia e una ventina di ricerche su Google News, in italiano e in inglese (lanci, collaborazioni, sfilate,
  direttori creativi, red carpet, beauty, sneaker, trend su TikTok). Le ricerche sono nell'elenco `RICERCHE`.
  Poi Gemini scrive il numero in `gloss/dati/oggi.json` e lo rilegge come una caporedattrice: toglie le frasi goffe
  o vuote, senza aggiungere fatti (una frase riscritta con un nome o un numero nuovo viene scartata).
  Le regole sul tono sono in `VOCE`, in cima a `genera.mjs`. Usa lo stesso secret `GEMINI_API_KEY` del notiziario.
- Il mazzo ha al massimo 20 carte. Se le notizie sono di più, le migliori escono subito e le altre (fino a 16)
  restano in riserva, salvate nell'archivio del giorno. Il mattino dopo fino a 4 tornano nel mazzo con l'etichetta
  «da ieri» (di più se le notizie nuove sono poche), purché nel frattempo non siano già uscite.
- Ogni notizia ha il link all'articolo originale. I marchi elencati in `gloss/sorgenti/marchi.json` portano al sito
  ufficiale; gli altri aprono una ricerca. Per aggiungere un marchio basta una riga in quel file.
- Le immagini sono quelle che i feed stessi propongono: la pagina le mostra collegate all'articolo, non le copia.
- «Chi seguo»: si segue una celebrità o un marchio e le carte che ne parlano finiscono in cima al mazzo,
  con l'adesivo, anche con il filtro Lei o Lui attivo. «I miei preferiti» tiene le carte salvate anche nei giorni dopo.
  Nomi e preferiti restano sul dispositivo (localStorage).
- Per una prova: Actions → «GLOSS by LBS» → Run workflow con «Solo una prova» spuntato. Il numero compare
  nel riepilogo dell'esecuzione, insieme all'elenco delle fonti che hanno risposto, e il sito non viene toccato.
  Togliendo la spunta si genera e si pubblica il numero vero.
- In locale: `GEMINI_API_KEY=... node gloss/sorgenti/genera.mjs --prova` (`--senza-ai` salva solo i titoli,
  `--riusa-raccolta` non rilegge i feed). Le fonti sono in cima a `genera.mjs`, nell'elenco `FEED_PREDEFINITI`.
- Se le riviste o Gemini non rispondono, resta online il numero del giorno prima. I numeri passati si aprono
  dal fondo della pagina (`gloss/?numero=AAAA-MM-GG`).
- L'anteprima del link si rigenera con `node gloss/sorgenti/anteprima.js` (serve Playwright).
- «Il progetto» si apre dalla colonna, dal piè di pagina o con il link `gloss/#progetto` (va bene anche `#chi-sono`).
  Il testo è in `gloss/index.html`, dentro `<template id="testo-chi-sono">`: si cambia come testo normale.

I progetti formali futuri andranno ciascuno in una propria cartella, per esempio
`nome-progetto/index.html`, raggiungibile su `https://lindabs.github.io/lbs/nome-progetto/`.
