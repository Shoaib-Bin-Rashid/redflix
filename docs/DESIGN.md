# Design

## The parts

| Part | Job |
| --- | --- |
| Web app (`src/app`) | Pages, the player, and an address for every part of a film |
| Core (`src/core`) | All rules, without Next.js, so that tests can call them directly |
| Worker (`scripts/worker.ts`) | Encodes uploads, one at a time |
| PostgreSQL | Accounts, films, the size of every film part, and what was sent to whom |
| Media folder | The encoded parts. Only the web app reads it, after a check |

## Data budget

Normal players measure the connection and choose a picture size. They do not know what the whole film will cost. This app does, because the encoder writes down the size of every part (about 4 seconds) in every picture size.

The server keeps at least 6% of the budget free, because players load some parts twice on a weak connection. With the rest, the planner in `src/core/planner.ts`:

1. Takes the smallest picture for the whole film. If that is too much, the choice is refused.
2. Lists every possible upgrade of a chunk (three parts, about 12 seconds) and what it is worth per byte. A step up is worth less the larger the picture already is.
3. Buys the best upgrades until the budget is used.

A quiet scene costs few bytes, so it becomes sharp early. A busy scene waits. The result is one playlist with mixed picture sizes, which any HLS player can play.

Film data for whole demo films, before the spare part is added:

| Film | Length | Least | All in the largest size |
| --- | --- | --- | --- |
| Spring | 7:44 | 12.4 MB | 85.2 MB |
| Big Buck Bunny | 9:56 | 15.8 MB | 100.1 MB |
| Coffee Run | 3:05 | 6.3 MB | 36.4 MB |

The plan is a good one, not always the best one. In a test with 40 random films it is compared with every possible plan, and must reach at least 75% of the best worth.

**The budget is a hard limit.** The server counts each part before it is sent, and refuses the one that would go over. Jumping back far can download parts again, and then the budget may end before the film does. The player says so and offers a new amount from that point. Pages, pictures, captions and network overhead are not counted.

## Who may watch

There are no secret links to video files. Every request for a part carries the session cookie, and the server checks in one transaction:

- the playback belongs to this account and this profile, and was not stopped
- the film is still published and fits the age of the profile
- minutes are left today (the day starts at midnight in Dhaka)
- not more than two screens are active
- the part fits the data budget

What is sent is written to `served` in the same step. Data use and daily minutes come from this table and never from the browser. The position that the player reports is only used for "continue watching".

The profile is stored in the session on the server, so a child cannot change it in the browser.

## Watching together

A room stores a position, whether it plays, and when that changed. From this everyone can work out where the film should be now. If the host has not been seen for ten seconds, the room waits. Each player asks every two seconds and jumps if it is more than 1.5 seconds away. Nobody streams through the host: each person needs an own account, and their own age and time limits apply.

## Encoding

Uploads arrive in pieces of 8 MB, go straight to disk and wait in a queue in PostgreSQL. A worker takes a film with `FOR UPDATE SKIP LOCKED` and renews its claim every 30 seconds. If it dies, another one takes the film after five minutes. Each claim has its own number and folder, so a worker that stalled and comes back cannot change the result.

FFmpeg makes 240p to 720p (H.264 and AAC), never larger than the original, with cuts at the same moments in every size. An uploaded file is not trusted, so FFmpeg may only read local files and only plain video containers. A playlist disguised as a video could otherwise make the server read its own files.

## Limits to know

- A person can record what they watch. There is no DRM, and open films do not need it.
- One film part is one database transaction. For a large audience the parts would move to a CDN with short signed links, and the counting would move with them.
- Nothing deletes old rows from `served` and `playbacks` yet.
- There is no email, so a forgotten password or PIN cannot be reset by the user.
- Room members see each other's profile names.
