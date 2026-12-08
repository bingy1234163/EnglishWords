# EnglishWords

A simple, fun web app that helps kids remember everyday English words used by US elementary school students at school and at home.

## Run it

No build step. Open `index.html` in a browser, or serve the folder:

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

## Features

- **Learn**: picture flashcards that read the word aloud; flip a card to see and hear it in a sentence.
- **Quiz**: match a picture to a word, or a word to a picture.
- **Spell**: hear the word and build it from letter tiles (or type it).
- **Review**: spaced repetition (Leitner boxes) brings back words when they are due; weak words come first.
- Stars, per-topic progress bars and confetti. Progress is saved in the browser (`localStorage`).

Words live in `words.js` (8 topics, ~90 words). Add a topic or word by editing that file.
