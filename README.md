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

Il loop registra note, pedale e pitch bend e suona su un campionatore separato, così puoi suonarci sopra dal vivo regolando i due volumi indipendentemente.

I pad del mk2 non sono sensibili alla velocity, quindi tutte le note hanno la stessa intensità.
