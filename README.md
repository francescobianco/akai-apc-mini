# akai-apc-mini

Strumento da terminale per verificare che un **Akai APC mini mk2** (supportato anche il mk1) funzioni: tutti i tasti, tutti i fader e tutti i LED.

## Requisiti

- Node.js 18 o superiore
- APC mini collegato via USB (macOS, Linux o Windows)

```sh
npm install
```

## Uso

```sh
npm test               # tutte le fasi: LED → tasti → fader
npm run test:leds      # solo LED
npm run test:buttons   # solo tasti
npm run test:faders    # solo fader
```

Il dispositivo viene rilevato in automatico (porta MIDI `APC mini mk2 Control`, oppure `APC MINI` per il mk1).

In qualsiasi momento: `invio` termina la fase in corso, `q` (o Ctrl+C) esce e spegne i LED.

### Fasi

1. **LED** – tutti i pad si accendono in sequenza con diversi colori, poi uno alla volta, poi i tasti in basso (rossi) e a destra (verdi). Alla fine rispondi `s` / `n`, oppure `r` per ripetere.
2. **Tasti** – a schermo compare la griglia 8×8 con i tasti laterali e Shift. Ogni tasto premuto viene spuntato e il suo LED si accende, così verifichi anche il LED del singolo pad. La fase termina da sola quando sono stati premuti tutti i 81 tasti.
3. **Fader** – porta ognuno dei 9 fader fino a 0 e fino a 127. Vengono segnalati anche i salti di valore sospetti (> 16 tra due messaggi consecutivi), utili per individuare fader sporchi o usurati.

Alla fine viene stampato un riepilogo con tutto ciò che non ha risposto; il processo esce con codice `0` se è tutto OK, `1` se ci sono problemi.

## Mappatura MIDI (mk2, canale 1)

| Controllo           | Messaggio       | Valori        |
| ------------------- | --------------- | ------------- |
| Pad 8×8             | Note 0–63       | 0 = in basso a sinistra |
| Tasti in basso      | Note 100–107    | LED rosso     |
| Tasti a destra      | Note 112–119    | LED verde, 112 in alto |
| Shift               | Note 122        | nessun LED    |
| Fader 1–8 + Master  | CC 48–56        | 0–127         |

Per i pad del mk2 la velocity della Note On sceglie il colore dalla palette e il canale MIDI la luminosità (canale 7 = 100%).

## Testo scorrevole

```sh
npm run scroll                              # "TANCREDI"
node src/scroll.js CIAO --speed 150 --color verde
```

Il testo (font alto 5 pad) scorre sulle 5 file centrali della griglia. Colori mk2: `rosso`, `verde`, `blu`, `bianco`, `giallo`, `viola`. Ctrl+C per fermare e spegnere i pad.

## Pianoforte (solo macOS)

```sh
npm run piano
```

Suona con il pianoforte General MIDI integrato in macOS. Al primo avvio viene compilato un piccolo helper Swift (`build/piano-synth`, serve `swiftc`, incluso negli Xcode Command Line Tools).

La griglia è divisa in 4 coppie di file, una per ottava, disposte come una tastiera vera (la coppia in basso è la più grave, da C2 a C6):

```
fila alta:   ·  C# D#  ·  F# G# A#  ·     ← tasti neri (blu)
fila bassa:  C  D  E  F  G  A  B  C       ← tasti bianchi, il Do è rosso
```

- **Shift** – pedale di risonanza (tienilo premuto)
- **Fader 1** – pitch bend: al centro la nota è intonata, su/giù fino a un tono
- **Fader 7** – volume del suonato dal vivo
- **Fader 8** – volume del loop
- **Master** – volume generale
- **Tasti in basso 1 / 2** – ottava giù / su (±2), il LED si accende quando sei spostato
- **Tasto in basso 7 (REC)** – registra un nuovo loop (sostituisce il precedente), lampeggia durante la registrazione
- **Tasto in basso 8 (PLAY/STOP)** – chiude la registrazione e la mette in loop; poi ferma / riavvia il loop
- **Colonna verde a destra** – indicatore di livello: sale a ogni nota e poi ridiscende
- **Tasto DRUM** (6° della colonna a destra) – alterna pianoforte e batteria sulla griglia; il LED è acceso in modalità batteria. Premilo senza Shift: Shift+Drum cambia la modalità interna del mk2

