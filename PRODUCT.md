# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Свояк started as a game for one company and is now growing into a public game for Russian-speaking players across the CIS (not only Kazakhstan): anyone can create a host account and run their own evenings for their friends.

- **Host**: the owner, at a laptop. Picks packs, reads every question aloud, opens the buzzer, judges answers and steers the evening. Often the same person who writes or imports the questions in the editor.
- **Players**: guests in the room, each on their own phone. They join by QR code in seconds, with no install and no account, and mostly press one button, then type answers in the final.
- **Shared screen**: a living-room TV showing the board, questions, answers and scores. Nobody operates it; people read it from the sofa.

## Product Purpose

Run a home quiz evening in the «Своя игра» format, with the host in charge and guests playing on their own phones. All game logic lives on the server, so a phone only needs to buzz and type. Success means the evening flows: guests get in without help, nobody argues about who pressed first, the host never loses track or control, and everyone can read the TV.

## Positioning

**Open decision.** The owner hasn't settled what sets this apart from SIGame, Kahoot or a paper board, and future work must not claim a position for them. Strengths visible in the code, recorded as observations only:

- The host sets the pace: no reading or answering timers, and the host opens the buzzer.
- The buzzer is fair: each phone measures the player's reaction from the moment its own button lit up, and the server bounds that claim by the latency it measures itself, so the fastest reaction wins, not the fastest connection.
- It runs on Cloudflare's free tier so friends can join from anywhere, and still runs locally on a LAN with `npm run dev`. Fonts and sounds are bundled, not fetched.
- Packs are the owner's own: an editor, JSON and SIGame `.siq` import, and evenings built from several packs.

## Operating Context

- Played at home in one room, or remotely over a video call. The site lives on Cloudflare (Workers + Durable Objects); phones open the join link from a QR code or a six-digit code. The library and room creation sit behind a host account (email and password, optionally Google); each host has their own library. Players need no account.
- The host's laptop screen may be seen by guests. Answers on it stay hidden or deliberately revealed: the cheat sheet is collapsed by default.
- The TV is viewed from across the room, so legibility at distance outranks density.
- Guests talk out loud. Spoken answers, banter and the host's judgement are part of the game, and the app supports them rather than replacing them.
- Roles have fixed routes: `/host`, `/join` → `/play`, `/board`, `/editor`, `/games`, and `/style` (the live style guide).

## Capabilities and Constraints

- **Russian-only UI.** All copy is in Russian; no i18n is planned.
- **Guests' own phones.** It must work on any phone the guests bring, including older Android phones and iPhones, joined by QR with no install. Most guests play on iPhones, and iOS Safari has no `navigator.vibrate`, so the game has no vibration: sound carries every event.
- **TV across the room.** The board screen fits the TV viewport with no scrolling, and its text must read from a sofa.
- **Host screen is semi-public.** Anything shown on `/host` may be seen by players. Secrets (answers, the cheat sheet) are hidden by default or clearly marked as host-only.
- **Server is authoritative.** Each role receives a projection of the game state, so answers and other players' bets never reach a player's data.
- **Survives reloads, dropped connections and restarts.** Rooms autosave after every action. Sessions are stored per role in `localStorage` and restore after a reload.
- **No third-party services at runtime** beyond Cloudflare itself: no CDN fonts, no remote sounds, no analytics. The one exception is an ad network (AdSense or Yandex RTB), loaded only when configured at build time and only after the visitor accepts advertising cookies. Banners appear only in the main menu, the lobby, between rounds and on the results screen, never during a question and never on the TV board.
- **Legal pages** live at `/privacy`, `/terms`, `/cookies` and `/contacts`; the owner's name and contact email are in `client/src/legal/config.ts`.
- Game mechanics and their terms (кот в мешке, аукцион, модификаторы, финал, фальстарт, право хода) are defined in `README.md`, which is the source of truth for rules.

## Brand Commitments

- Name: **Свояк**. Tagline in use: «Своя игра для своей компании».
- Each player's avatar is generated from their name and keeps the same face and colour on every screen.

## Evidence on Hand

- One built-in pack in `data/packs/`: «Алматы и Астана». It is copied into the site's library on first launch; uploaded media lives in Cloudflare alongside each pack.
- There are no testimonials, user counts or press, and future work must not invent any.

## Product Principles

1. **The host leads, the app assists.** Don't automate away the host's pace or judgement.
2. **Zero friction for guests.** Scan, type a name, play. Any extra step on a phone is a cost paid by every guest, every evening.
3. **Every screen fits its distance.** The phone is used up close and in a hurry, the host laptop at arm's length, the TV from across the room.
4. **Fair and trusted.** Who pressed first and what the score is must never be in doubt.
5. **Never strand the evening.** Reloads, dropped Wi‑Fi and a restarted server shouldn't end the game.

## Accessibility & Inclusion

- Respect `prefers-reduced-motion`. A calm mode on `/style` keeps only fades.
- Text on the TV and phones must keep readable contrast, and colour must never be the only signal (verdicts also carry words and stamps).
