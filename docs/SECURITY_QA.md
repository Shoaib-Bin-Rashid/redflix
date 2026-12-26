# Security QA

In December 2026, before the first release, an AI-assisted adversarial review attacked this app with scripts. The hard limit of the data budget, the age checks and the video addresses held. The daily limit, room codes, long uploads and several player states did not. This page lists each finding, what changed, and how it is tested.

Tests are in [`tests/unit/app.test.ts`](../tests/unit/app.test.ts) and [`tests/e2e/watch.spec.ts`](../tests/e2e/watch.spec.ts).

## High

| Finding | What stops it now | Tested |
| --- | --- | --- |
| A child could watch about four times the daily minutes by changing the picture size | Every part that is sent counts, in any size | Unit |
| Uploads that took longer than five minutes always failed | The file is sent in pieces of 8 MB, and a failed piece is repeated | Unit, browser |
| On a weak connection a film with a budget could stop just before its end, because parts that load twice cost twice | The plan keeps at least 6% of the budget free | Unit: every offered budget lasts to the end with repeated parts |

## Medium

| Finding | What stops it now | Tested |
| --- | --- | --- |
| Room codes could be tried without end: the limit changed only the message | Tries are counted before the code is looked up | Unit |
| A forgotten PIN locked the owner out for good, and a guessing child could lock out the parents | The PIN can be set again with the password right after signing in. Guesses count per sign-in | Unit |
| The encoder ended when PostgreSQL closed a connection | The connection is replaced | Unit |
| Turned phone videos and wide pixels were squashed | The encoder uses the shape that a person sees | Unit |
| A slow start set "continue watching" back to 0 | Nothing is reported before the film really plays | Browser |
| Leaving the page during the start left a player running unseen | The start is cancelled | Browser |
| When the host reloaded, everybody jumped to the start. When the host left, guests ran on and looped at the end | The room waits where the host was last seen, and the host goes on from there | Unit, browser |
| When a room closed, a guest stayed without controls | The player says so and gives the controls back | Browser |

## Low

Fixed and tested: ten requests at one moment could pass the end of the daily limit. An encoder that stalled and came back could publish a film that another one had taken over. An upload that ended after the film was removed left its file behind.

Fixed, checked by reading only: captions were downloaded without being chosen. The part of the film that was already loaded was thrown away when a limit was reached. A film the browser cannot play was loaded again and again. Guests were promised that scary scenes are skipped, but only the host can jump. These scenes are now covered and silent for them.

## What else is tested

| Area | Tests |
| --- | --- |
| Data budget | 500 random films never go over the budget, and 40 small ones are compared with every possible plan. A browser test plays a whole film and counts the bytes that arrive |
| Video addresses | Useless for another account, another profile of the same account, and without signing in |
| Screens | Three starts at one moment give two playbacks. A screen that was paused for long does not become a third one |
| Children | Films above the age are missing from lists and pages, and cannot be played, joined or opened by address. No action changes the profile without the PIN |
| Uploaded files | Playlists and lists that point to other files or hosts are refused. Error messages do not show server paths |
| Studio | Every action is refused for normal accounts. The database refuses a film without a known licence |
| Pages | A strict content policy with a new random value per request. The browser tests fail on any policy or page error |

## Not covered

- No outside penetration test and no load test were made.
- The player was tested in Chromium only, not on Safari or Firefox, and not with a screen reader.
- FFmpeg itself is trusted. For uploads from strangers, run the worker in a separate container without network access.
- A budget of data counts film parts, not pages, pictures or captions.
