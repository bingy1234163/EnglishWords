# EnglishWords

A simple, fun web app that helps kids remember everyday English words used by US elementary school students at school and at home.

## Run it

No build step. Open `index.html` in a browser, or serve the folder:

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

## Features

- **Daily Practice**: one tap starts a 6-word session picked from due and new words (Learn new words → Quiz → Spell). Each word is graded once per session, and finishing builds a local day streak (🔥).
- **Learn**: picture flashcards that read the word aloud; flip a card to see and hear it in a sentence.
- **Quiz**: match a picture to a word, or a word to a picture.
- **Spell**: hear the word and build it from letter tiles (or type it).
- **Review**: spaced repetition (Leitner boxes) brings back words when they are due; weak words come first.
- **Missed words**: every finish screen lists the words you missed (with 🔊) and offers "Practice missed words" to replay just those.
- **Word list**: "See words" on each topic shows every word as New, Practicing or Learned.
- **Audio controls**: 🔊 reads at normal speed and 🐢 reads slowly; the header "Auto-read" toggle turns off automatic reading. If the browser has no speech synthesis, the app says so and stays fully playable by reading.
- Stars, per-topic progress bars and confetti (skipped with "Reduce motion"). Progress, streak and settings are saved in the browser (`localStorage`, key `englishwords.v1`); nothing is sent over the network.

Words live in `words.js` (8 topics, ~90 words). Add a topic or word by editing that file.

## Checks

`node tests/e2e.mjs` runs browser checks for the acceptance criteria in headless Chrome. It needs Node 22+ and Chrome (set `CHROME_PATH` if Chrome is not found); there is nothing to install.
