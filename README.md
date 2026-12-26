# KholaPorda

A streaming app that fits a film into your data pack. Say "at most 50 MB", and the server picks the picture size of every few seconds so that the film plays to the last scene and never sends more.

It also has family profiles with limits that hold on the server, watching together, and a studio that turns an uploaded file into a stream. *Khola porda* means "open screen".

Built with Next.js, TypeScript, PostgreSQL and FFmpeg.

> Portfolio project. The films are real and may be shown freely. Their licences are [listed below](#films-and-licences).

![Spring in the player, with a preview over the seek bar and the data used below](docs/images/player.png)

**How much data may this film use?** The sizes are measured from the real film files, not estimated.

![Choices from 14 MB to 92 MB with the share of each picture size](docs/images/budget.png)

| Browse | A child's profile |
| --- | --- |
| ![Browse page with a large film picture](docs/images/browse.png) | ![Phone screen with "30 min left"](docs/images/child.png) |

## What it does

| Feature | What happens |
| --- | --- |
| **Data budget** | The server knows the exact bytes of each part in each size. It starts with the smallest picture and buys the upgrades that give the most for each byte. Used data is shown while you watch. |
| **Family limits** | Each profile has an age limit and minutes per day. Both are checked for every part of a film that is sent. Leaving a child's profile needs a PIN. |
| **Two screens** | An account plays on two screens at once. A third one can take over. |
| **Watch together** | Share a six-letter code. The host plays, pauses and jumps, and the others follow. |
| **Player** | Continue where you stopped, skip the intro, credits or scary scenes, captions, previews on the seek bar, and keyboard control. |
| **Studio** | Upload a video and follow the encoding. A film cannot be added without a licence and a link to its source. |

[docs/DESIGN.md](docs/DESIGN.md) explains how the parts work and where the limits are. [docs/SECURITY_QA.md](docs/SECURITY_QA.md) lists what was attacked, what was fixed, and the test for each.

## Run it

You need Node.js 22.18 or newer, PostgreSQL 16 or newer, and FFmpeg installed. Docker is not needed.

```bash
npm install
npm run demo
```

The first start downloads eight open films (about 470 MB) from Wikimedia Commons, checks each file, and encodes it. That takes a while and needs about 1.3 GB of disk. Later starts are quick. To try the app without the download, use two generated test clips:

```bash
DEMO_FILMS=test MEDIA_DIR=.local-test-media npm run demo
```

Open http://localhost:3000 and pick a demo account. The PIN is on the profile page.

**A two-minute tour**

1. Open the family account as **Nadia** and choose *Spring*. Pick "At most 34 MB" and watch the counter under the player.
2. Choose *Watch together*, then open the family account in another browser and enter the code.
3. Switch to **Rafi, 5**. Films for older people are gone, and the way back asks for the PIN.
4. Open the studio to see how films, scenes and captions are managed.

## Test it

```bash
npm test            # planner, limits, encoder and attacks on a real PostgreSQL
npm run build
npx playwright install --only-shell chromium
npm run test:e2e    # browser tests that play real video on the production build
```

## For real use

Copy `.env.example` to `.env`, set `DATABASE_URL` and `MEDIA_DIR`, leave `DEMO_MODE` empty, then run `npm run db:migrate`, `npm run build` and `npm start` behind HTTPS. Start the encoder next to it with `npm run worker`. Create an account in the app and make it an admin with `npm run make-admin -- you@example.com`.

## Films and licences

The films are not part of this repository. The demo downloads them from Wikimedia Commons and encodes them in smaller sizes. The age ratings are set by this project.

| Film | Made by | Licence |
| --- | --- | --- |
| [Spring](https://commons.wikimedia.org/wiki/File:Spring_-_Blender_Open_Movie.webm) (2019) | Andy Goralczyk, Blender Studio | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| [Coffee Run](https://commons.wikimedia.org/wiki/File:Coffee_Run_-_Blender_Open_Movie-full_movie.webm) (2020) | Hjalti Hjalmarsson, Blender Studio | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| [Wing It!](https://commons.wikimedia.org/wiki/File:WING_IT!_-_Blender_Open_Movie-full_movie.webm) (2023) | Rik Schutte, Blender Studio | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| [Caminandes: Llamigos](https://commons.wikimedia.org/wiki/File:Caminandes_3_-_Llamigos_-_Blender_Animated_Short.webm) (2016) | Pablo Vazquez, Blender Institute | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) |
| [Big Buck Bunny](https://commons.wikimedia.org/wiki/File:Big_Buck_Bunny_alt.webm) (2008) | Sacha Goedegebure, Blender Foundation | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) |
| [Hero](https://commons.wikimedia.org/wiki/File:HERO_-_Blender_Open_Movie-full_movie.webm) (2018) | Daniel M. Lara, Blender Animation Studio | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| [Elephants Dream](https://commons.wikimedia.org/wiki/File:Elephants_Dream%28HQ%29.webm) (2006) | Bassam Kurdali, Blender Foundation | [CC BY-SA 2.5](https://creativecommons.org/licenses/by-sa/2.5/) |
| [The Great Train Robbery](https://commons.wikimedia.org/wiki/File:The_Great_Train_Robbery_%281903%29_-_yt.webm) (1903) | Edwin S. Porter, Edison Manufacturing Company | Public domain |

The screenshots show Spring, Coffee Run, Wing It!, Caminandes: Llamigos and Big Buck Bunny under the same licences. The code has the [MIT licence](LICENSE).
