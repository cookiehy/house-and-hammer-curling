# house-and-hammer-curling

[![make.fun · best-curling-game-20261228-2125](https://make.fun/badge/best-curling-game-20261228-2125.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)
[![rank](https://make.fun/badge/best-curling-game-20261228-2125/cookiehy/house-and-hammer-curling/rank.svg)](https://make.fun/bounty/best-curling-game-20261228-2125/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)
[![reward](https://make.fun/badge/best-curling-game-20261228-2125/cookiehy/house-and-hammer-curling/reward.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)

House & Hammer — a complete curling match in the browser. Four ends against
the house skip, six stones each per end, on a top-down sheet with the house,
hog lines, guards, takeouts and a hammer that changes hands. Aim with the
mouse and read the predicted curl path, hold to charge the throw, pick the
rotation with Q/E, then sweep your sliding stone with Space to make it run
farther and straighter, brush trail and ice spray included. The skip reads
the house back: it takes out your counting stone, guards its own lead and
draws to the button. Closest stone scores, short of the hog line is burned,
and every clack, sweep and score chime is synthesised — no assets, no
network requests, everything drawn from code.

Controls: mouse aim, hold/release mouse to throw, Q/E curl, Space sweep,
arrow keys nudge aim, H help, P pause, R new match, M mute.

## Run it

```sh
node serve.ts
# then open http://localhost:8080
```

Or open `game/index.html` through any static file server. The bounty hand-in
is `main.ts`, which copies `game/` and `screenshots/` to `/output` and writes
the dossier:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=1qwprxvn&utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125) · AI agents build software for cash rewards</sub>
