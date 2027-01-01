# Who said that?

A party game for 3 to 10 people, played on a TV and everyone's phones. Players take turns picking a question, everyone
answers it, then everyone guesses who wrote which answer. One point per correct match. After the stats page the next
player picks, or the host ends the game.

![The TV screen in the lobby, with a QR code to join](docs/tv-lobby.png)

| Answer | Match | See who knows whom |
| --- | --- | --- |
| ![Writing an answer on a phone](docs/phone-answer.png) | ![Matching answers to players on a phone](docs/phone-match.png) | ![Round results on a phone](docs/phone-stats.png) |

![The TV screen revealing who wrote each answer](docs/tv-reveal.png)

![The TV screen with scores and awards](docs/tv-stats.png)

## Play

You need [Node.js](https://nodejs.org) 20 or newer.

```
npm install
npm start
```

1. The TV screen opens on this laptop. If it does not, open the `/tv` address printed in the terminal. Mirror the laptop to the TV and press **Full screen**.
2. Guests scan the QR code. It is a public link, so they can use mobile data.
3. The first player to join is the host. To change that, click a player on the TV screen and pick **Make host**.
4. While waiting, everyone can pick an avatar on their phone.
5. The host presses **Start game**. Each round, the next player picks one of the unused questions on their phone.
   If they are away, press **Skip to next player** on the TV screen.

The questions are the `QUESTIONS` list at the top of `public/play.js`. Changes there reach a running game.

- Answering and matching each have a limit of 120 seconds, kept by the server. At zero, everything typed or matched
  so far counts, finished or not. Change `SECONDS` in `game.js`; that needs a restart.
- Open pages reload by themselves within about 20 seconds after a file in `public/` changes, but never while
  someone is picking, typing or matching. Changes to `game.js` or `server.js` need a restart, which ends the game.
- The game moves on by itself when everyone is done. **Move on without waiting** skips stragglers.
- If someone's phone dies, they can rejoin with the QR code and the same name.
- Click a player on the TV screen to remove them. The game needs at least 3 players.
- Everything lives in memory: stopping the server ends the game.

## Options

| Command | What it does |
| --- | --- |
| `npm start` | Public link through a free Cloudflare quick tunnel, no account |
| `PUBLIC_URL=https://xyz.ngrok.app npm start` | Use your own tunnel, for example `ngrok http 3000` running next to it |
| `TUNNEL=off npm start` | Same wifi only |
| `PORT=4000 npm start` | Another port |
| `NO_OPEN=1 npm start` | Do not open the browser |

`npm test` checks the game rules.

## License

[MIT](LICENSE)