Il loop registra note, pedale e pitch bend e suona su un campionatore separato, così puoi suonarci sopra dal vivo regolando i due volumi indipendentemente.

### Batteria

In modalità batteria la griglia suona il kit standard General MIDI (47 suoni), una fila per famiglia dal basso verso l'alto:

| Fila | Suoni | Colore |
| ---- | ----- | ------ |
| 1 | casse, rullante, rimshot, clap, hi-hat chiuso e aperto | rosso / arancio / blu |
| 2 | hi-hat a pedale, 6 tom, crash | blu / viola / bianco |
| 3 | ride, campana, crash, splash, china, tamburello, campanaccio | bianco / ciano |
| 4–6 | percussioni latine (bongo, conga, timbales, agogo, maracas, guiro, claves, cuica, triangolo…) | ciano |

Il rec-loop registra sia piano sia batteria; ottava, pedale e pitch bend agiscono solo sul piano.

I pad del mk2 non sono sensibili alla velocity, quindi tutte le note hanno la stessa intensità.

## Generatore d'onda (suono solo su macOS)

```sh
npm run wave
```

Disegna sulla griglia una forma d'onda che scorre e la suona.

- **Fader 1** – frequenza: da 1/8 a 4 cicli visibili, cioè da 55 Hz a 1760 Hz (1 ciclo = 440 Hz)
- **Fader 2** – ampiezza (grafica e volume)
- **Fader 3** – velocità di scorrimento (solo grafica)
- **Fader 4** – spostamento verticale, al centro l'onda è centrata (solo grafica)
- **Master** – volume
- **Colonna a destra** – forma d'onda, dall'alto: sinusoide, quadra, triangolare, dente di sega, dente di sega inverso, impulso 25%, sinusoide raddrizzata, rumore
- **Tasto in basso 1** – onda disegnata come linea o come area piena
- **Tasto in basso 2** – audio acceso / spento

Gli helper audio (`src/*-synth.swift`) vengono compilati automaticamente in `build/` al primo avvio.

## Gioco "Ricalca"

```sh
npm run flip
npm run flip:facile   # versione semplice: sempre 3–4 tratti, griglia pulita, colori e aiuti accesi, mosse illimitate
```

Riproduci il disegno in blu tenue usando solo i tasti fuori dalla matrice: ogni tasto in basso inverte una colonna, ogni tasto a destra inverte una riga.

- **verde** = giusto · **rosso** = acceso ma di troppo · **blu tenue** = va ancora acceso
- **Shift** – reset della partita (stesso disegno, mosse a zero; nei livelli a memoria il disegno viene rimostrato)
- Da tastiera: `r` reset, `n` prossimo livello, `q` esci

La difficoltà cresce con i livelli:

| Livello | Inversioni | Partenza | Aiuti | Limite mosse |
| ------- | ---------- | -------- | ----- | ------------ |
| 1 | 3 | spenta | colori, LED dei tasti | nessuno |
| 2 | 4 | sporca | colori, LED | minimo + 4 |
| 3 | 5 | sporca | senza colori (pad accesi bianchi) | minimo + 3 |
| 4 | 6 | sporca | senza colori né LED | minimo + 2 |
| 5–7 | 6–8 | sporca | memoria: disegno visibile per 5 / 4 / 3 s | minimo + 2 / + 1 / + 1 |
| 8+ | 8 | sporca | memoria 2 s | solo il minimo |

Ogni disegno è sempre risolvibile; se finisci le mosse il disegno giusto lampeggia in rosso e riprovi il livello.

## Snake affamato

```sh
npm run snake
```

Un serpente verde gira da solo sulla griglia. Tocca un pad (lampeggia giallo): il serpente diventa arancio e corre a prenderlo per la strada più breve; quando lo raggiunge diventa rosso, ti "mangia il dito" e si allunga. Più pad premuti vanno in coda e vengono mangiati partendo dal più vicino. Oltre i 20 pad di lunghezza il serpente ricomincia corto.

## Farfalla

```sh
npm run butterfly
node src/butterfly.js --speed 250   # battito più lento (ms per fotogramma)
```

