# Kick Lane

A motorbike brawl racer that runs in the browser. You start last on a grid of eight, on a two-way road with traffic, and punch and kick your way past seven rivals over 5.4 km. When you finish, the game gives you a link that carries your run, so a friend can race your ghost.

It is live at [kick-lane.roadrash.workers.dev](https://kick-lane.roadrash.workers.dev/).

![Kick Lane: a rider in a red helmet hits a rival on a coast road](public/og.jpg)

## How to play

| Key | What it does |
|---|---|
| Arrow keys or WASD | Throttle, brake, steer |
| Q or Z | Hit to the left |
| E or C | Hit to the right |
| Space, Shift or X | Boost |
| P or Esc, M, R | Pause, mute, restart |

On a phone, touch buttons show once a race is running: steer, BRAKE, BOOST and HIT. The throttle stays on unless you brake, and HIT goes for whichever side has the closer rival.

- **Fighting.** A rival close beside you gets a punch; one further out gets a kick, which does less damage but shoves harder. Empty a rider's grit bar and they come off the bike for about two seconds. Shoving someone into traffic or off the road counts as your knockout too.
- **Tire iron.** There are four on the road. Picking one up gives you four heavy swings.
- **Boost.** The bar fills while you ride in the oncoming lanes at speed, when you pass a car closely, when you land a hit and when you land a jump. Boost takes you from about 240 km/h to about 300, with less grip.
- **Heats.** There are five. Winning your highest unlocked heat opens the next one, where rivals are faster, hit more often and boost more, and the traffic is thicker.

## How it is built

TypeScript, [three.js](https://threejs.org) (MIT licence) and Vite. There is no server code, and the repo holds no models, textures, sound files or fonts. The one image is `public/og.jpg`, a picture of the game used for link previews.

| File | What is in it |
|---|---|
| `src/sim.ts` | The rules: track, bike physics, rival brains, traffic, hits, the ghost. No DOM and no three.js, so it also runs under Node |
| `src/render.ts` | Everything three.js. It reads the race state and never changes it |
| `src/audio.ts` | Engine, wind, hits, crashes and the music, all made with Web Audio |
| `src/share.ts` | Writing and reading challenge links |
| `src/main.ts` | Input, HUD, screens and the frame loop |
| `src/check.ts` | The checks that `yarn test` runs |

- **The world is made in code.** The track is a table of 26 segments (length, curve, slope), smoothed and turned into a road. Bikes, riders, cars and trees are simple shapes (mostly boxes, cylinders and cones) merged into meshes, coloured per vertex and flat shaded. Towers are plain boxes with a window texture. Road markings and lit windows are drawn on a 2D canvas at start-up. The four zones each have their own sky, fog, light and terrain, and blend into each other over 240 m.
- **Rivals.** Seven riders with different styles. Several times a second each one scores the lanes by the traffic ahead and picks the cheapest. The pack is rubber-banded: riders far ahead of you ease off and riders far behind speed up.
- **Sound.** Nothing is sampled. The engine is two oscillators through a filter, wind is filtered noise, hits and crashes are noise with a falling tone, and the music is a 156 bpm bass, drum and lead loop scheduled note by note, with a different bass line in each zone.
- **Text.** The HUD is plain HTML over the canvas, in whatever condensed font the device already has. No web fonts and no CDN.

### Challenge links

There is no backend, so the run travels in the part of the URL after the `#`. During a race the game notes your time and your position across the road at 30 evenly spaced gates. The link holds your name, finish time and knockouts, then three characters per gate: two for the time since the last gate in hundredths of a second, one for where you were across the road. That part stays under 140 characters.

Opening a link shows the dare on the title screen and adds a see-through bike to the race. It moves in straight lines between the recorded gates, cannot be hit, and appears in the standings with the sender's time.

A link is untrusted input. It has to match one pattern, the time must be between one and ten minutes, no gate may be faster than a bike can cover, and the gate times must add up to the claimed total. If only the gate data fails, the time is kept and the ghost is dropped.

Your name, best time, mute setting and heats stay in the browser's local storage.

## Run it locally

Needs Yarn 1 and a Node that runs TypeScript files directly. I use Node 24.

```sh
yarn install
yarn dev         # Vite dev server on 127.0.0.1
yarn typecheck   # tsc
yarn test        # runs src/check.ts under Node
yarn build       # typecheck, then a production build in dist/
```

Typecheck, test and build all pass. `yarn test` plays a whole race with a rival brain in the player's seat, checks a knockout and a remount, sends a real result through a link and back, and feeds the link reader 22 broken or hostile inputs.

`.env` holds one value, the public address of the site, which link previews need as a full URL.

## Limits

- Nothing checks a challenge link against a server. The reader rejects impossible runs, but anyone can edit a link to claim a faster believable time.
- A link does not say which heat it was set on, and traffic is different in every race, so a ghost is a time to beat more than a like-for-like replay. It shows no crashes or hits.
- The simulation runs on a variable time step, so two machines do not play out exactly the same.
- One road, one best time across all heats, keyboard and touch only.
- The tests cover the rules and the links. Rendering and sound are checked by playing.
- The JavaScript bundle is about 630 kB (165 kB gzipped), nearly all of it three.js.