Una farfalla rosa che sbatte le ali. Sul mk2 usa colori RGB personalizzati via SysEx, sul mk1 i colori della palette.

## Stagno

```sh
npm run ripple
```

Tocca un pad: da lì partono cerchi concentrici rosa e viola che si allargano su tutta la griglia e svaniscono. Più tocchi si sommano. Sul mk2 usa colori RGB, sul mk1 la palette.

> Nota tecnica: i colori RGB del mk2 vengono inviati con un SysEx per fila (8 pad); un unico SysEx per tutti i 64 pad aggiorna solo una parte della griglia.

## Faccina

```sh
npm run face
```

Una faccina che si modifica con i fader (solo mk2, usa colori RGB):

| Fader | Elemento |
| ----- | -------- |
| 1 | bocca: triste … neutra … felice |
| 2 | bocca chiusa … spalancata |
| 3 | sopracciglia: preoccupate … nessuna … arrabbiate |
| 4 | occhi: chiusi … normali … sbarrati |
| 5 | sguardo: sinistra … centro … destra |
| 6 | colore della faccia |
| 7 | guance rosse |
| 8 | colore di occhi e bocca (neri … colorati) |
| Master | luminosità |

Tasti in basso: espressioni pronte (felice, triste, arrabbiato, sorpreso, assonnato, innamorato, perplesso, casuale). Shift = faccia casuale. Il terminale dà un nome all'espressione che hai creato.

## Frame builder

```sh
npm run frames
```

Ogni fader è un ingrediente grafico e ogni combinazione genera un'immagine diversa (solo mk2, colori RGB):

| Fader | Ingrediente |
| ----- | ----------- |
| 1 | colore di base |
| 2 | ampiezza del gradiente (tinta unita … arcobaleno) |
| 3 | direzione del gradiente (0°–360°) |
| 4 | forma: lineare … radiale |
| 5 | onde lungo il gradiente |
| 6 | vortice a spirale |
| 7 | simmetria a caleidoscopio (nessuna, 2, 4, 6, 8 spicchi) |
| 8 | velocità di animazione (0 = ferma) |
| Master | luminosità |

- **Tasti in basso 1–4** – effetti: negativo, posterizza, scintille, pulsazione
- **Tasti a destra** – 8 memorie: memoria vuota = salva, piena = richiama, Shift + memoria = sovrascrivi. Salvate in `frames.json`
- **Shift** da solo – mix casuale

Il terminale mostra un codice del frame: stessi fader ed effetti = stesso codice.

## Pong

```sh
npm run pong
```

Pong per due giocatori: **fader 1** muove la racchetta blu a sinistra, **fader 8 o Master** quella rossa a destra. La pallina accelera a ogni colpo e cambia angolo a seconda del punto della racchetta in cui la prendi. Il punteggio è sui tasti in basso (da sinistra il blu, da destra il rosso): vince chi arriva a 4. **Shift** = nuova partita.

## Pioggia musicale (suono solo su macOS)

```sh
npm run rain
```

Dall'alto scendono tessere colorate, una per ogni nota della melodia; ogni colonna è una nota (Do Re Mi Fa Sol La Si Do). Tocca una tessera per suonarla: se le prendi tutte e in ordine, la melodia viene suonata giusta e alla fine riparte da sola come premio. Le tessere prese nelle ultime due file sono "perfette".

- **Tasti a destra** – scegli la melodia: Inno alla gioia, Fra Martino, Brilla brilla stellina, Alba d'oro (originale, stile k-pop), Jingle Bells
- **Fader 1** – velocità (dalla prossima melodia o dopo Shift) · **Master** – volume · **Shift** – ricomincia

### Canzoni personalizzate

Copia `songs.example.json` in `songs.json` e aggiungi le tue melodie (fino a 8 in tutto con quelle incluse). `songs.json` è escluso da git.

```json
[{ "name": "La mia canzone", "bpm": 70, "notes": "4 4 5 4 2:2 2 3 4", "scale": [57, 60, 62, 64, 65, 67, 69, 72] }]
```

- `notes`: `colonna:durata` separati da spazi; colonna 0–7 da sinistra, durata in battiti (default 1)
- `scale` (facoltativa): le 8 note MIDI delle colonne, da sinistra; senza, le colonne vanno da Do4 a Do5
